/**
 * Tactix FM — Playing a match
 *
 * The one place a match is actually played. Both the manager's Play button
 * (/api/play) and the scheduler (/api/simulate-due) call this, so there is a
 * single copy of the rules.
 *
 * LIVE MATCHES (chat 39): the engine plays the whole match at kickoff, but
 * the result is saved as status 'live', not 'completed'. The match page then
 * reveals the commentary in real time -- one match minute every 4 seconds
 * (a 6-minute match; was 5 seconds until chat 39),
 * counted from the scheduled kickoff -- and the score is hidden everywhere
 * else. At full_time_at the finish_matches() database function marks it
 * completed and adds the points to the league table, in one all-or-nothing
 * step with no read-then-write race.
 *
 * The match engine now runs inside the app (lib/engine), not on Render, so a
 * match plays instantly with no sleeping server to wake.
 *
 * PLAYED AS THE CLOCK RUNS (chat 42): kickoff now plays NOTHING beyond the
 * kickoff itself. The engine plays each minute when the clock reaches it
 * (advanceLive in lib/liveMatch.ts), so the result does not exist until it
 * happens. full_time_at is a placeholder a week ahead until the engine blows
 * for full time -- finish_matches() would complete a live match whose
 * full_time_at had passed, half-played or not.
 *
 * At kickoff the XI and bench each manager picked are recorded, so that
 * substitutions made during the match last for that match only.
 *
 * There is deliberately no permission check in here. Whoever calls it has
 * already decided the caller is allowed to.
 */

import { supabaseAdmin } from './supabaseAdmin'
import { attributesFrom } from './engine/attributes'
import { simulateMatch, ENFORCE_SHORT_SIDES } from './engine/match-engine'
import { withoutAccounts } from './engine/narrative'
import type { MatchEvent } from './engine/types'
import { shapeFor } from './lineup'
import { keptAfterMove } from './instructions'
import { moraleForClubs } from './clubMorale'
import type { ForfeitSide } from './forfeit'
import { whyKickoffWaits, KickoffHeld } from './kickoffGate'
import type { Team, Tactic, Position } from './engine/types'

/** Real seconds per match minute while a match is live. */
export const SECONDS_PER_MINUTE = 4

/** full_time_at until the engine blows for full time: a week ahead (chat 42). */
export const FULL_TIME_PLACEHOLDER_MS = 7 * 24 * 60 * 60 * 1000

const TACTICS: Tactic[] = ['attacking', 'balanced', 'defensive', 'counter']

// the engine's own limits, checked here so we fail with a clear message
const MIN_PLAYERS = 3
const MAX_PLAYERS = 25
const MAX_KEEPERS = 3

interface DbPlayer {
  id: string
  club_id: string
  name: string
  position: string
  overall_rating: number
  profile?: string | null
  [attribute: string]: unknown
}

interface DbClub {
  id: string
  name: string
  selected_formation: string | null
  stadium_level?: number | null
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
  fullTimeAt: string
}

export class MatchError extends Error {}

/**
 * THIS FIXTURE CANNOT BE PLAYED (chat 60).
 *
 * A separate error from MatchError on purpose. Everything else that goes
 * wrong here -- a missing club, an unreadable squad, a database that is
 * down -- is a fault, and the right answer is to leave the fixture
 * scheduled and try again in a minute. This one is not a fault: the club
 * genuinely has not got seven eligible men, trying again in a minute will
 * find the same seven missing, and the fixture would sit there being
 * retried for the rest of the season. That is exactly what production does
 * today, and it is what the walkover exists to end.
 *
 * So the scheduler catches THIS and resolves the fixture, and catches the
 * others and retries them. The type is the difference between them, which
 * is why it is not a string compared against a message.
 */
export class CannotFieldSide extends MatchError {
  constructor(
    public readonly side: ForfeitSide,
    message: string,
  ) {
    super(message)
    this.name = 'CannotFieldSide'
  }
}

