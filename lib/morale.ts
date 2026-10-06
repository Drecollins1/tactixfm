/**
 * Tactix FM — morale (chat 42)
 *
 * The shared truth behind morale, the way lib/engine/attributes.ts is the
 * shared truth behind player attributes: the game reads it at kickoff and
 * sim/season.ts reads the same functions when it measures, so the two cannot
 * drift apart.
 *
 * ---------------------------------------------------------------------------
 * WHY MORALE EXISTS (Ola, chat 42)
 * ---------------------------------------------------------------------------
 * Managers who never logged in were being promoted while managers who turned
 * up every day finished 8th and 15th. Every other lever in the game is
 * PERSISTENT -- a shape, a tactic, an instruction or a training focus set once
 * in week 1 is still working in week 8 -- so nothing in the engine could tell
 * an attentive manager from a dormant one, and attention was worth nothing.
 *
 * ---------------------------------------------------------------------------
 * TWO PARTS, ON PURPOSE (Ola's decision)
 * ---------------------------------------------------------------------------
 *   RESULTS   lift and drop a side whether or not anyone is watching. A win
 *             lifts it, a heavy defeat drops it, a draw does almost nothing.
 *             That is football, and a dormant club feels it too.
 *
 *   THE TALK  is the part only a manager who is there gets, and it EXPIRES AT
 *             KICKOFF. It has to be earned again before every single match,
 *             which is the whole point.
 *
 * ---------------------------------------------------------------------------
 * NOTHING IS STORED, AND THAT IS DELIBERATE
 * ---------------------------------------------------------------------------
 * There is no clubs.morale column. Base morale is DERIVED from the club's last
 * few results every time it is needed, with older results counting for less.
 * Three things follow:
 *
 *   - "drifting back to 50" needs no code: a club that has not played recently
 *     has only faded results left, and the sum tends to nothing
 *   - the kickoff path stays a pure READ. Read-then-write is the bug that has
 *     bitten this project three times (league points, change announcements,
 *     the pause record), and a match is REPLAYED every time a manager changes
 *     a tactic or makes a substitution -- anything written at kickoff would be
 *     applied again on every replay
 *   - full time does not have to change. finish_matches() is one all-or-
 *     nothing statement paying points and coins, and it is the last function
 *     in this app that should grow a new job
 */

/** How many matches back morale can still hear. */
export const MORALE_WINDOW = 6

export const MORALE = {
  /** neutral, and what a club with no recent football sits on */
  base: 50,

  // what one result is worth, before fading
  bigWin: 10, // by three or more
  win: 7,
  draw: 1,
  loss: -4,
  heavyLoss: -9, // by three or more

  /** what a result is worth per match of age: 0.65, 0.42, 0.27... */
  fade: 0.65,

  // the talk, which only a manager who turns up gets (see rightTalk)
  talkRight: 15,
  talkWrong: 3,

  /** morale is kept inside these, so no run either way can decide a season */
  floor: 32,
  ceiling: 72,
} as const

export interface PastResult {
  goalsFor: number
  goalsAgainst: number
}

/** What one finished match does to a side, before it starts fading. */
export function resultWorth(r: PastResult): number {
  const margin = r.goalsFor - r.goalsAgainst
  if (margin >= 3) return MORALE.bigWin
  if (margin > 0) return MORALE.win
  if (margin === 0) return MORALE.draw
  if (margin <= -3) return MORALE.heavyLoss
  return MORALE.loss
}

/**
 * Base morale from recent form.
 *
 * `recent` is the club's last finished matches, MOST RECENT FIRST. Anything
 * past MORALE_WINDOW is ignored; everything else fades by MORALE.fade for each
 * match of age, so last week matters more than last month and a club that has
 * stopped playing returns to 50 on its own.
 */
export function moraleFromResults(recent: PastResult[]): number {
  let total = 0
  const seen = recent.slice(0, MORALE_WINDOW)
  for (let i = 0; i < seen.length; i++) {
    total += resultWorth(seen[i]) * MORALE.fade ** i
  }
  return clamp(MORALE.base + total)
}

export type TalkChoice = 'calm' | 'rally' | 'demand'

/**
 * Which talk this match wants.
 *
 * `gap` is your Starting XI's average rating minus theirs, so the manager has
 * to read the opponent rather than press a button. The club page already shows
 * who he is playing.
 */
export function rightTalk(gap: number): TalkChoice {
  if (gap <= -3) return 'calm' // an underdog needs settling
  if (gap >= 3) return 'demand' // a favourite needs holding to it
  return 'rally' // nothing between the sides
}

/**
 * Which talk HALF TIME wants (chat 42).
 *
 * The pre-match talk asks who you are playing; this one asks how it is going,
 * which is the question a manager actually has at the whistle. Same three
 * answers, different question -- so the screen must say which it is asking.
 *
 * `lead` is your goals less theirs.
 */
export function rightHalfTimeTalk(lead: number): TalkChoice {
  if (lead < 0) return 'demand' // behind: you need more
  if (lead > 0) return 'calm' // ahead: keep your heads and see it out
  return 'rally' // level: there for the taking
}

/**
 * What a talk adds for ONE match. A misread still adds a little, so turning up
 * is never punished -- it just earns far less than reading it right.
 */
export function talkWorth(choice: TalkChoice | null | undefined, gap: number): number {
  if (!choice) return 0
  return choice === rightTalk(gap) ? MORALE.talkRight : MORALE.talkWrong
}

/** Morale as the engine should see it for one match. */
export function moraleForMatch(recent: PastResult[], talkBonus = 0): number {
  return clamp(moraleFromResults(recent) + talkBonus)
}

function clamp(morale: number): number {
  return Math.max(MORALE.floor, Math.min(MORALE.ceiling, Math.round(morale)))
}
