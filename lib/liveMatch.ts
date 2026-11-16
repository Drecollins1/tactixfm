/**
 * Tactix FM — a live match's moments, pauses and changes
 *
 * The server is the only place that knows a live match's future. This decides
 * what has happened by now, and handles a manager's changes during the match
 * (chat 39):
 *
 *   - A manager asks for a pause. It starts at the next STOPPAGE (a foul,
 *     card, corner, offside, goal or half time) that has not been shown yet.
 *   - The pause freezes the clock for BOTH clubs for 30 seconds, or until
 *     every manager involved says Done.
 *   - During a pause a manager may change tactic and make substitutions
 *     (5 a match, from the 7 on the bench only).
 *   - When play resumes, the REST of the match is played again from that
 *     minute with the new tactics and players, keeping the score, cards and
 *     stats so far. The unseen future is replaced.
 *
 * Paused time is added to `full_time_at`, so a paused match simply ends later.
 *
 * ---------------------------------------------------------------------------
 * PLAYED AS THE CLOCK RUNS (chat 42). Everything above describes matches
 * kicked off before this change. From chat 42 a match is NOT played at
 * kickoff: the engine plays each minute only when the clock reaches it
 * (advanceLive), whenever anyone looks at the match or the scheduler ticks
 * (every minute), so nothing is decided before it happens:
 *
 *   - there is no future to leak, and no re-roll: a pause or a change of
 *     tactic, shape or orders simply applies from the next minute played
 *     (Ola's choice, chat 42: "A" -- the next minute, not the next stoppage)
 *   - a pause starts at the end of the first minute, from the moment it is
 *     asked for, that has a stoppage in it (the whistle only, for the free
 *     half-time talk)
 *   - full_time_at is a placeholder a week ahead until the engine actually
 *     blows for full time. finish_matches() completes any live match whose
 *     full_time_at has passed, and treats a missing one as passed, so it must
 *     never be missing or early
 *   - save_advance() in the database writes a step only if nobody else has
 *     written one (or an announcement) since it was read, so two viewers and
 *     the scheduler can never both write the same minutes
 *
 * MEASURED before it shipped (chat 42): 20,000 matches played in random
 * steps of 1-15 minutes, with random pauses, against 20,000 played whole --
 * same goals, draws, home wins and length.
 *
 * isLiveEngine() tells the two kinds apart, so a match already under way
 * when this is switched on finishes the old way.
 */

import { withoutAccounts } from './engine/narrative'
import { keptAfterMove } from './instructions'

/**
 * BACKGROUND FOOTBALL, ONE FIXTURE AT A TIME (chat 45).
 *
 * narrateIdle writes football for the minutes the engine leaves empty.
 * Ola: "Do not activate the new behaviour across all matches yet." So it
 * is off everywhere except the match ids named in
 * BACKGROUND_FOOTBALL_MATCHES, comma separated, on Vercel.
 *
 * Unset means off, which is what makes this safe to deploy: with no
 * variable the engine behaves exactly as it does today, for every match
 * in the league.
 */
export function backgroundFootballFor(matchId: string): boolean {
  const list = process.env.BACKGROUND_FOOTBALL_MATCHES ?? ''
  if (!list.trim()) return false
  const ids = list.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)
  /**
   * EVERY MATCH (chat 45). Two fixtures proved it -- Lagos United v
   * Gaborone Sunshine and Da Newbreed FC v Jos United, the second
   * measured on Ola's own phone at 2.4% still frames against 55.9%
   * before any of this -- so the same switch now takes 'all'.
   *
   * It is still a switch. Set it back to a single id, or clear it
   * entirely, and the engine writes no background football at all; the
   * change reaches production on the next deploy, about a minute. That
   * is the way back if a round goes wrong.
   */
  if (ids.includes('all')) return true
  return ids.includes(matchId.toLowerCase())
}
import { supabaseAdmin } from './supabaseAdmin'
import { simulateMatch, type MatchState } from './engine/match-engine'
import { attributesFrom } from './engine/attributes'
import type { MatchEvent, Team, Tactic, Position } from './engine/types'
import { shapeFor } from './lineup'
import { moraleForClubs } from './clubMorale'
import { SECONDS_PER_MINUTE } from './playMatch'