/**
 * Exported for measurement only (chat 44). Asking "was 0-1 plausible?" of a
 * real fixture means replaying THAT fixture -- those eleven men, those
 * ratings, that tactic, that freshness -- thousands of times. A copy of this
 * in a sim script would answer a question about the copy, and the first time
 * the two drifted the answer would be quietly wrong. Nothing about the
 * function changes.
 */
export function toEngineTeam(club: DbClub, players: DbPlayer[], morale?: number): Team {
  const tactic = TACTICS.includes(club.selected_tactic as Tactic)
    ? (club.selected_tactic as Tactic)
    : 'balanced'
  return {
    name: club.name,
    // THE SHAPE FOLLOWS THE PLAYERS (chat 42). The manager's choice stands
    // when his eleven matches it; otherwise the side is judged as the shape he
    // has actually put out.
    formation: shapeFor(
      players as unknown as { position: string; plays?: string | null }[],
      club.selected_formation,
    ),
    // how settled the side is (chat 42): recent results, plus a team talk if
    // the manager gave one. Undefined means 50, which changes nothing.
    morale,
    // the home crowd (chat 40); only ever read for the side playing at home
    stadium: club.stadium_level ?? 1,
    tactic,
    players: players.map((p) => ({
      // his row, so a goal is credited to him and not to a namesake (chat 59)
      id: p.id,
      name: p.name,
      position: p.position as Position,
      rating: p.overall_rating,
      profile: p.profile ?? null,
      // how much is left in his legs (chat 40)
      freshness: typeof p.freshness === 'number' ? p.freshness : 100,
      // where the manager has put him, and his instruction (chat 41). A man
      // with no slot plays his own position; with no instruction, as normal.
      plays: (typeof p.plays === 'string' ? p.plays : undefined) as Position | undefined,
      push: typeof p.push === 'number' ? p.push : 0,
      // what he has been told, kept only where he is actually playing (chat 95)
      instruction: keptAfterMove(
        (p as { instruction?: unknown }).instruction,
        (typeof p.plays === 'string' ? p.plays : p.position) as string,
      ),
      // what he is actually good at (chat 40). Undefined for a row without
      // attributes, and the engine then reads him as an average player.
      attributes: attributesFrom(p as unknown as Record<string, unknown>),
    })),
  }
}

/**
 * ELIGIBLE TO TAKE THE FIELD (chat 60, Ola's decision).
 *
 * A man unavailable through INJURY does not play, and is not counted
 * towards the minimum. He may still be sitting in the Starting XI --
 * cover_injuries() swaps him for a fit substitute before kickoff, but only
 * if the squad has one, and a thin squad does not. Before this, playMatch
 * read the eleven as it stood and an injured man took the field.
 *
 * LOW FRESHNESS IS NOT THE SAME THING, and the distinction matters. Tired
 * legs are a selection problem: the man is available, he simply gives less
 * on the day, which the engine already prices through onTheDay(). He counts
 * towards the minimum in full. Only `injured_for > 0` makes a player
 * unavailable.
 */
export function isEligible(p: Record<string, unknown>): boolean {
  return Number(p.injured_for ?? 0) <= 0
}

/**
 * THE MINIMUM SIDE (chat 60). Seven to eleven eligible men, exactly one of
 * them a goalkeeper, counting only those who can actually take the field.
 *
 * NOT ENFORCED YET. ENFORCE_MINIMUM_SIDE is false, so production keeps
 * today's rule -- three men and at least one keeper -- until the walkover
 * is built, tested and announced. Flipping this one constant is what turns
 * the policy on, and it is deliberately the only thing that does.
 */
/** One switch, defined in the engine so it cannot be half-thrown. */
export const ENFORCE_MINIMUM_SIDE = ENFORCE_SHORT_SIDES
const MIN_SIDE = 7
const MAX_SIDE = 11

