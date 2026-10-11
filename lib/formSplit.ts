/**
 * Tactix FM — how a club does at home, and how it does away
 *
 * WHY (chat 43, Ola): "i dont even know that i have not won any away match
 * this season". He is right that nothing in the game told him. The league
 * table gives one row per club, played and won and nothing about where, so a
 * side that is unbeaten at home and hopeless on the road reads exactly like a
 * mid-table side -- and the two want managing completely differently.
 *
 * It matters most about the OPPONENT. Going to a club with four home wins out
 * of five is a different afternoon from hosting them, and the fixture card
 * should say so before the team is picked rather than after the result.
 *
 * This season only. match_archive holds the finished ones (048) and could be
 * read the same way, but a record from two seasons ago says little about a
 * squad that has since been promoted, sold its best player and aged a year.
 */

import { supabaseAdmin } from './supabaseAdmin'

export type Tally = {
  played: number
  won: number
  drawn: number
  lost: number
  scored: number
  conceded: number
}

export type Split = { home: Tally; away: Tally }

const empty = (): Tally => ({ played: 0, won: 0, drawn: 0, lost: 0, scored: 0, conceded: 0 })

/**
 * The home and away record of each club asked for, in the season being
 * played. One query for all of them: the fixture card wants two clubs and
 * asking twice doubles the round trip for no reason.
 */
export async function formSplit(clubIds: string[]): Promise<Record<string, Split>> {
  const out: Record<string, Split> = {}
  for (const id of clubIds) out[id] = { home: empty(), away: empty() }
  if (clubIds.length === 0) return out

  // the season in play, taken from the fixtures rather than a flag
  const { data: newest } = await supabaseAdmin
    .from('matches')
    .select('season_id')
    .eq('status', 'completed')
    .order('match_date', { ascending: false })
    .limit(1)
    .maybeSingle()

  /**
   * Competitive matches only. This reads the matches table directly rather
   * than the league table, and a friendly is a row in there too -- so without
   * this a manager's away record would quietly include exhibition games (054).
   */
  const q = supabaseAdmin
    .from('matches')
    .select('home_club_id, away_club_id, home_score, away_score')
    .eq('status', 'completed')
    .eq('is_friendly', false)
    .or(
      clubIds.map((id) => `home_club_id.eq.${id}`).join(',') +
        ',' +
        clubIds.map((id) => `away_club_id.eq.${id}`).join(','),
    )
  if (newest?.season_id) q.eq('season_id', newest.season_id)

  const { data: played } = await q.limit(2000)

  for (const m of played ?? []) {
    const hs = Number(m.home_score ?? 0)
    const as = Number(m.away_score ?? 0)
    for (const [id, side] of [
      [m.home_club_id as string, 'home'],
      [m.away_club_id as string, 'away'],
    ] as const) {
      const row = out[id]?.[side]
      if (!row) continue
      const mine = side === 'home' ? hs : as
      const theirs = side === 'home' ? as : hs
      row.played += 1
      row.scored += mine
      row.conceded += theirs
      if (mine > theirs) row.won += 1
      else if (mine === theirs) row.drawn += 1
      else row.lost += 1
    }
  }

  return out
}

/**
 * The one line worth saying out loud about a record, or null when there is
 * nothing worth saying. Used for the sentence under the fixture card.
 *
 * Only speaks when the record is lopsided enough to be a fact rather than
 * noise: at least three matches, and either no wins or no defeats. A manager
 * told something obvious every week stops reading it.
 */
export function worthSaying(r: Tally, where: 'home' | 'away'): string | null {
  if (r.played < 3) return null
  const place = where === 'home' ? 'at home' : 'away'
  if (r.won === 0) return `no wins ${place} this season (${r.played} played)`
  if (r.lost === 0) return `unbeaten ${place} this season (${r.played} played)`
  if (r.won === r.played) return `won every match ${place} this season`
  return null
}
