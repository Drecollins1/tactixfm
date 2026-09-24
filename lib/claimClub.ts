/**
 * Tactix FM — finding a manager a club
 *
 * Lifted out of the signup route (chat 40), because signup no longer does it.
 *
 * A manager now gets a club on his FIRST SIGN-IN, not when he fills in the
 * form. Before that change, signing up created the account, the manager and
 * the claim in one go -- which meant an address nobody owned could hold a club
 * in a live league for ever. Ola's decision: confirm the email first, claim
 * afterwards, once and for all.
 */

import { supabaseAdmin } from './supabaseAdmin'
import { createLeagueInstance } from './leagueCreator'

export const TARGET_TIER = 'Bronze'

export interface ClaimedClub {
  id: string
  name: string
}

/** Clubs in the target tier that nobody has taken yet. */
async function findOpenSlots(limit = 5): Promise<string[]> {
  // 1. every league in the target tier
  const { data: leagues, error: leagueErr } = await supabaseAdmin
    .from('leagues')
    .select('id')
    .eq('tier', TARGET_TIER)

  if (leagueErr) throw new Error(`Could not read leagues: ${leagueErr.message}`)
  if (!leagues || leagues.length === 0) return []

  // 2. every club sitting in one of those leagues
  const { data: memberships, error: memberErr } = await supabaseAdmin
    .from('league_clubs')
    .select('club_id')
    .in('league_id', leagues.map((l) => l.id))

  if (memberErr) throw new Error(`Could not read standings: ${memberErr.message}`)
  if (!memberships || memberships.length === 0) return []

  // 3. of those, the ones with no manager and no pending claim
  const { data: clubs, error: clubErr } = await supabaseAdmin
    .from('clubs')
    .select('id')
    .in('id', memberships.map((m) => m.club_id))
    .is('manager_id', null)
    .is('claimed_by', null)
    .limit(limit)

  if (clubErr) throw new Error(`Could not read clubs: ${clubErr.message}`)
  return (clubs ?? []).map((c) => c.id)
}

/**
 * Claim a club, but only if it is still free at the moment of writing.
 * Two people signing up at the same second could both see the same open
 * slot in findOpenSlots; the `is('claimed_by', null)` guard here means only
 * one of them actually gets it. The loser moves on to the next candidate.
 */
async function claimFirstAvailable(
  clubIds: string[],
  managerId: string,
): Promise<ClaimedClub | null> {
  for (const clubId of clubIds) {
    const { data, error } = await supabaseAdmin
      .from('clubs')
      .update({
        claimed_by: managerId,
        /**
         * A CLUB HANDED ON STARTS AGAIN (chat 42).
         *
         * Closola Fc had been a test club, freed back to the AI when those
         * accounts were deleted. Freeing it cleared the owner but left
         * setup_completed_at and squad_selected_at from the old one, so when
         * Mac claimed it tonight the game believed he had already named his
         * club and picked his squad: he was walked past both, inherited
         * someone else's side, and his club looked -- to the rollover -- as
         * though it had been ready since 18 September.
         *
         * Whoever takes a club, takes it fresh.
         */
        setup_completed_at: null,
        squad_selected_at: null,
        /**
         * AND THE POOL (chat 42, the same day, the same lesson twice).
         *
         * Clearing the two dates by hand freed six clubs but left their old
         * selection_pool on them. BARCA KINGS FC then claimed one and was
         * offered a pool generated before players had profiles at all, so his
         * eighteen picks arrived with no profile and his keepers with no
         * keeping. Freeing a club means clearing EVERYTHING the next manager
         * should get fresh.
         */
        selection_pool: null,
      })
      .eq('id', clubId)
      .is('claimed_by', null)
      .is('manager_id', null)
      .select('id, name')

    if (error) throw new Error(`Could not claim club: ${error.message}`)
    if (data && data.length > 0) return data[0] as ClaimedClub
    // 0 rows means someone beat us to it -- try the next one
  }
  return null
}

/** True when a league could not be created because another signup just made it. */
function leagueAlreadyMade(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return (
    message.includes('leagues_name_key') ||
    message.includes('duplicate key value') ||
    message.includes('already exists')
  )
}

/**
 * Find this manager a club, building a league if the tier is full (chat 40).
 *
 * Tries a few times on purpose: every failure here is a race with another
 * signup, and a race lost once is very unlikely to be lost three times. Each
 * attempt re-reads the world rather than trusting what it saw last time.
 */
export async function findClubFor(
  managerId: string,
): Promise<{ club: ClaimedClub; createdLeague: boolean }> {
  let createdLeague = false

  for (let attempt = 1; attempt <= 3; attempt++) {
    let slots = await findOpenSlots()

    if (slots.length === 0) {
      try {
        await createLeagueInstance(supabaseAdmin, TARGET_TIER)
        createdLeague = true
      } catch (err) {
        // someone else built it half a second ago, which is a fine outcome
        if (!leagueAlreadyMade(err)) throw err
      }
      slots = await findOpenSlots()
    }

    const claimed = await claimFirstAvailable(slots, managerId)
    if (claimed) return { club: claimed, createdLeague }
    // every slot we saw went to somebody else: look again
  }

  throw new Error(
    'Every club was claimed while you were signing up. Please try again in a moment.',
  )
}
