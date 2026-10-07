/**
 * Tactix FM — the numbers  (GET /api/admin)
 *   header: Authorization: Bearer <access token>
 *
 * For the owner, and nobody else. The gate is ALERT_MANAGER_ID, the same
 * manager the failure alerts go to; with it unset this route answers 404 to
 * everyone, including the owner. A dashboard of who plays the game and how
 * often is not something to leave open by accident -- the offers table was
 * open for weeks (044) and that was only a transfer market.
 *
 * WHAT IS REAL HERE AND WHAT IS NOT
 *
 * Every figure comes from something the game already records. There is no
 * page-view tracking and none has been added, so there are no "visits" and no
 * "unique visitors" -- those would have to be invented, and a number you
 * cannot defend is worse than no number at all.
 *
 * What there is: managers.last_seen_at, stamped by /api/me on every page load
 * at most once every five minutes. That gives who came back and when, which
 * is the measurement that actually matters. "Playing now" means seen in the
 * last fifteen minutes and is called that rather than "online", because a
 * five minute stamp cannot tell you who has the tab open this second.
 *
 * Revenue is zero because nothing is sold yet. It is shown anyway, as a zero,
 * rather than left out -- the day it stops being zero is worth seeing.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { TARGET_TIER } from '../../../lib/claimClub'

const OWNER = process.env.ALERT_MANAGER_ID ?? ''

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

/** midnight in Lagos, as an instant. WAT is UTC+1 all year. */
function startOfDayLagos(): Date {
  const lagos = new Date(Date.now() + HOUR)
  return new Date(
    Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), lagos.getUTCDate()) - HOUR,
  )
}

async function countSince(table: string, column: string, since: string): Promise<number> {
  const { count } = await supabaseAdmin
    .from(table)
    .select('*', { count: 'exact', head: true })
    .gte(column, since)
  return count ?? 0
}

export async function GET(request: Request) {
  // not 401: an unauthorised caller should not learn the route exists
  if (!OWNER) return NextResponse.json({ ok: false }, { status: 404 })

  const header = request.headers.get('authorization') ?? ''
  const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
  if (!token) return NextResponse.json({ ok: false }, { status: 404 })

  const { data: userData } = await supabaseAdmin.auth.getUser(token)
  if (!userData?.user || userData.user.id !== OWNER) {
    return NextResponse.json({ ok: false }, { status: 404 })
  }

  try {
    const now = Date.now()
    const today = startOfDayLagos().toISOString()

    // ---- managers, and whether they came back ----------------------------
    const { data: managers } = await supabaseAdmin
      .from('managers')
      .select('id, username, created_at, last_seen_at')
      .order('created_at')

    const all = managers ?? []
    const seen = (m: { last_seen_at: string | null }) =>
      m.last_seen_at ? new Date(m.last_seen_at).getTime() : 0
    const joined = (m: { created_at: string }) => new Date(m.created_at).getTime()

    const playingNow = all.filter((m) => now - seen(m) < 15 * 60 * 1000).length
    const activeToday = all.filter((m) => m.last_seen_at && m.last_seen_at >= today).length
    const active7 = all.filter((m) => now - seen(m) < 7 * DAY).length
    const active30 = all.filter((m) => now - seen(m) < 30 * DAY).length
    const newToday = all.filter((m) => m.created_at >= today).length
    const new7 = all.filter((m) => now - joined(m) < 7 * DAY).length

    /**
     * STUCK AFTER A WEEK. Of the managers who have been here long enough to
     * leave, how many are still coming back? Anyone who joined in the last
     * seven days is excluded: they have not had the chance to lapse, and
     * counting them makes the figure flatter the newest week.
     */
    const settled = all.filter((m) => now - joined(m) >= 7 * DAY)
    const stuck = settled.filter((m) => now - seen(m) < 7 * DAY)
    const retention = settled.length
      ? Math.round((stuck.length / settled.length) * 100)
      : null

    // ---- room for more ---------------------------------------------------
    const { data: leagues } = await supabaseAdmin.from('leagues').select('id, tier')
    const bottom = (leagues ?? []).filter((l) => l.tier === TARGET_TIER).map((l) => l.id)
    const { data: inBottom } = bottom.length
      ? await supabaseAdmin.from('league_clubs').select('club_id').in('league_id', bottom)
      : { data: [] }
    const bottomIds = (inBottom ?? []).map((m) => m.club_id as string)
    const { count: freeSlots } = bottomIds.length
      ? await supabaseAdmin
          .from('clubs')
          .select('*', { count: 'exact', head: true })
          .in('id', bottomIds)
          .is('claimed_by', null)
          .is('manager_id', null)
      : { count: 0 }
    const { count: clubs } = await supabaseAdmin
      .from('clubs')
      .select('*', { count: 'exact', head: true })
    const { count: claimed } = await supabaseAdmin
      .from('clubs')
      .select('*', { count: 'exact', head: true })
      .not('claimed_by', 'is', null)

    // ---- the game itself -------------------------------------------------
    const { count: liveNow } = await supabaseAdmin
      .from('matches')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'live')
    const { count: playedToday } = await supabaseAdmin
      .from('matches')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'completed')
      .gte('match_date', today)
    const { count: archived } = await supabaseAdmin
      .from('match_archive')
      .select('*', { count: 'exact', head: true })

    // ---- what managers actually did --------------------------------------
    const [talksToday, offersToday, transfersToday] = await Promise.all([
      countSince('team_talks', 'created_at', today),
      countSince('offers', 'created_at', today),
      countSince('transfers', 'created_at', today),
    ])

    const { count: pushOn } = await supabaseAdmin
      .from('push_subscriptions')
      .select('*', { count: 'exact', head: true })

    const { data: season } = await supabaseAdmin
      .from('seasons')
      .select('season_number, start_date, end_date')
      .eq('is_active', true)
      .maybeSingle()

    return NextResponse.json({
      ok: true,
      at: new Date().toISOString(),
      people: {
        managers: all.length,
        playingNow,
        activeToday,
        active7,
        active30,
        newToday,
        new7,
        retention,
        settled: settled.length,
      },
      room: {
        clubs: clubs ?? 0,
        claimed: claimed ?? 0,
        freeSlots: freeSlots ?? 0,
        tier: TARGET_TIER,
      },
      game: {
        liveNow: liveNow ?? 0,
        playedToday: playedToday ?? 0,
        archived: archived ?? 0,
        season: season?.season_number ?? null,
        seasonEnds: season?.end_date ?? null,
      },
      doing: {
        talksToday,
        offersToday,
        transfersToday,
        pushOn: pushOn ?? 0,
      },
      money: { revenue: 0, note: 'nothing is sold yet' },
      /** every manager, newest first, so a name can be put to the numbers */
      roll: all
        .slice()
        .sort((a, b) => seen(b) - seen(a))
        .map((m) => ({
          username: m.username,
          joined: m.created_at,
          lastSeen: m.last_seen_at,
        })),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not read the numbers.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
