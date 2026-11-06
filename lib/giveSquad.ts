/**
 * Tactix FM — giving a new manager his squad (chat 59).
 *
 * One place, called from two: the setup request that finishes a manager's
 * club, and the scheduler, which picks up the rare case where the club was
 * being played at that exact moment.
 *
 * EVERYTHING IS ONE DATABASE CALL. replace_squad() claims the one-time
 * squad_selected_at slot, deletes whatever squad the club has and inserts
 * the new one as a single all-or-nothing unit. That is what makes a retry
 * safe: the second attempt finds the slot taken and raises ALREADY_SELECTED
 * without touching a row, so a manager who double-taps, or whose connection
 * drops after the write, cannot end up with fifty players.
 *
 * It is also what makes a failure safe. The squad is built in full, in
 * memory, and checked legal before the database is opened at all; if
 * anything goes wrong the club still has the squad it had a moment ago and
 * the manager can try again.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { buildNewSquad, SQUAD_SIZE } from './newSquad'
import type { Tier } from './playerGenerator'

const TIERS = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Elite']

export interface ClubForSquad {
  id: string
  league_tier?: string | null
  selected_formation?: string | null
}

export type SquadOutcome =
  /** built and saved */
  | { state: 'given'; size: number }
  /** the club is being played right now: it keeps the squad on the pitch */
  | { state: 'deferred' }
  /** it already has one, and one is all anybody gets */
  | { state: 'already' }

/**
 * Give this club a squad, unless it has one or is in the middle of a match.
 *
 * Never throws for the two ordinary outcomes. A real fault -- the database
 * unreachable, a generator that produced something illegal -- still throws,
 * because that is not a state to carry on from quietly.
 */
export async function giveSquad(
  db: SupabaseClient,
  club: ClubForSquad,
): Promise<SquadOutcome> {
  const tier = (TIERS.includes(club.league_tier ?? '') ? club.league_tier : 'Bronze') as Tier

  // built and checked legal before the database is touched
  const squad = buildNewSquad(tier, club.selected_formation)

  const { data: inserted, error } = await db.rpc('replace_squad', {
    p_club_id: club.id,
    p_players: squad,
  })

  if (error) {
    // the two outcomes that are not faults
    if (error.message.includes('MATCH_IN_PLAY')) return { state: 'deferred' }
    if (error.message.includes('ALREADY_SELECTED')) return { state: 'already' }
    throw new Error(`Could not save the squad: ${error.message}`)
  }

  if (Number(inserted) !== SQUAD_SIZE) {
    // replace_squad is atomic, so this cannot be a half-written squad -- but
    // it is still not what was asked for, and saying so beats guessing.
    throw new Error(`Saved ${inserted} players instead of ${SQUAD_SIZE}`)
  }

  return { state: 'given', size: Number(inserted) }
}
