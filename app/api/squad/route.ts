/**
 * Tactix FM — Squad
 *
 * GET  /api/squad   -> the manager's players, plus formation and tactic
 * POST /api/squad   -> save the tactic, and/or the Starting XI and bench
 *   body: { tactic?, formation?, startingXI?: string[], bench?: string[] }
 *
 * Both identify the manager from the access token, never from the request,
 * so nobody can read or change another club's setup.
 *
 * STARTING XI (chat 39): the manager picks 11 players. The rules are checked
 * here with clear messages, and again inside the set_lineup() database
 * function, which changes every player's role in ONE statement -- so a club
 * can never be left half-saved with no valid XI.
 *
 * The bench is the 7 substitutes for a match -- only they can come on (chat
 * 39). A manager chooses them; if an XI is sent without a bench, the best 7 of
 * the rest are used, so nobody is ever left without substitutes.
 *
 * FORMATION (chat 39): the engine now uses it, so the Starting XI must match
 * the shape chosen -- pick 3-5-2 and you field 3 defenders, 5 midfielders and
 * 2 forwards. The rules come from the engine itself, so the two can never
 * drift apart.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { FORMATIONS as SHAPES, DEFAULT_FORMATION } from '../../../lib/engine/match-engine'
import { lineupProblem } from '../../../lib/lineup'

export const FORMATIONS = Object.keys(SHAPES)

export const TACTICS = ['attacking', 'balanced', 'defensive', 'counter']

const XI_SIZE = 11
const BENCH_SIZE = 7

const GROUPS = {
  gk: { label: 'goalkeeper', positions: ['GK'] },
  def: { label: 'defenders', positions: ['CB', 'LB', 'RB', 'LWB', 'RWB'] },
  mid: { label: 'midfielders', positions: ['CDM', 'CM', 'CAM', 'LM', 'RM'] },
  fwd: { label: 'forwards', positions: ['ST', 'CF', 'LW', 'RW'] },
}

/** Exactly the shape the chosen formation calls for. */
export function xiRulesFor(formation: string | null | undefined) {
  const shape = (SHAPES[formation ?? ''] ?? SHAPES[DEFAULT_FORMATION]).shape
  return [
    { ...GROUPS.gk, min: 1, max: 1 },
    { ...GROUPS.def, min: shape.def, max: shape.def },
    { ...GROUPS.mid, min: shape.mid, max: shape.mid },
    { ...GROUPS.fwd, min: shape.fwd, max: shape.fwd },
  ]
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

export async function GET(request: Request) {
  try {
    const who = await managerFrom(request)
    if ('error' in who) {
      return NextResponse.json({ ok: false, error: who.error }, { status: who.status })
    }

    const { data: club, error: clubErr } = await supabaseAdmin
      .from('clubs')
      .select('id, name, league_tier, selected_formation, selected_tactic, squad_selected_at')
      .eq('claimed_by', who.managerId)
      .maybeSingle()

    if (clubErr) throw new Error(`Could not read your club: ${clubErr.message}`)

    if (!club) {
      return NextResponse.json(
        { ok: false, error: 'You have not claimed a club yet.' },
        { status: 400 },
      )
    }

    const { data: players, error: playerErr } = await supabaseAdmin
      .from('players')
      .select(
        'id, name, age, position, squad_role, overall_rating, potential_rating, profile, freshness, injured_for, pace, shooting, passing, defending',
      )
      .eq('club_id', club.id)
      .order('overall_rating', { ascending: false })

    if (playerErr) throw new Error(`Could not read your squad: ${playerErr.message}`)

    /**
     * WHO YOU PLAY NEXT (chat 41, from Dare's test: "opponent players to be
     * seen, so it helps managers to decide their squad").
     *
     * Their likely eleven and their shape -- what a manager would know from
     * having watched them -- and nothing more. No freshness, no bench, no
     * reserves: picking your side should be a decision, not a calculation.
     * It cuts both ways, since they can read yours too.
     */
    let opponent: {
      name: string
      formation: string
      atHome: boolean
      kickoff: string | null
      players: { name: string; position: string; overall_rating: number }[]
    } | null = null

    const { data: nextMatch } = await supabaseAdmin
      .from('matches')
      .select('home_club_id, away_club_id, match_date')
      .eq('status', 'scheduled')
      .or(`home_club_id.eq.${club.id},away_club_id.eq.${club.id}`)
      .order('match_date', { ascending: true })
      .limit(1)
      .maybeSingle()

    if (nextMatch) {
      const theirId =
        nextMatch.home_club_id === club.id ? nextMatch.away_club_id : nextMatch.home_club_id

      const [{ data: them }, { data: theirXi }] = await Promise.all([
        supabaseAdmin
          .from('clubs')
          .select('name, selected_formation')
          .eq('id', theirId)
          .maybeSingle(),
        supabaseAdmin
          .from('players')
          .select('name, position, overall_rating')
          .eq('club_id', theirId)
          .eq('squad_role', 'Starting XI')
          .order('overall_rating', { ascending: false }),
      ])

      if (them) {
        opponent = {
          name: them.name,
          formation: them.selected_formation ?? '4-4-2',
          atHome: nextMatch.home_club_id === club.id,
          kickoff: nextMatch.match_date ?? null,
          players: theirXi ?? [],
        }
      }
    }

    return NextResponse.json({
      ok: true,
      club: {
        id: club.id,
        name: club.name,
        tier: club.league_tier,
        formation: club.selected_formation ?? '4-4-2',
        tactic: club.selected_tactic ?? 'balanced',
        squadPicked: Boolean(club.squad_selected_at),
      },
      players: players ?? [],
      formations: FORMATIONS,
      shapes: Object.fromEntries(Object.entries(SHAPES).map(([k, v]) => [k, v.shape])),
      tactics: TACTICS,
      xiRules: xiRulesFor(club.selected_formation),
      opponent,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not load your squad.'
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
    const formation = body?.formation ? String(body.formation) : null
    const tactic = body?.tactic ? String(body.tactic) : null
    const startingXI: string[] | null = Array.isArray(body?.startingXI)
      ? body.startingXI.map((x: unknown) => String(x))
      : null
    const chosenBench: string[] | null = Array.isArray(body?.bench)
      ? body.bench.map((x: unknown) => String(x))
      : null

    if (!formation && !tactic && !startingXI) {
      return NextResponse.json(
        { ok: false, error: 'Nothing to save.' },
        { status: 400 },
      )
    }

    if (formation && !FORMATIONS.includes(formation)) {
      return NextResponse.json(
        { ok: false, error: 'That is not a formation you can play.' },
        { status: 400 },
      )
    }

    if (tactic && !TACTICS.includes(tactic)) {
      return NextResponse.json(
        { ok: false, error: 'That is not a tactic you can play.' },
        { status: 400 },
      )
    }

    const { data: club, error: clubErr } = await supabaseAdmin
      .from('clubs')
      .select('id, selected_formation')
      .eq('claimed_by', who.managerId)
      .maybeSingle()

    if (clubErr) throw new Error(`Could not read your club: ${clubErr.message}`)

    if (!club) {
      return NextResponse.json(
        { ok: false, error: 'You have not claimed a club yet.' },
        { status: 400 },
      )
    }

    // Changing formation alone must leave a legal side, so the XI is checked
    // against the new shape even when no XI was sent. A line is allowed to be
    // short only when the squad cannot fill it, so the rest of the squad has to
    // be read too, not just the eleven (chat 41).
    if (formation && !startingXI) {
      const { data: current } = await supabaseAdmin
        .from('players')
        .select('position, squad_role, injured_for')
        .eq('club_id', club.id)

      const all = current ?? []
      const inXi = all.filter((p) => p.squad_role === 'Starting XI')
      const outside = all.filter((p) => p.squad_role !== 'Starting XI')

      const wrong = lineupProblem(inXi, outside, xiRulesFor(formation))
      if (wrong) {
        return NextResponse.json(
          { ok: false, error: `${formation}: ${wrong} Change your Starting XI first.` },
          { status: 400 },
        )
      }
    }

    // ---- Starting XI ------------------------------------------------------
    if (startingXI) {
      const unique = Array.from(new Set(startingXI))
      if (unique.length !== XI_SIZE) {
        return NextResponse.json(
          { ok: false, error: `Pick exactly ${XI_SIZE} different players.` },
          { status: 400 },
        )
      }

      const { data: squad, error: squadErr } = await supabaseAdmin
        .from('players')
        .select('id, position, overall_rating, squad_role, injured_for, name')
        .eq('club_id', club.id)

      if (squadErr) throw new Error(`Could not read your squad: ${squadErr.message}`)

      const byId = new Map((squad ?? []).map((p) => [p.id as string, p]))
      const chosen = unique.map((id) => byId.get(id))

      if (chosen.some((p) => !p)) {
        return NextResponse.json(
          { ok: false, error: 'One of those players is not in your squad.' },
          { status: 400 },
        )
      }

      // An injured man cannot be picked (chat 40). The game puts one out two
      // minutes before kickoff if he is still there, but it should never have
      // been possible to choose him in the first place.
      const unfit = chosen.filter((p) => (p!.injured_for ?? 0) > 0)
      if (unfit.length > 0) {
        const names = unfit.map((p) => p!.name).join(', ')
        return NextResponse.json(
          {
            ok: false,
            error:
              unfit.length === 1
                ? `${names} is injured and cannot play yet.`
                : `${names} are injured and cannot play yet.`,
          },
          { status: 400 },
        )
      }

      // The shape is judged against the formation being saved, or the one
      // already chosen if the manager is only changing the side. A line may go
      // short only when there is nobody fit left to fill it (chat 41).
      const chosenIds = new Set(unique)
      const outside = (squad ?? []).filter((p) => !chosenIds.has(p.id as string))
      const wrong = lineupProblem(
        chosen as { position: string; injured_for?: number | null }[],
        outside,
        xiRulesFor(formation ?? club.selected_formation),
      )
      if (wrong) {
        return NextResponse.json({ ok: false, error: wrong }, { status: 400 })
      }

      // the bench: the manager's choice, else the best 7 of everyone else
      const xiSet = new Set(unique)
      const rest = (squad ?? []).filter((p) => !xiSet.has(p.id as string))

      let bench: string[]
      if (chosenBench) {
        bench = Array.from(new Set(chosenBench)).filter((id) => !xiSet.has(id))
        if (bench.length > BENCH_SIZE) {
          return NextResponse.json(
            { ok: false, error: `Pick at most ${BENCH_SIZE} substitutes.` },
            { status: 400 },
          )
        }
        const ids = new Set(rest.map((p) => p.id as string))
        if (bench.some((id) => !ids.has(id))) {
          return NextResponse.json(
            { ok: false, error: 'One of those substitutes is not in your squad.' },
            { status: 400 },
          )
        }
        // keep a substitute goalkeeper if the squad has a spare one at all
        const benchKeepers = rest.filter(
          (p) => bench.includes(p.id as string) && p.position === 'GK',
        ).length
        if (benchKeepers < 1 && rest.some((p) => p.position === 'GK')) {
          return NextResponse.json(
            { ok: false, error: 'Keep one goalkeeper among your substitutes.' },
            { status: 400 },
          )
        }
      } else {
        bench = rest
          .sort((a, b) => (b.overall_rating ?? 0) - (a.overall_rating ?? 0))
          .slice(0, BENCH_SIZE)
          .map((p) => p.id as string)
      }

      const { error: lineupErr } = await supabaseAdmin.rpc('set_lineup', {
        p_club_id: club.id,
        p_xi: unique,
        p_bench: bench,
      })

      if (lineupErr) {
        throw new Error(
          `Could not save your Starting XI: ${lineupErr.message.replace('BAD_LINEUP: ', '')}. Nothing was changed.`,
        )
      }
    }

    // ---- tactic (and formation, still stored) --------------------------------
    const update: Record<string, string> = {}
    if (formation) update.selected_formation = formation
    if (tactic) update.selected_tactic = tactic

    let savedFormation: string | null = null
    let savedTactic: string | null = null

    if (Object.keys(update).length > 0) {
      const { data: saved, error: saveErr } = await supabaseAdmin
        .from('clubs')
        .update(update)
        .eq('id', club.id)
        .select('selected_formation, selected_tactic')

      if (saveErr) throw new Error(`Could not save: ${saveErr.message}`)

      savedFormation = saved?.[0]?.selected_formation ?? null
      savedTactic = saved?.[0]?.selected_tactic ?? null
    }

    return NextResponse.json({
      ok: true,
      formation: savedFormation,
      tactic: savedTactic,
      lineupSaved: Boolean(startingXI),
      benchSaved: Boolean(chosenBench),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not save.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
