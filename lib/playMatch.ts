/**
 * Club Empire — Playing a match
 *
 * The one place a match is actually played. Both the manager's Play button
 * and the batch simulator call this, so there is a single copy of the rules
 * for awarding points.
 *
 * There is deliberately no permission check in here. Whoever calls it has
 * already decided the caller is allowed to.
 */

import { supabaseAdmin } from './supabaseAdmin'

const ENGINE = 'https://club-empire-engine.onrender.com/api/simulate-match'

// the engine's own limits, checked here so we fail with a clear message
const MIN_PLAYERS = 3
const MAX_PLAYERS = 25
const MAX_KEEPERS = 3

interface DbPlayer {
  club_id: string
  name: string
  position: string
  overall_rating: number
}

interface DbClub {
  id: string
  name: string
  selected_formation: string | null
  selected_tactic: string | null
}

export interface PlayedMatch {
  matchId: string
  round: number | null
  home: string
  away: string
  homeScore: number
  awayScore: number
  events: number
  tableUpdated: boolean
}

export class MatchError extends Error {}

function toEngineTeam(club: DbClub, players: DbPlayer[]) {
  return {
    name: club.name,
    formation: club.selected_formation ?? '4-4-2',
    tactic: club.selected_tactic ?? 'balanced',
    players: players.map((p) => ({
      name: p.name,
      position: p.position,
      rating: p.overall_rating,
    })),
  }
}

/** Says plainly what is wrong with a squad rather than letting the engine reject it. */
function squadProblem(clubName: string, players: DbPlayer[]): string | null {
  if (players.length < MIN_PLAYERS) {
    return `${clubName} has only ${players.length} players in its Starting XI.`
  }
  if (players.length > MAX_PLAYERS) {
    return `${clubName} has ${players.length} players in its Starting XI, which is too many.`
  }
  const keepers = players.filter((p) => p.position === 'GK').length
  if (keepers === 0) return `${clubName} has no goalkeeper in its Starting XI.`
  if (keepers > MAX_KEEPERS) {
    return `${clubName} has ${keepers} goalkeepers in its Starting XI.`
  }
  return null
}

/**
 * Play one scheduled match and write the result.
 *
 * Claims the fixture first, so the same match cannot be played twice at once
 * and have its points counted twice. Puts it back if anything then fails.
 */
export async function playMatch(matchId: string): Promise<PlayedMatch> {
  let claimed = false

  try {
    const { data: match, error: matchErr } = await supabaseAdmin
      .from('matches')
      .select('id, league_id, round, status, home_club_id, away_club_id')
      .eq('id', matchId)
      .maybeSingle()

    if (matchErr) throw new MatchError(`Could not read the match: ${matchErr.message}`)
    if (!match) throw new MatchError('That match does not exist.')
    if (match.status !== 'scheduled') {
      throw new MatchError(`That match is already ${match.status}.`)
    }

    const { data: claim, error: claimErr } = await supabaseAdmin
      .from('matches')
      .update({ status: 'in_progress' })
      .eq('id', match.id)
      .eq('status', 'scheduled')
      .select('id')

    if (claimErr) throw new MatchError(`Could not start the match: ${claimErr.message}`)
    if (!claim || claim.length === 0) {
      throw new MatchError('That match is already being played.')
    }
    claimed = true

    // ---- both clubs and both Starting XIs --------------------------------
    const { data: clubs, error: clubsErr } = await supabaseAdmin
      .from('clubs')
      .select('id, name, selected_formation, selected_tactic')
      .in('id', [match.home_club_id, match.away_club_id])

    if (clubsErr) throw new MatchError(`Could not read the clubs: ${clubsErr.message}`)

    const home = clubs?.find((c) => c.id === match.home_club_id)
    const away = clubs?.find((c) => c.id === match.away_club_id)
    if (!home || !away) throw new MatchError('One of the clubs is missing.')

    const { data: allPlayers, error: playerErr } = await supabaseAdmin
      .from('players')
      .select('club_id, name, position, overall_rating')
      .in('club_id', [home.id, away.id])
      .eq('squad_role', 'Starting XI')

    if (playerErr) throw new MatchError(`Could not read the squads: ${playerErr.message}`)

    const homePlayers = (allPlayers ?? []).filter((p) => p.club_id === home.id)
    const awayPlayers = (allPlayers ?? []).filter((p) => p.club_id === away.id)

    for (const [club, players] of [
      [home, homePlayers],
      [away, awayPlayers],
    ] as const) {
      const problem = squadProblem(club.name, players as DbPlayer[])
      if (problem) throw new MatchError(problem)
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
      throw new MatchError(
        `The match engine refused the request: ${detail.slice(0, 300)}`,
      )
    }

    const result = await res.json()
    const homeScore = Number(result.homeScore)
    const awayScore = Number(result.awayScore)

    if (!Number.isInteger(homeScore) || !Number.isInteger(awayScore)) {
      throw new MatchError('The match engine returned a result we could not read.')
    }

    // ---- save the result ---------------------------------------------------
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

    if (saveErr) throw new MatchError(`Could not save the result: ${saveErr.message}`)
    claimed = false

    // ---- update the table --------------------------------------------------
    // stats_applied is the guard: points land once and only once.
    const { data: applied, error: applyErr } = await supabaseAdmin
      .from('matches')
      .update({ stats_applied: true })
      .eq('id', match.id)
      .eq('stats_applied', false)
      .select('id')

    if (applyErr) throw new MatchError(`Could not update the table: ${applyErr.message}`)

    const tableUpdated = Boolean(applied && applied.length > 0)

    if (tableUpdated) {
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

    return {
      matchId: match.id,
      round: match.round,
      home: home.name,
      away: away.name,
      homeScore,
      awayScore,
      events: Array.isArray(result.events) ? result.events.length : 0,
      tableUpdated,
    }
  } catch (err) {
    if (claimed) {
      await supabaseAdmin
        .from('matches')
        .update({ status: 'scheduled' })
        .eq('id', matchId)
    }
    throw err
  }
}