export const PAUSE_SECONDS = 30
export const MAX_SUBS = 5
export const MAX_PAUSES = 3

const TACTICS: Tactic[] = ['attacking', 'balanced', 'defensive', 'counter']

/** Moments where the ball is out of play, so changes can be made. */
const STOPPAGES = [
  'foul', 'yellow_card', 'red_card', 'corner', 'offside',
  'goal', 'own_goal', 'penalty_goal', 'penalty_missed', 'half_time',
]

export interface MatchRow {
  pause_started_at?: string | null
  id: string
  status: string
  match_date: string | null
  started_at: string | null
  full_time_at: string | null
  home_club_id: string
  away_club_id: string
  home_score: number | null
  away_score: number | null
  commentary: unknown
  engine_state: unknown
  paused_until: string | null
  pause_minute: number | null
  pause_requests: Record<string, unknown> | null
  subs_used: Record<string, number> | null
  ready: Record<string, boolean> | null
  lineup_before: unknown
  /**
   * A shape or a tactic chosen DURING this match belongs to THIS MATCH ONLY
   * (chat 41, Ola's decision). Null means the club's standing choice. These
   * used to be written straight onto the club, so a 70th-minute switch became
   * the club's permanent formation -- and because a mismatched shape is
   * deliberately allowed mid-match, the squad page was then left refusing
   * every swap, keeper for keeper included.
   */
  home_formation?: string | null
  away_formation?: string | null
  home_tactic?: string | null
  away_tactic?: string | null
  /**
   * Where a manager has moved his men and what he has told them, DURING this
   * match and for this match only (chat 41): { playerId: { plays, push } }.
   * Laid over each player's standing settings from the squad page.
   */
  home_orders?: Orders | null
  away_orders?: Orders | null
  /** changes confirmed and not yet made, emptied at a stoppage (chat 92) */
  home_queue?: SubQueue | null
  away_queue?: SubQueue | null
}

/**
 * A manager's in-match orders for his players (chat 41, 95).
 *
 * `instruction` joined it in chat 95 and is OPTIONAL in the same way the
 * other two are: a bag written before it existed has no such key, reads as
 * undefined, and falls through to the player's own setting -- which is what
 * keeps a match already under way playing exactly as it was.
 */
export type Orders = Record<
  string,
  { plays?: string | null; push?: number; instruction?: string | null }
>

/**
 * CHANGES CONFIRMED AND NOT YET MADE (chat 92).
 *
 * It lives on the match row rather than in the page, which is what lets it
 * survive a refresh, a second device and a reconnection -- and what lets the
 * SERVER make the changes at a stoppage nobody is watching for.
 */
export type SubQueue = {
  subs?: { off: string; on: string; slot?: string | null }[]
  /** a shape that depends on those men arriving: whole or not at all */
  formation?: string | null
}

export const isStoppage = (e: MatchEvent) => STOPPAGES.includes(e.type)

/**
 * How many match minutes have been shown.
 *
 * The clock runs from started_at: when the engine actually played the match,
 * pushed later by however long the match has spent paused. It is NOT worked
 * back from full time -- replaying the rest of a match after a change makes
 * the match longer, which used to make the clock jump forward.
 */