/** Says plainly what is wrong with a squad rather than letting the engine reject it. */
export function squadProblem(clubName: string, players: DbPlayer[]): string | null {
  if (ENFORCE_MINIMUM_SIDE) {
    const able = players.filter(isEligible)
    const keepers = able.filter((p) => p.position === 'GK').length
    if (able.length < MIN_SIDE) {
      const hurt = players.length - able.length
      return `${clubName} can field only ${able.length} eligible players`
        + `${hurt > 0 ? ` (${hurt} injured)` : ''}.`
    }
    if (able.length > MAX_SIDE) {
      return `${clubName} has ${able.length} players in its Starting XI, which is too many.`
    }
    if (keepers !== 1) {
      return keepers === 0
        ? `${clubName} has no fit goalkeeper in its Starting XI.`
        : `${clubName} has ${keepers} goalkeepers in its Starting XI; exactly one may start.`
    }
    return null
  }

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
 * WHO COULD NOT FIELD A SIDE, if either (chat 60).
 *
 * Pulled out of playMatch and made pure so that it can be tested without a
 * database -- because the costly mistake here is not failing to notice a
 * thin squad, it is naming the WRONG SIDE, or naming one when the answer
 * is 'both'. A 3-0 awarded the wrong way round is worse than no rule at
 * all, and 'both' decides whether two clubs get nothing or one gets three
 * points. sim/who-could-not-play.ts checks every combination.
 *
 * Returns null when the fixture can be played. Returns null always while
 * ENFORCE_MINIMUM_SIDE is off, because then there is no minimum to fall
 * below and today's behaviour is the whole of the policy.
 */
export function sideThatCannotPlay(
  home: { name: string; players: DbPlayer[] },
  away: { name: string; players: DbPlayer[] },
): { side: ForfeitSide; why: string } | null {
  if (!ENFORCE_MINIMUM_SIDE) return null

  /**
   * THE RAW ELEVEN, NOT THE FILTERED ONE. squadProblem does its own
   * eligibility filtering, and it needs the men who were left out in order
   * to say "(6 injured)" -- the part of the message that tells a manager
   * WHY he is a man short rather than just that he is. Handing it an
   * already-filtered squad made that count zero and quietly reduced
   * "can field only 5 eligible players (6 injured)" to "can field only 5
   * eligible players", which is the same sentence with the explanation
   * removed. sim/who-could-not-play.ts caught it.
   */
  const problems = {
    home: squadProblem(home.name, home.players),
    away: squadProblem(away.name, away.players),
  }
  if (!problems.home && !problems.away) return null

  return {
    side: problems.home && problems.away ? 'both' : problems.home ? 'home' : 'away',
    why: [problems.home, problems.away].filter(Boolean).join(' '),
  }
}

/** The last minute in a match, at least 90 so a quiet match runs full length. */
export function lastMinuteOf(events: unknown[]): number {
  let last = 90
  for (const e of events) {
    const m = Number((e as { minute?: unknown })?.minute)
    if (Number.isFinite(m) && m > last) last = m
  }
  return last
}

/**
 * Play one scheduled match and save it as LIVE.
 *
 * Claims the fixture first, so the same match cannot be played twice at once.
 * Puts it back to 'scheduled' if anything then fails. Points are NOT added
 * here -- finish_matches() does that at full time.
 */
export async function playMatch(matchId: string): Promise<PlayedMatch> {
  let claimed = false

  try {
    const { data: match, error: matchErr } = await supabaseAdmin
      .from('matches')
      .select('id, league_id, round, status, match_date, home_club_id, away_club_id, is_friendly')
      .eq('id', matchId)
      .maybeSingle()

    if (matchErr) throw new MatchError(`Could not read the match: ${matchErr.message}`)
    if (!match) throw new MatchError('That match does not exist.')
    if (match.status !== 'scheduled') {
      /**
       * RACED, NOT WRONG (chat 95). Two runs reaching the same fixture
       * together is ordinary -- the scheduler runs every minute and a run
       * can take most of one -- and the second to arrive finds it already
       * kicking off. Nothing went wrong with it, so it is not a failure to
       * be alerted and retried: it is somebody else's now. A match that is
       * COMPLETED, or anything else, is a different matter and still an
       * error.
       */
      if (match.status === 'in_progress' || match.status === 'live') {
        throw new KickoffHeld('ANOTHER_RUN_HAS_IT', match.id, match.id,
          'That match is already kicking off. It will appear on the match'
          + ' page in a moment.')
      }
      throw new MatchError(`That match is already ${match.status}.`)
    }

    /**
     * MAY IT KICK OFF AT ALL YET? (chat 95, approved by Ola.)
     *
     * BEFORE THE CLAIM, so a fixture that has to wait is left exactly as it
     * was -- still scheduled, nothing half-started -- and the next tick
     * finds it again. Inside playMatch rather than in either route, so the
     * scheduler and the Play button cannot disagree and a third caller
     * added later inherits it.
     *
     * The hold is one fixture's: every other club in the round plays on.
     * lib/kickoffGate.ts says what it waits for and why.
     */
    const held = await whyKickoffWaits(match)
    if (held) throw held

    const { data: claim, error: claimErr } = await supabaseAdmin
      .from('matches')
      .update({ status: 'in_progress' })
      .eq('id', match.id)
      .eq('status', 'scheduled')
      .select('id')

    if (claimErr) throw new MatchError(`Could not start the match: ${claimErr.message}`)
    if (!claim || claim.length === 0) {
      /* the same race, caught at the claim itself: between the read above
         and this update, another run took it. One fixture, one kickoff,
         and nothing here to report as broken. */
      throw new KickoffHeld('ANOTHER_RUN_HAS_IT', match.id, match.id,
        'That match is already kicking off. It will appear on the match'
        + ' page in a moment.')
    }
    claimed = true

    // ---- both clubs and both Starting XIs --------------------------------
    const { data: clubs, error: clubsErr } = await supabaseAdmin
      .from('clubs')
      .select('id, name, selected_formation, selected_tactic, stadium_level, claimed_by')
      .in('id', [match.home_club_id, match.away_club_id])

    if (clubsErr) throw new MatchError(`Could not read the clubs: ${clubsErr.message}`)

    const home = clubs?.find((c) => c.id === match.home_club_id)
    const away = clubs?.find((c) => c.id === match.away_club_id)
    if (!home || !away) throw new MatchError('One of the clubs is missing.')

    /**
     * NOBODY SUSPENDED TAKES THE FIELD, AND THIS IS THE LAST DOOR (chat 94).
     *
     * The scheduler covers suspensions two minutes before kickoff. This is
     * the backstop for when that did not happen -- a skipped tick, a fixture
     * played from another route, a ban imposed by a match that completed in
     * the same tick as this one kicks off. It is idempotent: with nobody
     * suspended it writes nothing, and run twice it lands on the same side.
     *
     * IT RUNS BEFORE THE SQUADS ARE READ, so the eleven below is the
     * corrected one. Reading first and filtering afterwards would leave the
     * sheet that explains a shortage and the side that plays the football
     * disagreeing, which is the mistake takeField() exists to avoid.
     *
     * A LEAGUE FIXTURE ONLY (chat 95, approved by Ola). A league suspension
     * keeps him out of LEAGUE matches; he may play in a friendly, which
     * neither generates nor serves a ban. So this loop asks the fixture
     * first. It is the only door that can: set_lineup is squad-wide and has
     * no fixture to ask about, which is why 095 took its refusal out
     * altogether and left the enforcing here.
     *
     * HE MAY THEREFORE BE IN THE SAVED ELEVEN, and on league day this is
     * what takes him out of it and sends somebody eligible on. The squad
     * screen says "league matches only" so it is not a surprise, and the
     * existing notice says who came in.
     *
     * WHAT IT STILL CANNOT KNOW is handled before it now: a suspension is
     * imposed from a COMPLETED match, so until this club's earlier match
     * has finished and been through discipline, nobody here knows who is
     * banned. lib/kickoffGate.ts holds the fixture until that is true
     * rather than letting this loop guess.
     */
    const leagueMatch = match.league_id !== null && !match.is_friendly
    for (const club of leagueMatch ? [match.home_club_id, match.away_club_id] : []) {
      const { error: coverErr } = await supabaseAdmin
        .rpc('cover_suspensions', { p_club: club })
      /* a fixture must still be playable; a ban that was not enforced must
         still be said out loud */
      if (coverErr) {
        console.error(`could not cover suspensions for ${club}:`, coverErr.message)
      }
    }

    const { data: allPlayers, error: playerErr } = await supabaseAdmin
      .from('players')
      // Supabase reads this string at COMPILE time to work out the row type,
      // so it has to be written out in full -- a variable here turns every
      // column into a type error (chat 40).
      .select(
        'id, club_id, name, position, overall_rating, squad_role, profile, freshness, injured_for, plays, push, instruction, pace, shooting, passing, defending, dribbling, physical, finishing, crossing, tackling, composure, decisions, leadership, work_rate, positioning, agility, stamina, strength, jumping, handling, reflexes, kicking',
      )
      .in('club_id', [home.id, away.id])
      .in('squad_role', ['Starting XI', 'Bench'])

    if (playerErr) throw new MatchError(`Could not read the squads: ${playerErr.message}`)

    const squadOf = (clubId: string, role: string) =>
      (allPlayers ?? []).filter((p) => p.club_id === clubId && p.squad_role === role)

    /**
     * THE MEN WHO ACTUALLY TAKE THE FIELD (chat 60).
     *
     * An injured man left in the eleven used to play: nothing here filtered
     * him, and cover_injuries() can only swap him out if the squad holds a
     * fit replacement. With the minimum enforced he is ineligible, so he is
     * taken off the sheet before the engine ever sees him -- otherwise the
     * count that decides a walkover and the side that plays the football
     * would be two different elevens.
     *
     * Low freshness is untouched by this. A tired man is available and
     * simply worth less on the day, which onTheDay() already handles.
     */
    const takeField = (rows: typeof allPlayers extends null ? never[] : NonNullable<typeof allPlayers>) =>
      ENFORCE_MINIMUM_SIDE ? rows.filter((p) => isEligible(p as DbPlayer)) : rows
    // THE SHEET and THE MEN WHO TAKE THE FIELD are two different lists
    // once the minimum is enforced, and both are needed: the second plays
    // the football, the first explains to a manager why he is short.
    const homeSheet = squadOf(home.id, 'Starting XI')
    const awaySheet = squadOf(away.id, 'Starting XI')
    const homePlayers = takeField(homeSheet)
    const awayPlayers = takeField(awaySheet)
    const homeXi = homePlayers.map((p) => p.id as string)
    const awayXi = awayPlayers.map((p) => p.id as string)
    const homeBench = squadOf(home.id, 'Bench').map((p) => p.id as string)
    const awayBench = squadOf(away.id, 'Bench').map((p) => p.id as string)

    /**
     * BOTH SIDES ARE CHECKED, not the first one that fails (chat 60).
     *
     * It used to stop at the first problem, which was fine when the answer
     * was always "throw and try again later". It is not fine now: if
     * NEITHER club can field a side, Ola's rule is a labelled double
     * forfeit with no points to either, and that cannot be told apart from
     * one club failing unless both are looked at.
     */
    // Enforced: the fixture is resolved as a walkover by the caller, and
    // which side -- or 'both' -- is decided by one pure function that
    // sim/who-could-not-play.ts checks exhaustively.
    const cannot = sideThatCannotPlay(
      { name: home.name, players: homeSheet as DbPlayer[] },
      { name: away.name, players: awaySheet as DbPlayer[] },
    )
    if (cannot) throw new CannotFieldSide(cannot.side, cannot.why)

    // Not enforced: today's behaviour exactly -- it throws on the first
    // problem, the scheduler lists it as failed, and the fixture stays
    // scheduled. sideThatCannotPlay returns null while the switch is off,
    // so this is the only path production takes.
    for (const [club, players] of [
      [home, homePlayers],
      [away, awayPlayers],
    ] as const) {
      const problem = squadProblem(club.name, players as DbPlayer[])
      if (problem) throw new MatchError(problem)
    }

    // ---- how settled each side is (chat 42) --------------------------------
    // Recent form plus a team talk, if the manager gave one before this match.
    // A pure read, so a replay later cannot apply it a second time.
    const morale = await moraleForClubs(match.id as string, [home.id, away.id])

    // ---- play it (the engine runs right here, in the app) ------------------
    // kickoff only (chat 42): minute 1 onwards is played as the clock runs
    const result = simulateMatch(
      toEngineTeam(home, homePlayers as DbPlayer[], morale[home.id]),
      toEngineTeam(away, awayPlayers as DbPlayer[], morale[away.id]),
      { stopAfter: 0 },
    )
    const homeScore = Number(result.homeScore)
    const awayScore = Number(result.awayScore)

    if (!Number.isInteger(homeScore) || !Number.isInteger(awayScore)) {
      throw new MatchError('The match engine returned a result we could not read.')
    }

    const events: unknown[] = Array.isArray(result.events) ? result.events : []

    // The clock starts NOW, not at the scheduled kickoff: the scheduler runs
    // once a minute, so a match can be played up to a minute late, and
    // counting from the scheduled time would skip the first minutes.
    const startedAt = new Date()
    // a placeholder until the engine reaches full time (chat 42)
    const fullTimeAt = new Date(startedAt.getTime() + FULL_TIME_PLACEHOLDER_MS)

    // ---- save it as LIVE ---------------------------------------------------
    // Guarded on 'in_progress' so only the run that claimed it can save it.
    const { error: saveErr } = await supabaseAdmin
      .from('matches')
      .update({
        home_score: homeScore,
        away_score: awayScore,
        status: 'live',
        // the account is the renderer-s and the renderer is off (chat 44)
        commentary: withoutAccounts(events as MatchEvent[]),
        match_stats: result.stats ?? null,
        stats_applied: false,
        started_at: startedAt.toISOString(),
        full_time_at: fullTimeAt.toISOString(),
        // where the engine got to, so the rest can be replayed after a change
        engine_state: result.state,
        // the XI each manager picked: substitutions last for this match only
        lineup_before: {
          home: { xi: homeXi, bench: homeBench },
          away: { xi: awayXi, bench: awayBench },
        },
        /**
         * THE HALF-TIME BREAK IS BOOKED HERE (chat 43, Ola: "why do i have to
         * open it before kickoff?").
         *
         * He did not have to, and worse: this line used to read
         * `pause_requests: {}`, which WIPED a booking made before kickoff.
         * The break he booked in advance was erased the moment his match
         * started, which is why it never once happened.
         *
         * So it is booked here instead, for any side with a manager, and
         * nobody has to be at the screen early to claim something the game
         * already owes them.
         *
         * A club with no manager books nothing, so a match between two
         * computer sides is never held up -- which is what matters on a
         * Sunday, when the rollover waits for the last match of the week.
         * A human match pauses up to thirty seconds at the whistle even if
         * he does not turn up; it resumes by itself, and the pauses across
         * matches run at the same time rather than adding up.
         */
        pause_requests: (() => {
          const booked: Record<string, boolean> = {}
          if (home.claimed_by) booked.home = true
          if (away.claimed_by) booked.away = true
          return Object.keys(booked).length > 0 ? { atHalfTime: booked } : {}
        })(),
        subs_used: {},
        ready: {},
        paused_until: null,
        pause_minute: null,
      })
      .eq('id', match.id)
      .eq('status', 'in_progress')

    if (saveErr) throw new MatchError(`Could not save the match: ${saveErr.message}`)
    claimed = false

    return {
      matchId: match.id,
      round: match.round,
      home: home.name,
      away: away.name,
      homeScore,
      awayScore,
      events: events.length,
      fullTimeAt: fullTimeAt.toISOString(),
    }
  } catch (err) {
    if (claimed) {
      await supabaseAdmin
        .from('matches')
        .update({ status: 'scheduled' })
        .eq('id', matchId)
        .eq('status', 'in_progress')
    }
    throw err
  }
}

/**
 * Finish every live match whose full time has passed: mark it completed and
 * add its points to the league table. One database call, all-or-nothing.
 * Returns how many matches were finished.
 */
export async function finishDueMatches(): Promise<number> {
  const { data, error } = await supabaseAdmin.rpc('finish_matches')
  if (error) throw new Error(`Could not finish matches: ${error.message}`)
  return Number(data ?? 0)
}
