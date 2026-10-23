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

export type Result = 'W' | 'D' | 'L'

/** A completed league match, as the table page reads it. */
export interface PlayedMatch {
  homeClubId: string
  awayClubId: string
  homeScore: number | null
  awayScore: number | null
  /** ISO timestamp; the order of play is what makes form mean anything */
  at: string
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
    // a row with no score is not a result, whatever its status says
    if (typeof m.homeScore !== 'number' || typeof m.awayScore !== 'number') continue
    if (m.homeScore > m.awayScore) {
      add(m.homeClubId, 'W')
      add(m.awayClubId, 'L')
    } else if (m.homeScore < m.awayScore) {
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
}

/** "Won, lost, drawn" — for the screen reader, oldest first like the boxes. */
export function formLabel(run: Result[]): string {
  if (run.length === 0) return 'No matches played'
  return `Last ${run.length}: ${run.map((r) => FORM_COLOUR[r].label.toLowerCase()).join(', ')}`
}
