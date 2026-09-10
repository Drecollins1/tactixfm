/**
 * Club Empire — Play a match
 *
 * POST /api/play
 *   header: Authorization: Bearer <access token>
 *   body:   { matchId }
 *
 * Loads the fixture, sends both Starting XIs to the match engine, saves the
 * result, and updates the league table.
 *
 * Only the Starting XI is sent. The bench and reserves stay behind, which is
 * what makes squad roles worth setting.
 *
 * A manager can only play matches their own club is in. The Phase 5
 * scheduler will need its own way in for AI-versus-AI matches; this route is
 * deliberately not that.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'

const ENGINE = 'https://club-empire-engine.onrender.com/api/simulate-match'

// the engine's own limits, checked here so we fail with a clear message
// rather than a schema error from another service
const MIN_PLAYERS = 3
const MAX_PLAYERS = 25
const MAX_KEEPERS = 3

interface EnginePlayer {
  name: string
  position: string
  rating: number
}

interface DbPlayer {
  name: string
  position: string
  overall_rating: number
  squad_role: string | null
}

function toEngineTeam(
  club: { name: string; selected_formation: string | null; selected_tactic: string | null },
  players: DbPlayer[],
) {
  return {
    name: club.name,
    formation: club.selected_formation ?? '4-4-2',
    tactic: club.selected_tactic ?? 'balanced',
    players: players.map<EnginePlayer>((p) => ({
      name: p.name,
      position: p.position,
      rating: p.overall_rating,
    })),
  }
}

/** Says plainly what is wrong with a squad, rather than letting the engine reject it. */
function squadProblem(clubName: string, players: DbPlayer[]): string | null {
  if (players.length < MIN_PLAYERS) {
    return `${clubName} has only ${players.length} players in its Starting XI.`
  }
  if (players.length > MAX_PLAYERS) {
    return `${clubName} has ${players.length} players in its Starting XI, which is too many.`
  }
  const keepers = players.filter((p) => p.position === 'GK').length
  if (keepers === 0) {
    return `${clubName} has no goalkeeper in its Starting XI.`
  }
  if (keepers > MAX_KEEPERS) {
    return `${clubName} has ${keepers} goalkeepers in its Starting XI.`
  }
  return null
}