export function minuteNow(m: MatchRow, at = Date.now()): number {
  /**
   * The clock stands still from the moment a pause begins until the moment the
   * match is actually resumed -- NOT until the 30 seconds are up.
   *
   * Those are different instants. resumeAfterPause is what pushes started_at
   * forward by the time the match stood still, and it only runs when someone
   * loads the page. In the gap between the pause expiring and that resume
   * landing, the old test (paused_until > now) had already let go, so the clock
   * was worked out from an unshifted started_at -- which still counted the
   * paused half-minute as match time. Ola saw it at half time in chat 41: the
   * clock read 51', then dropped back to 45' when the resume arrived.
   *
   * pause_minute, pause_started_at and paused_until are all cleared together by
   * the resume, so holding while pause_started_at is set closes the gap.
   */
  if (m.pause_minute !== null && m.pause_started_at) return m.pause_minute

  const start = m.started_at
    ? new Date(m.started_at).getTime()
    : m.match_date
      ? new Date(m.match_date).getTime()
      : NaN
  if (!Number.isFinite(start)) return 0

  return Math.max(0, Math.floor((at - start) / (SECONDS_PER_MINUTE * 1000)))
}

/** Everything that has happened by now. */
export function shownEvents(m: MatchRow, at = Date.now()): MatchEvent[] {
  const events = (Array.isArray(m.commentary) ? m.commentary : []) as MatchEvent[]
  const minute = minuteNow(m, at)
  return events.filter((e) => Number(e.minute) <= minute)
}

/**
 * The first stoppage at or after a given minute. Used when a manager asks for
 * a pause: the minute is fixed THEN, so the pause cannot keep being missed
 * between one check and the next.
 */
export function stoppageFrom(m: MatchRow, fromMinute: number): MatchEvent | null {
  const events = (Array.isArray(m.commentary) ? m.commentary : []) as MatchEvent[]
  return events.find((e) => Number(e.minute) >= fromMinute && isStoppage(e)) ?? null
}

async function teamFor(
  clubId: string,
  formationOverride?: string | null,
  tacticOverride?: string | null,
  orders?: Orders | null,
  morale?: number,
): Promise<Team> {
  const { data: club, error: clubErr } = await supabaseAdmin
    .from('clubs')
    .select('name, selected_formation, selected_tactic, stadium_level')
    .eq('id', clubId)
    .maybeSingle()

  if (clubErr || !club) throw new Error('Could not read one of the clubs.')

  const { data: players, error: playerErr } = await supabaseAdmin
    .from('players')
    // written out in full on purpose: Supabase types this string at compile
    // time and a variable in it breaks every column (chat 40)
    .select(
      'id, name, position, overall_rating, profile, freshness, plays, push, instruction, pace, shooting, passing, defending, dribbling, physical, finishing, crossing, tackling, composure, decisions, leadership, work_rate, positioning, agility, stamina, strength, jumping, handling, reflexes, kicking',
    )
    .eq('club_id', clubId)
    .eq('squad_role', 'Starting XI')

  if (playerErr) throw new Error(`Could not read a squad: ${playerErr.message}`)

  // what this match is being played with: the in-match choice if there is
  // one, otherwise the club's standing choice
  const chosen = tacticOverride ?? club.selected_tactic
  const tactic = TACTICS.includes(chosen as Tactic)
    ? (chosen as Tactic)
    : 'balanced'

  return {
    name: club.name,
    // THE SHAPE FOLLOWS THE PLAYERS (chat 42): the chosen formation when the
    // eleven matches it, otherwise the shape actually on the pitch.
    formation: shapeFor(
      (players ?? []) as unknown as { position: string; plays?: string | null }[],
      formationOverride ?? club.selected_formation,
    ),
    // a match that resumes after a pause must be played in the same ground
    stadium: club.stadium_level ?? 1,
    // ...and with the same morale it kicked off on (chat 42). It is read
    // fresh rather than stored, and reading it cannot change it, so a replay
    // after a tactic change gets the same answer.
    morale,
    tactic,
    players: (players ?? []).map((p) => {
      // an order given during this match wins over his standing setting
      const o = orders?.[String(p.id)]
      const plays = o && 'plays' in o ? o.plays : p.plays
      const push = o && typeof o.push === 'number' ? o.push : p.push
      // what he has been told this match, or what he is told every week
      const told = o && 'instruction' in o ? o.instruction : p.instruction
      // and he only keeps it where he is actually playing (chat 95)
      const instruction = keptAfterMove(told, (plays ?? p.position) as string)
      return {
      // his row, so a goal is credited to him and not to a namesake (chat 59)
      id: String(p.id),
      name: p.name,
      position: p.position as Position,
      rating: p.overall_rating,
      profile: p.profile ?? null,
      // how much is left in his legs (chat 40)
      freshness: typeof p.freshness === 'number' ? p.freshness : 100,
      // where the manager has put him, and whether he is told to push up or
      // hold back (chat 41) -- read again here so a resumed match keeps them,
      // with anything changed during this match laid on top
      plays: (plays ?? undefined) as Position | undefined,
      push: typeof push === 'number' ? push : 0,
      instruction,
      // the same reading of a player as at kickoff, so a match that resumes
      // after a pause plays out exactly as it would have done (chat 40)
      attributes: attributesFrom(p as unknown as Record<string, unknown>),
      }
    }),
  }
}

