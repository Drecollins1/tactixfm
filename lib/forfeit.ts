/**
 * Tactix FM — a fixture nobody could play, and a match that stopped
 *
 * TWO DIFFERENT EVENTS, and Ola asked for them to be kept apart:
 *
 *   PRE-MATCH FORFEIT      a side cannot field seven eligible men at
 *                          kickoff. No football exists. Nothing happens to
 *                          anybody's statistics, legs or purse.
 *
 *   ABANDONMENT IN PLAY    eleven started, sendings-off took a side below
 *                          seven in the 63rd minute. SIXTY-THREE MINUTES OF
 *                          FOOTBALL EXIST. The goals were scored and the
 *                          legs did the running, so the score played, the
 *                          player statistics and the fatigue all stand, and
 *                          only the RESULT is awarded.
 *
 * THE PLAYED SCORE AND THE AWARDED SCORE ARE DIFFERENT NUMBERS. This file
 * is the one definition of how the second is got from the first, mirrored
 * in SQL by awarded_from() in migration 086 -- the pages read this, the
 * league table reads that, and sim/forfeit-award.ts asserts the two agree
 * on every case rather than trusting that they do.
 */

/** Which side could not carry on. The same vocabulary as matches.forfeit. */
export type ForfeitSide = 'home' | 'away' | 'both'

export const FORFEIT_GOALS = 3

export interface Played {
  home: number
  away: number
}

/**
 * The score a forfeited or abandoned fixture is GIVEN.
 *
 * Football's rule: three-nil against the side that could not carry on,
 * unless the score it was abandoned at was already at least as good for the
 * other side. A club two goals up does not profit from its opponent's
 * collapse, and a club five up is not robbed of four goals.
 *
 * OLA'S RULE, chat 60: "preserve the played score if the non-offending
 * side leads by at least three goals; otherwise award 3-0." So the test is
 * the LEAD, and nothing else:
 *
 *   played 5-0, away cannot continue  ->  5-0 stands   (lead 5)
 *   played 5-2, away cannot continue  ->  5-2 stands   (lead 3, exactly)
 *   played 4-1, away cannot continue  ->  4-1 stands   (lead 3, exactly)
 *   played 3-0, away cannot continue  ->  3-0 stands   (lead 3; same thing)
 *   played 2-1, away cannot continue  ->  3-0 awarded  (lead 1)
 *   played 0-2, away cannot continue  ->  3-0 awarded  (lead -2)
 *   both cannot continue              ->  0-0, and NOT a draw
 *
 * THIS IS THE SAME FUNCTION IT WAS, WRITTEN HONESTLY. It used to compare
 * (goal difference, goals scored) against (3, 3) lexicographically, which
 * read as a tie-break rule and invited the question of what happens when
 * the difference is three but fewer than three were scored. The answer is
 * that it cannot happen: a lead of three or more with a non-negative goals
 * against means at least three were scored, so the second clause never
 * decided anything. sim/abandoned.ts compares the two forms across every
 * score from 0-0 to 7-7 and they agree on all 192, which is what makes
 * this a simplification rather than a change.
 *
 * For a pre-match forfeit the played score is 0-0, so this returns a plain
 * 3-0 -- the same function, and no second rule to keep in step.
 */
export function awardedFrom(side: ForfeitSide, played: Played): Played {
  if (side === 'both') return { home: 0, away: 0 }

  const home = Number(played.home) || 0
  const away = Number(played.away) || 0

  // the side that turned up, from its own point of view
  const [mine, theirs] = side === 'home' ? [away, home] : [home, away]
  const stands = mine - theirs >= FORFEIT_GOALS

  if (stands) return { home, away }
  return side === 'home'
    ? { home: 0, away: FORFEIT_GOALS }
    : { home: FORFEIT_GOALS, away: 0 }
}

/** Did the award change the numbers, or does the score played stand? */
export function awardChangedIt(side: ForfeitSide, played: Played): boolean {
  const a = awardedFrom(side, played)
  return a.home !== (Number(played.home) || 0) || a.away !== (Number(played.away) || 0)
}

/**
 * WHAT A CLUB TAKES FROM IT. 'forfeit' is deliberately not 'W', 'D' or 'L':
 * Ola's rule is that a double forfeit stored as 0-0 must not count or
 * display as an ordinary draw, and the only way to be sure of that is for
 * it never to be called one anywhere -- not in the table, not in a form
 * strip, not in a fixture row.
 */
export type Standing = 'W' | 'D' | 'L' | 'forfeit'

