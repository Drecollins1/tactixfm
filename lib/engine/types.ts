/**
 * Tactix FM — match engine (types)
 *
 * Moved into the app in chat 39 from the separate club-empire-engine repo
 * (Render), so matches play instantly next to the database. That repo is now
 * out of date: the offside fix, the tuning and formations exist only here.
 */

import type { Attributes } from "./attributes";

export type Position = "GK"|"CB"|"LB"|"RB"|"LWB"|"RWB"|"CDM"|"CM"|"CAM"|"LM"|"RM"|"LW"|"RW"|"ST"|"CF";
export type Tactic = "attacking"|"balanced"|"defensive"|"counter";

/**
 * A player as the engine sees him.
 *
 * `attributes` arrived in chat 40. It is optional on purpose: a team loaded
 * without it behaves exactly as it did before, as an average player of his
 * rating, so nothing can silently change under a caller that has not been
 * updated.
 */
export interface Player {
  /**
   * HIS ROW IN THE DATABASE (chat 59). Optional, because the engine is
   * happy with nameless football -- sim/ harnesses build sides that have no
   * rows at all -- but when it IS given, a goal can be credited to the man
   * who scored it rather than to whoever currently shares his name.
   *
   * A squad replaced during a match is how that distinction stopped being
   * theoretical: FMT's goalscorer was deleted mid-game, and his goal landed
   * on a replacement player who happened to be another S. Adjei.
   */
  id?: string;
  name: string;
  position: Position;
  rating: number;
  attributes?: Partial<Attributes>;
  profile?: string | null;
  /**
   * How much is left in his legs, 100 down to 0 (chat 40). Optional: a player
   * without it is read as fully fresh, so a caller that has not been updated
   * plays exactly as before.
   */
  freshness?: number;
  /**
   * WHAT HE HAS BEEN TOLD TO DO (prototype, 15 November).
   *
   * Absent or null is the game as it is played today: the engine computes
   * nothing extra and draws no randomness for it. Only forwards carry one
   * -- "behind" for ST/CF/LW/RW, "hold" for ST/CF -- and the caller is
   * responsible for not setting one on a man whose role does not allow it.
   */
  instruction?: 'behind' | 'hold' | 'press' | 'overlap' | 'bringout' | null;
  /**
   * WHERE HE PLAYS, when that is not his own position (chat 41). His line on
   * the pitch comes from here; his skills still come from `position`. A CM put
   * in the LM slot plays on the left with a central midfielder's feet, and
   * gives a little less for it. Absent means he plays his own position.
   */
  plays?: Position;
  /**
   * An instruction: -1 hold back, 0 as normal, 1 push up (chat 41). Moves a
   * little of the side's strength from defence to attack or back -- never
   * adds any. Absent means 0.
   */
  push?: number;
}
export interface Team {
  name: string;
  formation: string;
  tactic: Tactic;
  players: Player[];
  /**
   * The home ground, 1 to 6 (chat 40). Only read for the side playing at home,
   * and only ever makes a home crowd worth more. Absent means level 1, so a
   * caller that has not been updated plays exactly as before.
   */
  stadium?: number;
  /**
   * How settled the side is, 0 to 100, with 50 meaning nothing either way
   * (chat 42). A side that has been talked to runs a little more; one nobody
   * has spoken to for weeks runs a little less -- the same idea as tired legs,
   * which the engine already models.
   *
   * It exists because every other lever a manager has is PERSISTENT: a tactic
   * or a shape set once in week 1 is still working in week 8, so a manager who
   * never logs in is as strong as one who turns up every day. Morale is the
   * first input that has to be earned again each match, which is what makes
   * turning up worth anything.
   *
   * Absent means 50, so a caller that has not been updated plays exactly as
   * before.
   */
  morale?: number;
}
export interface MatchInput { homeTeam: Team; awayTeam: Team; }

export type EventType = "goal"|"own_goal"|"shot_saved"|"shot_missed"|"shot_blocked"|"yellow_card"|"red_card"|"foul"|"offside"|"corner"|"penalty_missed"|"penalty_goal"|"substitution"|"kickoff"|"half_time"|"full_time"|"attack"|"tackle"|"idle";

export interface MatchEvent {
  minute: number; type: EventType; team: "home"|"away"|null; player: string|null; commentary: string;
  /**
   * WHICH KIND OF SENDING-OFF THIS WAS (chat 93). Only on `red_card`.
   *
   *   "straight"        the referee's own red
   *   "second-yellow"   his second booking of the match
   *
   * They carry different suspensions -- three matches against one -- so the
   * engine records which it meant at the moment it meant it, rather than
   * leaving it to be guessed at afterwards.
   *
   * ABSENT on every red recorded before this existed, and that absence is
   * left alone deliberately. In the old engine a red could only appear in
   * the same minute as a fresh booking, so "a red with a yellow beside it"
   * described EVERY red ever recorded. Reading those as second yellows
   * would invent a distinction the engine never drew.
   */
  redKind?: "straight" | "second-yellow";
  /** who set up a goal, if anyone (chat 41) */
  assist?: string | null;
  /**
   * THE SAME TWO MEN, BY ROW RATHER THAN BY NAME (chat 59).
   *
   * Written for the events a statistic is counted from -- `goal`,
   * `penalty_goal` and a goal's assist -- and nothing else, because nothing
   * else is credited to anybody. An own goal has no id on purpose: it has
   * never been counted and must not start being.
   *
   * Both are optional and both may be absent together: every event recorded
   * before this existed has neither, and a side built without database rows
   * never will. The statistics pass falls back to the name when the id is
   * missing, so old matches keep counting exactly as they always did.
   */
  playerId?: string | null;
  assistId?: string | null;
  /**
   * HOW THIS MINUTE CAME ABOUT (chat 44). Written by narrative.ts after the
   * outcome is decided, never before it: the pitch and the commentary both
   * read this, so they can no longer tell two different stories about the
   * same minute. Optional, so an event from before chat 44 still loads.
   */
  sequence?: import('./narrative').Sequence;
  /**
   * FOOTBALL FOR A MINUTE IN WHICH NOTHING HAPPENED (chat 45). Written by
   * narrateIdle() for the 38% of minutes the engine leaves empty, so the
   * ball is not left sitting still while the clock runs. It decides
   * nothing: no goal, shot, card or statistic is ever attributed to one.
   *
   * It lives in engine_state only -- withoutAccounts() keeps it out of the
   * commentary column -- so the ticker, the old renderer and every match
   * played before this never see one.
   */
  filler?: boolean;
}
export interface TeamStats { shots: number; shotsOnTarget: number; possession: number; fouls: number; yellowCards: number; redCards: number; corners: number; }
/**
 * A match the referee could not let continue (chat 60). Null on every
 * ordinary result, which is all of them until the minimum is enforced.
 *
 * `side` is the club that fell below the minimum -- 'both' when cards
 * reduced each of them, which is vanishingly unlikely and still has to have
 * an answer.
 */
export interface Abandonment { minute: number; side: "home"|"away"|"both"; men: { home: number; away: number }; }

export interface MatchResult { homeTeam: string; awayTeam: string; homeScore: number; awayScore: number; winner: "home"|"away"|"draw"; events: MatchEvent[]; stats: { home: TeamStats; away: TeamStats; }; abandoned?: Abandonment | null; }