/**
 * Play the rest of the match from the pause minute with whatever each club
 * now looks like, and save it. Everything already shown is kept exactly.
 */
export async function resumeAfterPause(
  m: MatchRow,
  announce: MatchEvent[],
  pausedMsIn = 0,
): Promise<void> {
  // How long the match stood still. Worked out from pause_started_at, which
  // the database records when the pause begins -- passing it in from outside
  // was arriving as zero, so the paused minutes were being skipped.
  const startedPause = m.pause_started_at ? new Date(m.pause_started_at).getTime() : 0
  const endedPause = m.paused_until ? new Date(m.paused_until).getTime() : 0
  const measured =
    startedPause > 0 ? Math.max(0, Math.min(Date.now(), endedPause || Date.now()) - startedPause) : 0
  const pausedMs = Math.max(pausedMsIn, measured)
  const state = m.engine_state as MatchState | null
  const events = (Array.isArray(m.commentary) ? m.commentary : []) as MatchEvent[]

  /**
   * NEVER REPLAY A MINUTE THAT HAS ALREADY BEEN SHOWN (chat 40).
   *
   * The pause minute is fixed when a manager ASKS for a pause -- the next
   * stoppage -- but the pause only bites when the clock reaches it, and the
   * page polls every 2 seconds while a match minute lasts 4. So by the time
   * play actually froze, minutes past the pause minute had already been read
   * out. Replaying from the pause minute rewrote them.
   *
   * On Ola's phone that meant watching the opposition score, seeing 0-1, and
   * then having the goal taken away when play restarted. A manager's match has
   * to be the one he watched.
   *
   * So the rest of the match is replayed from whichever is later: the pause
   * minute, or the minute the clock had actually reached when the pause began.
   */
  const startedMs = m.started_at ? new Date(m.started_at).getTime() : NaN
  const pauseBeganMs = m.pause_started_at ? new Date(m.pause_started_at).getTime() : NaN
  const minuteWhenPaused =
    Number.isFinite(startedMs) && Number.isFinite(pauseBeganMs)
      ? Math.max(0, Math.floor((pauseBeganMs - startedMs) / (SECONDS_PER_MINUTE * 1000)))
      : 0

  const keepTo = Math.max(m.pause_minute ?? 0, minuteWhenPaused)
  const from = keepTo + 1

  // everything already shown stays exactly as it was
  const kept = events.filter((e) => Number(e.minute) <= keepTo)

  const resumeState: MatchState = {
    fromMinute: from,
    events: kept,
    homeScore: kept.filter((e) => e.team === 'home' && isGoal(e)).length,
    awayScore: kept.filter((e) => e.team === 'away' && isGoal(e)).length,
    stats: state?.stats ?? emptyStats(),
    htInjury: state?.htInjury ?? stoppageFromEvents(kept),
    halfTimeDone: kept.some((e) => e.type === 'half_time'),
  }

  const morale = await moraleForClubs(m.id, [m.home_club_id, m.away_club_id])
  const [home, away] = await Promise.all([
    teamFor(m.home_club_id, m.home_formation, m.home_tactic, m.home_orders, morale[m.home_club_id]),
    teamFor(m.away_club_id, m.away_formation, m.away_tactic, m.away_orders, morale[m.away_club_id]),
  ])

  const result = simulateMatch(home, away, {
    resumeFrom: resumeState, announce,
    backgroundFootball: backgroundFootballFor(String(m.id)),
  })

  // The clock is pushed later by however long the match was paused, and full
  // time follows from the new start, so the minute on screen never jumps.
  const startedAt = new Date(
    (m.started_at ? new Date(m.started_at).getTime() : Date.now()) + pausedMs,
  )
  const last = result.events.reduce((n, e) => Math.max(n, Number(e.minute) || 0), 90)
  const fullTimeAt = new Date(
    startedAt.getTime() + (last + 1) * SECONDS_PER_MINUTE * 1000,
  )

  const { error } = await supabaseAdmin
    .from('matches')
    .update({
      home_score: result.homeScore,
      away_score: result.awayScore,
      commentary: withoutAccounts(result.events),
      match_stats: result.stats,
      engine_state: result.state,
      started_at: startedAt.toISOString(),
      full_time_at: fullTimeAt.toISOString(),
      paused_until: null,
      pause_started_at: null,
      pause_minute: null,
      ready: {},
    })
    .eq('id', m.id)
    .eq('status', 'live')

  if (error) throw new Error(`Could not resume the match: ${error.message}`)
}