export function standingFor(
  side: ForfeitSide | null,
  atHome: boolean,
  awarded: Played,
): Standing {
  if (side === 'both') return 'forfeit'
  const mine = atHome ? awarded.home : awarded.away
  const theirs = atHome ? awarded.away : awarded.home
  if (mine > theirs) return 'W'
  if (mine < theirs) return 'L'
  return 'D'
}

/** 63rd, not 63th. */
export function ordinal(n: number): string {
  const last = n % 10
  const teen = n % 100 >= 11 && n % 100 <= 13
  const suffix = teen ? 'th' : last === 1 ? 'st' : last === 2 ? 'nd' : last === 3 ? 'rd' : 'th'
  return `${n}${suffix}`
}

/**
 * How a result reads to a manager. Said in words rather than left to a
 * 3-0 with no goalscorers under it, because a score with nothing behind it
 * is the thing people write in to ask about.
 */
export function forfeitNote(
  side: ForfeitSide,
  atHome: boolean,
  played: Played,
  abandonedAt: number | null,
): string {
  const mine = atHome ? 'home' : 'away'

  if (side === 'both') {
    return abandonedAt === null
      ? 'Double forfeit: neither club could field a side. No points to either.'
      : `Abandoned after ${abandonedAt} minutes: neither club could carry on.`
        + ' Double forfeit, no points to either.'
  }

  const ours = side === mine
  const who = ours ? 'We' : 'They'

  if (abandonedAt === null) {
    return ours
      ? 'Forfeited: we could not field the minimum side. Awarded against us.'
      : 'Walkover: they could not field the minimum side. Awarded to us.'
  }

  /**
   * THE SCORE IT STOPPED AT IS NAMED WHENEVER THE AWARD CHANGED IT
   * (chat 60, Ola: "distinguish the score actually played from any
   * awarded score").
   *
   * Seeing this on the real page is what showed it was missing: the row
   * read "3-0  W" with "Awarded to us" underneath, and the 2-1 that was
   * actually played appeared nowhere. A manager whose side scored those
   * two goals has every right to see them, and without the played score
   * the sentence does not explain the number above it either.
   *
   * Only when the two differ. "Abandoned at 5-0, and the score stands"
   * would be saying the same number twice.
   */
  const stands = !awardChangedIt(side, played)
  if (stands) {
    return `Abandoned in the ${ordinal(abandonedAt)} minute: ${who.toLowerCase()} went`
      + ' below the minimum side. The score it stopped at stands.'
  }

  const us = atHome ? played.home : played.away
  const them = atHome ? played.away : played.home
  return `Abandoned in the ${ordinal(abandonedAt)} minute at ${us}–${them}:`
    + ` ${who.toLowerCase()} went below the minimum side.`
    + ` Awarded ${ours ? 'against' : 'to'} us.`
}

/**
 * THE SAME THING SAID ABOUT SOMEBODY ELSE'S MATCH (Ola, 10 November:
 * "league-wide results should identify awarded and abandoned matches,
 * including archived results. Reuse the existing club-fixture terminology").
 *
 * forfeitNote() above is written from one club's point of view -- "we", "they",
 * "awarded to us" -- because it sits on that manager's own fixture row. The
 * league results list is every club's matches, so there is no "us": the same
 * sentences, with the clubs named.
 *
 * SAME WORDS, SAME RULE, NO NEW RULE. Walkover, double forfeit, "below the
 * minimum side", "the score it stopped at stands" are forfeitNote's wording
 * unchanged, and which club was awarded what is read from the stored award
 * rather than worked out here.
 */
export function leagueForfeitNote(
  side: ForfeitSide,
  played: Played,
  abandonedAt: number | null,
  homeName: string,
  awayName: string,
): string {
  if (side === 'both') {
    return abandonedAt === null
      ? 'Double forfeit: neither club could field a side. No points to either.'
      : `Abandoned after ${abandonedAt} minutes: neither club could carry on.`
        + ' Double forfeit, no points to either.'
  }

  /* the side named in `forfeit` is the one that could not play */
  const shortOf = side === 'home' ? homeName : awayName
  const given = side === 'home' ? awayName : homeName

  if (abandonedAt === null) {
    return `Walkover: ${shortOf} could not field the minimum side.`
      + ` Awarded to ${given}.`
  }

  if (!awardChangedIt(side, played)) {
    return `Abandoned in the ${ordinal(abandonedAt)} minute: ${shortOf} went below`
      + ' the minimum side. The score it stopped at stands.'
  }

  return `Abandoned in the ${ordinal(abandonedAt)} minute at`
    + ` ${Number(played.home) || 0}–${Number(played.away) || 0}:`
    + ` ${shortOf} went below the minimum side. Awarded to ${given}.`
}
