/**
 * Tactix FM — how a club has been going lately
 *
 * Ola, chat 85: "Show the last five completed league results as W/D/L
 * indicators, newest on the right. Handle clubs with fewer than five results
 * appropriately and do not include unplayed fixtures."
 *
 * The league table itself comes from `league_clubs`, which is already
 * aggregated: played, won, drawn, lost, goals for and against, points. It
 * says nothing about ORDER, so form cannot be read off it -- a club on 39
 * points might have won its last four or lost them. Form needs the matches.
 *
 * NO FRIENDLIES, BY DATA RATHER THAN BY FILTER (054). A friendly is written
 * with `league_id` null and `is_friendly` true, so a query scoped to a league
 * cannot return one. Nothing here has to remember to exclude them; the caller
 * asking for one league's matches has already done it.
 *
 * NO UNPLAYED FIXTURES either: only `completed` rows carry a score, and a
 * scheduled or live row is not a result. The caller filters on status; this
 * file trusts what it is given and counts every row as played.
 *
 * NO DATABASE, NO FETCHING, so sim/league-form.ts can check the awkward
 * cases -- a club with two results, a club with none, a season not started --
 * without a browser.
 */

/** How many results the strip shows at most. */
export const FORM_LENGTH = 5

/**
 * 'F' IS NOT A DRAW (chat 60). Ola's rule for a fixture neither club could
 * field a side for is that it must not count or display as an ordinary
 * draw -- and a 0-0 in a form strip is exactly that display. So a double
 * forfeit has a letter of its own, and `Result` has four values rather than
 * three so that nothing can render one without having thought about it.
 */
export type Result = 'W' | 'D' | 'L' | 'F'

/** A completed league match, as the table page reads it. */
export interface PlayedMatch {
  homeClubId: string
  awayClubId: string
  homeScore: number | null
  awayScore: number | null
  /** ISO timestamp; the order of play is what makes form mean anything */
  at: string
  /**
   * WHICH SIDE COULD NOT PLAY, if either (chat 60). Absent on every
   * ordinary match and on every match played before the policy, so a
   * caller that does not select these columns gets exactly the behaviour
   * it has today.
   */
  forfeit?: 'home' | 'away' | 'both' | null
  /**
   * The score the fixture was GIVEN, which may not be the score played: a
   * match abandoned at 2-1 is awarded 3-0. Form follows the award, because
   * form is about results and the result is the award.
   */
  awardedHome?: number | null
  awardedAway?: number | null
}

/**
 * Each club's last five, OLDEST FIRST so the newest sits on the right when
 * the row is drawn left to right -- which is how a football table reads and
 * what Ola asked for.
 *
 * A club with fewer than five gets what it has. A club with none is absent
 * from the map rather than present with an empty array, so a caller can tell
 * "no matches played" from "we have no record of this club".
 */
export function formByClub(matches: PlayedMatch[]): Map<string, Result[]> {
  const out = new Map<string, Result[]>()

  // oldest first, so pushing keeps the run in the order it was played. A
  // stable tie-break on the ids keeps two matches at the same instant in a
  // fixed order rather than one that changes between reads.
  const inOrder = [...matches].sort((a, b) => {
    const byTime = new Date(a.at).getTime() - new Date(b.at).getTime()
    if (byTime !== 0) return byTime
    return `${a.homeClubId}${a.awayClubId}`.localeCompare(`${b.homeClubId}${b.awayClubId}`)
  })

  const add = (clubId: string, r: Result) => {
    const run = out.get(clubId)
    if (run) run.push(r)
    else out.set(clubId, [r])
  }

  for (const m of inOrder) {
    // NEITHER CLUB COULD PLAY: its own letter, and never a D (chat 60)
    if (m.forfeit === 'both') {
      add(m.homeClubId, 'F')
      add(m.awayClubId, 'F')
      continue
    }

    // THE RESULT IS THE AWARD where there was one. A match abandoned at
    // 2-1 and awarded 3-0 is a 3-0 in the table, so it is a W in the
    // strip for the same reason -- the two must not tell different
    // stories about the same fixture. coalesce, not a branch: awardedHome
    // is undefined on every ordinary match.
    const homeScore = typeof m.awardedHome === 'number' ? m.awardedHome : m.homeScore
    const awayScore = typeof m.awardedAway === 'number' ? m.awardedAway : m.awayScore

    // a row with no score is not a result, whatever its status says
    if (typeof homeScore !== 'number' || typeof awayScore !== 'number') continue
    if (homeScore > awayScore) {
      add(m.homeClubId, 'W')
      add(m.awayClubId, 'L')
    } else if (homeScore < awayScore) {
      add(m.homeClubId, 'L')
      add(m.awayClubId, 'W')
    } else {
      add(m.homeClubId, 'D')
      add(m.awayClubId, 'D')
    }
  }

  for (const [clubId, run] of out) {
    if (run.length > FORM_LENGTH) out.set(clubId, run.slice(-FORM_LENGTH))
  }

  return out
}

/** The colours a result is drawn in. Lightness differs as well as hue. */
export const FORM_COLOUR: Record<Result, { bg: string; fg: string; label: string }> = {
  W: { bg: '#2E7D52', fg: '#0B1712', label: 'Won' },
  D: { bg: '#3A4A3F', fg: '#EDE7D9', label: 'Drawn' },
  L: { bg: '#C0563E', fg: '#0B1712', label: 'Lost' },
  // deliberately not the drawn grey, and deliberately not a result colour
  // at all: nothing was won, drawn or lost here (chat 60)
  F: { bg: '#2A2621', fg: '#9A8F7C', label: 'Not played' },
}

/** "Won, lost, drawn" — for the screen reader, oldest first like the boxes. */
export function formLabel(run: Result[]): string {
  if (run.length === 0) return 'No matches played'
  return `Last ${run.length}: ${run.map((r) => FORM_COLOUR[r].label.toLowerCase()).join(', ')}`
}