const isGoal = (e: MatchEvent) =>
  e.type === 'goal' || e.type === 'own_goal' || e.type === 'penalty_goal'

/**
 * How long the first half's stoppage was, worked out from what has already
 * happened (chat 40).
 *
 * This used to fall back to zero when a match had no engine_state, and zero is
 * a guess rather than a fact. If a match is paused DURING first-half stoppage
 * -- minutes 46 to 49 -- the resumed half then picks its own half-time minute
 * and can put the whistle BEFORE moments the manager has already been shown.
 *
 * Measured over 6,000 resumed matches: 13 came out with the half-time whistle
 * out of order when the stoppage was not carried across, and 0 when it was.
 * Every single one was the same shape -- half time at 46 after events at 47
 * and 48.
 *
 * The half-time event says exactly what the stoppage was. Failing that, any
 * moment past 45 that has been shown is itself proof the half ran that long.
 */
function stoppageFromEvents(events: MatchEvent[]): number {
  const whistle = events.find((e) => e.type === 'half_time')
  if (whistle) return Math.max(0, Number(whistle.minute) - 45)

  const latest = events.reduce((n, e) => Math.max(n, Number(e.minute) || 0), 0)
  return latest > 45 ? latest - 45 : 0
}

const emptyStats = () => ({
  home: { shots: 0, shotsOnTarget: 0, possession: 50, fouls: 0, yellowCards: 0, redCards: 0, corners: 0 },
  away: { shots: 0, shotsOnTarget: 0, possession: 50, fouls: 0, yellowCards: 0, redCards: 0, corners: 0 },
})

// ===========================================================================
// PLAYED AS THE CLOCK RUNS (chat 42)
// ===========================================================================

/** Everything the live code reads from a match row. */
export const LIVE_FIELDS =
  'id, round, match_date, status, home_club_id, away_club_id, home_score, away_score, ' +
  'commentary, match_stats, full_time_at, started_at, league_id, engine_state, ' +
  'paused_until, pause_started_at, pause_minute, pause_requests, subs_used, ready, lineup_before, ' +
  'home_formation, away_formation, home_tactic, away_tactic, home_orders, away_orders, ' +
  'home_queue, away_queue'

export async function readLive(id: string) {
  const { data, error } = await supabaseAdmin.from('matches').select(LIVE_FIELDS).eq('id', id).maybeSingle()
  if (error) throw new Error(`Could not load the match: ${error.message}`)
  return data as unknown as (MatchRow & Record<string, unknown>) | null
}

