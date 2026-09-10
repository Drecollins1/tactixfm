/**
 * Club Empire — Save squad selection
 *
 * POST /api/squad-select
 *   header: Authorization: Bearer <access token>
 *   body:   { picks: number[] }   -- 18 pool_id values
 *
 * Replaces the club's AI squad with the manager's own. Per the confirmed
 * design, the old AI players are removed now rather than at Sunday rollover,
 * so the manager can play this week.
 *
 * The remaining 7 of the 25-man squad are generated automatically as
 * reserves, so every club still has cover for injuries and rotation.
 *
 * Like club setup, this can only happen once.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import {
  generateAtPositions,
  type GeneratedPlayer,
  type Position,
  type Tier,
} from '../../../lib/playerGenerator'

const SQUAD_SIZE = 25
const PICK_COUNT = 18
const AUTO_FILL = SQUAD_SIZE - PICK_COUNT // 7

const TIERS = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Elite']

const KEEPERS = ['GK']
const DEFENDERS = ['CB', 'LB', 'RB']
const MIDFIELDERS = ['CDM', 'CM', 'CAM', 'LM', 'RM']
const FORWARDS = ['ST', 'CF', 'LW', 'RW']

/** Enough of each to field a legal side in any of the ten formations. */
const MINIMUMS = [
  { label: 'goalkeepers', positions: KEEPERS, min: 2 },
  { label: 'defenders', positions: DEFENDERS, min: 5 },
  { label: 'midfielders', positions: MIDFIELDERS, min: 5 },
  { label: 'forwards', positions: FORWARDS, min: 3 },
]

type PoolPlayer = GeneratedPlayer & { pool_id: number }

/**
 * Fill a legal 4-4-2 with the best available player for each slot, then a
 * bench of 7, then the rest as reserves. Mirrors what leagueCreator does for
 * AI clubs so both kinds of squad look the same to the rest of the app.
 */
function assignRoles(players: (GeneratedPlayer & { club_id: string })[]) {
  const withRole = players.map((p) => ({ ...p, squad_role: 'Reserve' }))
  const taken = new Set<number>()

  const startingShape = [
    KEEPERS,
    DEFENDERS, DEFENDERS, DEFENDERS, DEFENDERS,
    MIDFIELDERS, MIDFIELDERS, MIDFIELDERS, MIDFIELDERS,
    FORWARDS, FORWARDS,
  ]

  for (const allowed of startingShape) {
    let bestIdx = -1
    let bestRating = -1

    for (let i = 0; i < withRole.length; i++) {
      if (taken.has(i)) continue
      if (!allowed.includes(withRole[i].position)) continue
      if (withRole[i].overall_rating > bestRating) {
        bestRating = withRole[i].overall_rating
        bestIdx = i
      }
    }

    if (bestIdx >= 0) {
      withRole[bestIdx].squad_role = 'Starting XI'
      taken.add(bestIdx)
    }
  }

  // next 7 by rating go on the bench
  const remaining = withRole
    .map((p, i) => ({ i, rating: p.overall_rating }))
    .filter(({ i }) => !taken.has(i))
    .sort((a, b) => b.rating - a.rating)

  for (const { i } of remaining.slice(0, 7)) {
    withRole[i].squad_role = 'Bench'
    taken.add(i)
  }

  return withRole
}