export async function POST(request: Request) {
  let claimedMatchId: string | null = null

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

    const body = await request.json().catch(() => null)
    const matchId = String(body?.matchId ?? '').trim()

    if (!matchId) {
      return NextResponse.json(
        { ok: false, error: 'No match was given.' },
        { status: 400 },
      )
    }

    // ---- their club ------------------------------------------------------
    const { data: myClub, error: myErr } = await supabaseAdmin
      .from('clubs')
      .select('id')
      .eq('claimed_by', userData.user.id)
      .maybeSingle()

    if (myErr) throw new Error(`Could not read your club: ${myErr.message}`)
    if (!myClub) {
      return NextResponse.json(
        { ok: false, error: 'You have not claimed a club yet.' },
        { status: 400 },
      )
    }

    // ---- the fixture -----------------------------------------------------
    const { data: match, error: matchErr } = await supabaseAdmin
      .from('matches')
      .select('id, league_id, round, status, home_club_id, away_club_id, match_date')
      .eq('id', matchId)
      .maybeSingle()

    if (matchErr) throw new Error(`Could not read the match: ${matchErr.message}`)
    if (!match) {
      return NextResponse.json(
        { ok: false, error: 'That match does not exist.' },
        { status: 400 },
      )
    }

    if (match.home_club_id !== myClub.id && match.away_club_id !== myClub.id) {
      return NextResponse.json(
        { ok: false, error: 'That is not one of your matches.' },
        { status: 403 },
      )
    }

    if (match.status !== 'scheduled') {
      return NextResponse.json(
        { ok: false, error: `That match is already ${match.status}.` },
        { status: 400 },
      )
    }

    // ---- has it kicked off? ----------------------------------------------
    // Checked here rather than only in the page. A hidden button is not a
    // rule; this is.
    if (match.match_date) {
      const kickoff = new Date(match.match_date).getTime()
      if (Number.isFinite(kickoff) && kickoff > Date.now()) {
        const when = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Africa/Lagos',
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(new Date(match.match_date))

        return NextResponse.json(
          {
            ok: false,
            error: `That match has not kicked off yet. It starts ${when} WAT.`,
          },
          { status: 400 },
        )
      }
    }

    // ---- claim it before doing any work ----------------------------------
    // Stops the same match being played twice at once, which would double
    // the points awarded.
    const { data: claimed, error: claimErr } = await supabaseAdmin
      .from('matches')
      .update({ status: 'in_progress' })
      .eq('id', match.id)
      .eq('status', 'scheduled')
      .select('id')

    if (claimErr) throw new Error(`Could not start the match: ${claimErr.message}`)
    if (!claimed || claimed.length === 0) {
      return NextResponse.json(
        { ok: false, error: 'That match is already being played.' },
        { status: 400 },
      )
    }
    claimedMatchId = match.id

    // ---- both clubs and both Starting XIs ---------------------------------
    const { data: clubs, error: clubsErr } = await supabaseAdmin
      .from('clubs')
      .select('id, name, selected_formation, selected_tactic')
      .in('id', [match.home_club_id, match.away_club_id])

    if (clubsErr) throw new Error(`Could not read the clubs: ${clubsErr.message}`)

    const home = clubs?.find((c) => c.id === match.home_club_id)
    const away = clubs?.find((c) => c.id === match.away_club_id)

    if (!home || !away) throw new Error('One of the clubs is missing.')

    const { data: allPlayers, error: playerErr } = await supabaseAdmin
      .from('players')
      .select('club_id, name, position, overall_rating, squad_role')
      .in('club_id', [home.id, away.id])
      .eq('squad_role', 'Starting XI')

    if (playerErr) throw new Error(`Could not read the squads: ${playerErr.message}`)

    const homePlayers = (allPlayers ?? []).filter((p) => p.club_id === home.id)
    const awayPlayers = (allPlayers ?? []).filter((p) => p.club_id === away.id)

    for (const [club, players] of [
      [home, homePlayers],
      [away, awayPlayers],
    ] as const) {
      const problem = squadProblem(club.name, players as DbPlayer[])
      if (problem) {
        await supabaseAdmin
          .from('matches')
          .update({ status: 'scheduled' })
          .eq('id', match.id)
        claimedMatchId = null
        return NextResponse.json({ ok: false, error: problem }, { status: 400 })
      }
    }

    // ---- play it ----------------------------------------------------------
    const res = await fetch(ENGINE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        homeTeam: toEngineTeam(home, homePlayers as DbPlayer[]),
        awayTeam: toEngineTeam(away, awayPlayers as DbPlayer[]),
      }),
    })

    if (!res.ok) {
      const detail = await res.text()
      throw new Error(`The match engine refused the request: ${detail.slice(0, 300)}`)
    }

    const result = await res.json()
    const homeScore = Number(result.homeScore)
    const awayScore = Number(result.awayScore)

    if (!Number.isInteger(homeScore) || !Number.isInteger(awayScore)) {
      throw new Error('The match engine returned a result we could not read.')
    }

    // ---- save the result --------------------------------------------------
    const { error: saveErr } = await supabaseAdmin
      .from('matches')
      .update({
        home_score: homeScore,
        away_score: awayScore,
        status: 'completed',
        commentary: result.events ?? [],
        match_stats: result.stats ?? null,
        stats_applied: false,
      })
      .eq('id', match.id)

    if (saveErr) throw new Error(`Could not save the result: ${saveErr.message}`)
    claimedMatchId = null

    // ---- update the table -------------------------------------------------
    // stats_applied is the guard: points are added once, and only once, even
    // if this route is somehow run again for the same match.
    const { data: applied, error: applyErr } = await supabaseAdmin
      .from('matches')
      .update({ stats_applied: true })
      .eq('id', match.id)
      .eq('stats_applied', false)
      .select('id')

    if (applyErr) throw new Error(`Could not update the table: ${applyErr.message}`)

    if (applied && applied.length > 0) {
      for (const [clubId, scored, conceded] of [
        [home.id, homeScore, awayScore],
        [away.id, awayScore, homeScore],
      ] as const) {
        const { data: row } = await supabaseAdmin
          .from('league_clubs')
          .select('id, played, won, drawn, lost, goals_for, goals_against, points')
          .eq('league_id', match.league_id)
          .eq('club_id', clubId)
          .maybeSingle()

        if (!row) continue

        const win = scored > conceded
        const draw = scored === conceded

        await supabaseAdmin
          .from('league_clubs')
          .update({
            played: (row.played ?? 0) + 1,
            won: (row.won ?? 0) + (win ? 1 : 0),
            drawn: (row.drawn ?? 0) + (draw ? 1 : 0),
            lost: (row.lost ?? 0) + (!win && !draw ? 1 : 0),
            goals_for: (row.goals_for ?? 0) + scored,
            goals_against: (row.goals_against ?? 0) + conceded,
            points: (row.points ?? 0) + (win ? 3 : draw ? 1 : 0),
          })
          .eq('id', row.id)
      }
    }

    return NextResponse.json({
      ok: true,
      matchId: match.id,
      round: match.round,
      home: home.name,
      away: away.name,
      homeScore,
      awayScore,
      events: Array.isArray(result.events) ? result.events.length : 0,
      tableUpdated: Boolean(applied && applied.length > 0),
    })
  } catch (err) {
    // put the fixture back if we claimed it and then failed
    if (claimedMatchId) {
      await supabaseAdmin
        .from('matches')
        .update({ status: 'scheduled' })
        .eq('id', claimedMatchId)
    }
    const message = err instanceof Error ? err.message : 'Could not play the match.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