/** True for a match played minute by minute; false for one played at kickoff. */
export function isLiveEngine(m: MatchRow): boolean {
  const s = m.engine_state as MatchState | null
  return Boolean(s && typeof s.fromMinute === 'number' && s.fromMinute < 999)
}

/** What a pause is waiting for: any stoppage, only the half-time whistle, or nothing. */
export type PauseWanted = 'any' | 'half_time' | null

export function pauseWanted(m: MatchRow): PauseWanted {
  const req = (m.pause_requests ?? {}) as Record<string, unknown>
  const waiting = Object.keys((req.waiting ?? {}) as Record<string, boolean>)
  /**
   * The whistle break, booked at kickoff and kept apart from `waiting` so the
   * panel does not sit in "waiting" for the whole first half (049).
   *
   * It has to be known before the stretch containing the whistle is played:
   * playOn only stops at half time when it already knows a break is wanted,
   * and the scheduler plays fifteen match minutes at a time. Booked at the
   * 44th minute, as it was, there was usually nothing left to stop for.
   */
  const atHalfTime = Object.keys((req.atHalfTime ?? {}) as Record<string, boolean>)
  if (waiting.length === 0) return atHalfTime.length > 0 ? 'half_time' : null
  const free = (req.freeSides ?? {}) as Record<string, boolean>
  return waiting.some((side) => !free[side]) ? 'any' : 'half_time'
}

/**
 * Play on from `state` up to and including minute `target`.
 *
 * With no pause wanted it is one call. With one wanted it goes a minute at a
 * time and stops at the end of the first minute with a stoppage in it --
 * measured in chat 41/42: a match played a minute at a time is the same
 * football as one played whole. The crowd lines ("foul" with no team) are not
 * stoppages.
 *
 * Pure: no database. Exported so it can be measured.
 */
export function playOn(
  home: Team,
  away: Team,
  state: MatchState,
  target: number,
  wanted: PauseWanted,
  background = false,
): { result: ReturnType<typeof simulateMatch>; pauseAt: number | null } {
  const bg = { backgroundFootball: background }
  if (!wanted) {
    return {
      result: simulateMatch(home, away, { resumeFrom: state, stopAfter: target, ...bg }),
      pauseAt: null,
    }
  }
  let st = state
  let result = simulateMatch(home, away, { resumeFrom: st, stopAfter: st.fromMinute, ...bg })
  for (let k = st.fromMinute; ; ) {
    const fresh = result.events.slice(st.events.length)
    const stop = fresh.find(
      (e) => e.type === 'half_time' || (wanted === 'any' && e.team !== null && isStoppage(e)),
    )
    // a stoppage in the minute that ends the match is no pause: it is over
    if (stop && result.state.fromMinute < 999) return { result, pauseAt: result.state.fromMinute - 1 }
    st = result.state
    if (st.fromMinute >= 999) break
    k = Math.max(k + 1, st.fromMinute)
    if (k > target) break
    result = simulateMatch(home, away, { resumeFrom: st, stopAfter: k, ...bg })
  }
  return { result, pauseAt: null }
}

/**
 * Bring a live match up to the minute on the clock, and save it. Returns true
 * if it wrote anything. Cheap when there is nothing to do: the clubs are only
 * read once a new minute is due.
 */