export async function POST(request: Request) {
  try {
    const header = request.headers.get('authorization') ?? ''
    const token = header.toLowerCase().startsWith('bearer ')
      ? header.slice(7).trim()
      : ''

    if (!token) {
      return NextResponse.json(
        { ok: false, error: 'You are not signed in.' },
        { status: 401 },
      )
    }

    const { data: userData, error: userErr } =
      await supabaseAdmin.auth.getUser(token)

    if (userErr || !userData?.user) {
      return NextResponse.json(
        { ok: false, error: 'Your session has expired. Sign in again.' },
        { status: 401 },
      )
    }

    const managerId = userData.user.id

    const body = await request.json().catch(() => null)
    const rawPicks: unknown = body?.picks

    if (!Array.isArray(rawPicks)) {
      return NextResponse.json(
        { ok: false, error: 'No players were sent.' },
        { status: 400 },
      )
    }

    const picks = Array.from(new Set(rawPicks.map(Number))).filter((n) =>
      Number.isInteger(n),
    )

    if (picks.length !== PICK_COUNT) {
      return NextResponse.json(
        { ok: false, error: `Pick exactly ${PICK_COUNT} players.` },
        { status: 400 },
      )
    }

    // ---- their club ------------------------------------------------------
    const { data: club, error: clubErr } = await supabaseAdmin
      .from('clubs')
      .select('id, name, league_tier, selection_pool, squad_selected_at, setup_completed_at')
      .eq('claimed_by', managerId)
      .maybeSingle()

    if (clubErr) throw new Error(`Could not read your club: ${clubErr.message}`)

    if (!club) {
      return NextResponse.json(
        { ok: false, error: 'You have not claimed a club yet.' },
        { status: 400 },
      )
    }

    if (!club.setup_completed_at) {
      return NextResponse.json(
        { ok: false, error: 'Name your club before picking a squad.' },
        { status: 400 },
      )
    }

    if (club.squad_selected_at) {
      return NextResponse.json(
        { ok: false, error: 'You have already picked your squad.' },
        { status: 400 },
      )
    }

    const pool = (club.selection_pool ?? []) as PoolPlayer[]

    if (pool.length === 0) {
      return NextResponse.json(
        { ok: false, error: 'Your pool has not been created yet.' },
        { status: 400 },
      )
    }

    // ---- are these real picks from THEIR pool? ---------------------------
    const chosen: PoolPlayer[] = []

    for (const id of picks) {
      const found = pool.find((p) => p.pool_id === id)
      if (!found) {
        return NextResponse.json(
          { ok: false, error: 'One of those players is not in your pool.' },
          { status: 400 },
        )
      }
      chosen.push(found)
    }

    // ---- can they actually field a team? ---------------------------------
    for (const rule of MINIMUMS) {
      const count = chosen.filter((p) => rule.positions.includes(p.position)).length
      if (count < rule.min) {
        return NextResponse.json(
          {
            ok: false,
            error: `You need at least ${rule.min} ${rule.label}. You picked ${count}.`,
          },
          { status: 400 },
        )
      }
    }

    // ---- claim the one-time slot BEFORE touching any players -------------
    // If this update matches nothing, another request got here first and we
    // must not delete a squad it has already built.
    const { data: claimed, error: claimErr } = await supabaseAdmin
      .from('clubs')
      .update({ squad_selected_at: new Date().toISOString() })
      .eq('id', club.id)
      .is('squad_selected_at', null)
      .select('id')

    if (claimErr) throw new Error(`Could not save your squad: ${claimErr.message}`)

    if (!claimed || claimed.length === 0) {
      return NextResponse.json(
        { ok: false, error: 'You have already picked your squad.' },
        { status: 400 },
      )
    }

    // ---- out with the AI squad -------------------------------------------
    const { error: deleteErr } = await supabaseAdmin
      .from('players')
      .delete()
      .eq('club_id', club.id)

    if (deleteErr) throw new Error(`Could not clear the old squad: ${deleteErr.message}`)

    // ---- in with theirs, plus 7 automatic reserves ------------------------
    const tier = TIERS.includes(club.league_tier ?? '')
      ? (club.league_tier as Tier)
      : 'Bronze'

    // What a balanced 25-man squad looks like. The reserves top up
    // whatever the manager's 18 left thin, rather than being a fixed list.
    const TARGET: Record<string, number> = {
      GK: 3, CB: 4, LB: 2, RB: 2,
      CDM: 2, CM: 3, CAM: 2, LM: 1, RM: 1,
      ST: 2, CF: 1, LW: 1, RW: 1,
    }

    const have: Record<string, number> = {}
    for (const p of chosen) have[p.position] = (have[p.position] ?? 0) + 1

    const needed: Position[] = []
    for (const [pos, target] of Object.entries(TARGET)) {
      const short = target - (have[pos] ?? 0)
      for (let i = 0; i < short; i++) needed.push(pos as Position)
    }

    // if the picks already cover everything, add general outfield cover
    while (needed.length < AUTO_FILL) needed.push('CM')

    const extras = generateAtPositions(tier, needed.slice(0, AUTO_FILL))

    const squad = [...chosen, ...extras].map((p) => {
      // pool_id is a handle for the picking screen, not a player column
      const { pool_id: _ignored, ...player } = p as PoolPlayer
      return { ...player, club_id: club.id }
    })

    const withRoles = assignRoles(squad)

    const { error: insertErr } = await supabaseAdmin
      .from('players')
      .insert(withRoles)

    if (insertErr) {
      throw new Error(
        `Could not save your squad: ${insertErr.message}. Your club now has no players -- contact support.`,
      )
    }

    return NextResponse.json({
      ok: true,
      clubName: club.name,
      squadSize: withRoles.length,
      picked: chosen.length,
      autoFilled: extras.length,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not save your squad.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
