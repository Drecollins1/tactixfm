/**
 * Tactix FM — reading a club's morale out of the database (chat 42)
 *
 * lib/morale.ts holds the RULES and knows nothing about Postgres, so that
 * sim/season.ts can measure the same arithmetic the game plays. This file is
 * the thin layer that fetches what those rules need.
 *
 * It is a pure read. Nothing here writes, which is what makes it safe to call
 * again every time a match is REPLAYED after a tactic change or a
 * substitution -- and a match is replayed often. Anything that wrote at
 * kickoff would be applied once more on every replay.
 */

import { supabaseAdmin } from './supabaseAdmin'
import { MORALE_WINDOW, moraleForMatch, type PastResult } from './morale'

/**
 * Morale for each club in a match, as the engine should see it: their recent
 * form, plus a team talk if the manager gave one before this match.
 *
 * A club with no recent football and no talk comes back on 50, which the
 * engine reads as a factor of exactly 1 -- so nothing changes for AI clubs or
 * for anyone who has not been talked to.
 */
export async function moraleForClubs(
  matchId: string,
  clubIds: string[],
): Promise<Record<string, number>> {
  const ids = clubIds.filter(Boolean)
  if (ids.length === 0) return {}

  const list = ids.join(',')

  const [talksRes, pastRes] = await Promise.all([
    supabaseAdmin.from('team_talks').select('club_id, bonus').eq('match_id', matchId),
    supabaseAdmin
      .from('matches')
      .select('home_club_id, away_club_id, home_score, away_score, match_date')
      .eq('status', 'completed')
      /**
       * Competitive results only (054). Morale is read fresh by the engine
       * before every match, so a friendly thrashing of an obliging friend
       * would carry real points into a league game -- which is precisely the
       * farming the no-stats rule exists to prevent.
       */
      .eq('is_friendly', false)
      .or(`home_club_id.in.(${list}),away_club_id.in.(${list})`)
      .order('match_date', { ascending: false })
      // enough for MORALE_WINDOW each, with room for matches involving both
      .limit(MORALE_WINDOW * ids.length * 2),
  ])

  // A missing table or a failed read must not stop a match being played: fall
  // back to neutral, which plays exactly as the game did before morale.
  const talks = talksRes.error ? [] : (talksRes.data ?? [])
  const past = pastRes.error ? [] : (pastRes.data ?? [])

  /**
   * ADDED UP, not overwritten (chat 42). A match can now hold two talks per
   * club -- one before kick-off and one at half time -- and a manager who
   * reads both should feel both. The ceiling in moraleForMatch is what stops
   * that running away: two right answers is +30 on a base near 50, and 72 is
   * as high as morale goes.
   */
  const bonusOf: Record<string, number> = {}
  for (const t of talks) {
    const id = String(t.club_id)
    bonusOf[id] = (bonusOf[id] ?? 0) + (Number(t.bonus) || 0)
  }

  const formOf: Record<string, PastResult[]> = {}
  for (const id of ids) formOf[id] = []

  // already newest first from the query
  for (const m of past) {
    for (const id of ids) {
      if (formOf[id].length >= MORALE_WINDOW) continue
      const home = String(m.home_club_id) === id
      const away = String(m.away_club_id) === id
      if (!home && !away) continue
      if (typeof m.home_score !== 'number' || typeof m.away_score !== 'number') continue
      formOf[id].push({
        goalsFor: home ? m.home_score : m.away_score,
        goalsAgainst: home ? m.away_score : m.home_score,
      })
    }
  }

  const out: Record<string, number> = {}
  for (const id of ids) out[id] = moraleForMatch(formOf[id], bonusOf[id] ?? 0)
  return out
}