export async function advanceLive(m: MatchRow): Promise<boolean> {
  if (m.status !== 'live' || m.paused_until || !isLiveEngine(m)) return false
  const state = m.engine_state as MatchState
  const target = minuteNow(m)
  if (state.fromMinute > target) return false

  const morale = await moraleForClubs(m.id, [m.home_club_id, m.away_club_id])
  const [home, away] = await Promise.all([
    teamFor(m.home_club_id, m.home_formation, m.home_tactic, m.home_orders, morale[m.home_club_id]),
    teamFor(m.away_club_id, m.away_formation, m.away_tactic, m.away_orders, morale[m.away_club_id]),
  ])

  const { result, pauseAt } = playOn(
    home, away, state, target, pauseWanted(m), backgroundFootballFor(String(m.id)),
  )

  const whistle = result.events.find((e) => e.type === 'full_time')
  const startMs = m.started_at ? new Date(m.started_at).getTime() : Date.now()
  const fullTimeAt = whistle
    ? new Date(startMs + (Number(whistle.minute) + 1) * SECONDS_PER_MINUTE * 1000).toISOString()
    : null

  /**
   * THE REFEREE STOPPED IT (chat 60).
   *
   * The engine decides this -- a side below MIN_ON_PITCH at the top or the
   * bottom of a minute -- and carries it in its own state, so it survives
   * every replay and every poll. Here it is simply passed on.
   *
   * It goes through save_advance rather than beside it DELIBERATELY. That
   * function's guard is the state identity: of the two browsers and the
   * scheduler all playing minute 63 at the same instant, exactly one holds
   * a state matching the row, so exactly one writes. Recording the
   * abandonment in the same statement makes it impossible to record twice,
   * or to record it for a caller whose minutes were thrown away. The
   * minute a match stopped in is then a fact that no retry can move.
   *
   * save_advance does NOT complete the match. It sets full_time_at to now,
   * which puts the fixture in front of the ordinary ending machinery --
   * restore_lineups, apply_match_fatigue, finish_matches -- on the next
   * tick, exactly as a match that ran to ninety. One completion path, so
   * the played minutes' statistics and fatigue are applied once however
   * many times anything retries.
   *
   * Nothing is enforced while ENFORCE_SHORT_SIDES is off: result.abandoned
   * is null on every match, and this reads as the null it reads today.
   */
  const abandoned = result.abandoned ?? null

  const { data, error } = await supabaseAdmin.rpc('save_advance', {
    p_match: m.id,
    p_from: state.fromMinute,
    p_count: state.events.length,
    p_home: result.homeScore,
    p_away: result.awayScore,
    p_commentary: withoutAccounts(result.events),
    p_stats: result.stats,
    p_state: result.state,
    p_full_time_at: fullTimeAt,
    p_pause_minute: pauseAt,
    p_pause_seconds: PAUSE_SECONDS,
    p_abandoned: abandoned,
  })
  if (error) throw new Error(`Could not play on: ${error.message}`)
  const wrote = Boolean(data)

  /**
   * THE WHISTLE EMPTIES THE QUEUE (chat 92).
   *
   * Only the caller who actually wrote the minutes does this. save_advance
   * refuses a second writer -- that is its whole job -- so two watching
   * browsers and the scheduler racing each other produce one flush between
   * them, and flush_sub_queue locks the row and clears it besides.
   *
   * AFTER the minutes, never during: the men who came on affect the minutes
   * still to be played, exactly as a substitution at a real break does.
   * teamFor re-reads the eleven on the next advance, so nothing has to be
   * replayed and no minute already shown changes under anyone.
   *
   * The LAST stoppage in the minutes just played is the one used. A poll
   * that covers several minutes may contain more than one, and the latest
   * is the one a manager would have seen go by.
   */
  // ...and a match that has just been abandoned makes no substitutions. The
  // changes a manager had queued are for minutes that will not be played.
  if (wrote && !abandoned && hasQueue(m)) {
    const fresh = result.events.slice(state.events.length)
    const stop = [...fresh].reverse().find((e) => STOPPAGES.includes(String(e.type)))
    if (stop) {
      const { error: flushErr } = await supabaseAdmin.rpc('flush_sub_queue', {
        p_match: m.id,
        p_minute: Number(stop.minute),
      })
      /**
       * A flush that fails must not take the minutes with it. They are
       * already saved and correct; the changes simply wait for the next
       * stoppage, which is the same thing that happens when a stoppage
       * does not come for a while.
       */
      if (flushErr) console.error(`Could not make the queued changes: ${flushErr.message}`)
    }
  }

  return wrote
}

/** Has either side confirmed changes that have not been made yet? */
export function hasQueue(m: MatchRow): boolean {
  const one = (q: SubQueue | null | undefined) => (q?.subs?.length ?? 0) > 0
  return one(m.home_queue) || one(m.away_queue)
}

