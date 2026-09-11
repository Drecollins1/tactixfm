/**
 * Club Empire — Transfer market (coins only; no real money)
 *
 * GET  /api/market   -> this tier's free agents with prices, the manager's
 *                       own players with sell values, coins, window state
 * POST /api/market   -> { action: 'buy' | 'sell', playerId, expected }
 *
 * Rules (decided by Ola, chat 39):
 *   - Each tier has a shared pool of free agents (players with no club,
 *     tagged with market_tier). It is topped up to 30 whenever it runs low.
 *     Players a manager sells go back into the pool.
 *   - Price by rating: 50=10k, 60=30k, 70=80k, 80=200k, 90=500k, smooth in
 *     between. Selling returns 70%. Prices are calculated ONLY by the
 *     database (player_price / sell_value), so what is shown is what is
 *     charged; 'expected' guards against a price changing in between.
 *   - Squad stays between 18 and 28, with at least 2 goalkeepers. A Starting
 *     XI player cannot be sold -- take him out of the XI first.
 *   - Windows by Lagos day: open Monday to Friday, locked Saturday/Sunday.
 *
 * Buying and selling are done by buy_player() / sell_player() in the
 * database, each as ONE all-or-nothing step that locks the club and the
 * player, so two managers can never buy the same player and coins can never
 * go below zero.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { generateSelectionPool, type Tier } from '../../../lib/playerGenerator'

export const maxDuration = 30

const TIERS: Tier[] = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Elite']
const POOL_SIZE = 30
const SQUAD_MIN = 18
const SQUAD_MAX = 28

const MESSAGES: Record<string, string> = {
  WINDOW_CLOSED: 'The transfer window is closed. It opens again on Monday.',
  NO_CLUB: 'You have not claimed a club yet.',
  SQUAD_NOT_PICKED: 'Pick your squad before using the market.',
  NOT_AVAILABLE: 'That player has just been signed by someone else.',
  SQUAD_FULL: `Your squad is full (${SQUAD_MAX} players). Sell someone first.`,
  PRICE_CHANGED: 'That price has changed. Refresh and try again.',
  NOT_ENOUGH_COINS: 'You do not have enough coins.',
  NOT_YOURS: 'That player is not in your squad.',
  IN_XI: 'That player is in your Starting XI. Take him out of the XI first.',
  SQUAD_TOO_SMALL: `You need at least ${SQUAD_MIN} players. Buy someone first.`,
  NEED_TWO_KEEPERS: 'You must keep at least 2 goalkeepers.',
}

function friendly(message: string): string {
  for (const [code, text] of Object.entries(MESSAGES)) {
    if (message.includes(code)) return text
  }
  return `Something went wrong: ${message}`
}

/** Monday to Friday in Lagos. The database checks this again on every trade. */
function windowOpen(now = new Date()): boolean {
  const day = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    weekday: 'short',
  }).format(now)
  return !['Sat', 'Sun'].includes(day)
}

async function managerFrom(request: Request) {
  const header = request.headers.get('authorization') ?? ''
  const token = header.toLowerCase().startsWith('bearer ')
    ? header.slice(7).trim()
    : ''

  if (!token) return { error: 'You are not signed in.', status: 401 as const }

  const { data, error } = await supabaseAdmin.auth.getUser(token)
  if (error || !data?.user) {
    return { error: 'Your session has expired. Sign in again.', status: 401 as const }
  }
  return { managerId: data.user.id }
}

/** Keep a tier's pool at POOL_SIZE free agents. */
async function topUpPool(tier: Tier) {
  const { count, error } = await supabaseAdmin
    .from('players')
    .select('id', { count: 'exact', head: true })
    .is('club_id', null)
    .eq('market_tier', tier)

  if (error) throw new Error(`Could not read the market: ${error.message}`)

  const missing = POOL_SIZE - (count ?? 0)
  if (missing <= 0) return

  // a balanced 30 (3 GK, 9 DEF, 12 MID, 6 FWD), of which we take what we need
  const fresh = generateSelectionPool(tier)
    .sort(() => Math.random() - 0.5)
    .slice(0, missing)
    .map((p) => ({ ...p, club_id: null, market_tier: tier, squad_role: 'Reserve' }))

  const { error: insertErr } = await supabaseAdmin.from('players').insert(fresh)
  if (insertErr) throw new Error(`Could not fill the market: ${insertErr.message}`)
}

export async function GET(request: Request) {
  try {
    const who = await managerFrom(request)
    if ('error' in who) {
      return NextResponse.json({ ok: false, error: who.error }, { status: who.status })
    }

    const { data: club, error: clubErr } = await supabaseAdmin
      .from('clubs')
      .select('id, name, league_tier, squad_selected_at')
      .eq('claimed_by', who.managerId)
      .maybeSingle()

    if (clubErr) throw new Error(`Could not read your club: ${clubErr.message}`)
    if (!club) {
      return NextResponse.json({ ok: false, error: MESSAGES.NO_CLUB }, { status: 400 })
    }

    const tier = TIERS.includes(club.league_tier as Tier) ? (club.league_tier as Tier) : 'Bronze'

    await topUpPool(tier)

    const [{ data: pool, error: poolErr }, { data: squad, error: squadErr }, { data: manager }] =
      await Promise.all([
        supabaseAdmin.rpc('market_pool', { p_tier: tier }),
        supabaseAdmin.rpc('squad_values', { p_club: club.id }),
        supabaseAdmin.from('managers').select('coins').eq('id', who.managerId).maybeSingle(),
      ])

    if (poolErr) throw new Error(`Could not read the market: ${poolErr.message}`)
    if (squadErr) throw new Error(`Could not read your squad: ${squadErr.message}`)

    return NextResponse.json({
      ok: true,
      clubName: club.name,
      tier,
      squadPicked: Boolean(club.squad_selected_at),
      windowOpen: windowOpen(),
      coins: manager?.coins ?? 0,
      squadMin: SQUAD_MIN,
      squadMax: SQUAD_MAX,
      pool: pool ?? [],
      squad: squad ?? [],
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not load the market.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}

export async function POST(request: Request) {
  try {
    const who = await managerFrom(request)
    if ('error' in who) {
      return NextResponse.json({ ok: false, error: who.error }, { status: who.status })
    }

    const body = await request.json().catch(() => null)
    const action = body?.action === 'sell' ? 'sell' : body?.action === 'buy' ? 'buy' : null
    const playerId = body?.playerId ? String(body.playerId) : ''
    const expected = Number(body?.expected)

    if (!action || !playerId || !Number.isInteger(expected)) {
      return NextResponse.json(
        { ok: false, error: 'That request was incomplete.' },
        { status: 400 },
      )
    }

    const fn = action === 'buy' ? 'buy_player' : 'sell_player'
    const { data, error } = await supabaseAdmin.rpc(fn, {
      p_manager: who.managerId,
      p_player: playerId,
      p_expected: expected,
    })

    if (error) {
      return NextResponse.json({ ok: false, error: friendly(error.message) }, { status: 400 })
    }

    return NextResponse.json({ ok: true, action, result: data })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not complete that.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