/**
 * End a pause on a match played minute by minute. Nothing is replayed: the
 * clock is simply set so that it reads the pause minute now, and the engine
 * carries on from the next minute when the clock gets there.
 */
export async function resumeLive(m: MatchRow): Promise<void> {
  const startedAt = new Date(Date.now() - (m.pause_minute ?? 0) * SECONDS_PER_MINUTE * 1000)
  let q = supabaseAdmin
    .from('matches')
    .update({
      started_at: startedAt.toISOString(),
      paused_until: null,
      pause_started_at: null,
      pause_minute: null,
      ready: {},
    })
    .eq('id', m.id)
    .eq('status', 'live')
  // only the run that saw this pause may end it
  if (m.paused_until) q = q.eq('paused_until', m.paused_until)
  const { error } = await q
  if (error) throw new Error(`Could not resume the match: ${error.message}`)
}

/**
 * Keep a live match moving: end a pause that is over, start one that is due,
 * or play the minutes the clock has reached. Returns true if anything was
 * written (read the match again). Used by the match page's every poll and by
 * the scheduler every minute, so a match nobody is watching still gets to
 * full time.
 */
export async function keepMoving(m: MatchRow): Promise<boolean> {
  if (m.status !== 'live') return false
  const now = Date.now()
  const pausedUntil = m.paused_until ? new Date(m.paused_until).getTime() : 0

  // 1. a pause that has finished (or that everyone involved is done with)
  if (pausedUntil > 0) {
    const ready = (m.ready ?? {}) as Record<string, boolean>
    const asked = ((m.pause_requests as Record<string, unknown>)?.sides ?? {}) as Record<string, boolean>
    const everyoneDone =
      Object.keys(asked).length > 0 && Object.keys(asked).every((side) => ready[side])
    if (now >= pausedUntil || everyoneDone) {
      if (isLiveEngine(m)) {
        await resumeLive(m)
      } else {
        const announce = ((m.pause_requests as Record<string, unknown>)?.announce ?? []) as MatchEvent[]
        await resumeAfterPause(m, announce, 0)
      }
      return true
    }
    return false
  }

  // 2. minute by minute (chat 42): play up to the clock; pauses start inside
  if (isLiveEngine(m)) return advanceLive(m)

  // 3. a match kicked off before chat 42: the old way, unchanged
  const requests = (m.pause_requests ?? {}) as Record<string, unknown>
  const waiting = (requests.waiting ?? {}) as Record<string, boolean>
  if (Object.keys(waiting).length > 0) {
    const minute = minuteNow(m, now)
    const at = Number(requests.stopAt)
    const target = Number.isFinite(at) ? at : Number(stoppageFrom(m, minute)?.minute ?? NaN)
    if (Number.isFinite(target) && target <= minute) {
      await supabaseAdmin.rpc('pause_now', { p_match: m.id, p_minute: target, p_seconds: PAUSE_SECONDS })
      return true
    }
  }
  return false
}

/**
 * The ball's next move on the pitch drawing. The future does not exist any
 * more, so this is a guess: the side with more of the ball, more often --
 * fixed per minute so it does not flicker between polls. Decoration only;
 * it says nothing about what will happen.
 */
export function nextHint(
  m: MatchRow,
  minute: number,
  now = Date.now(),
): { team: 'home' | 'away'; at: number } | null {
  const s = m.engine_state as MatchState | null
  const poss = Number(s?.stats?.home?.possession ?? 50)
  let h = 2166136261
  for (const ch of `${m.id}:${minute + 1}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  const r = ((h >>> 0) % 1000) / 10
  const startMs = m.started_at ? new Date(m.started_at).getTime() : NaN
  if (!Number.isFinite(startMs)) return null
  const ms = SECONDS_PER_MINUTE * 1000
  let at = startMs + (minute + 1) * ms
  if (at <= now) at = now + ms
  return { team: r < poss ? 'home' : 'away', at }
}
