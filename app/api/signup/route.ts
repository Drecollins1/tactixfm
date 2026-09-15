/**
 * Club Empire — Signup + Placement
 *
 * POST /api/signup   { email, password, username }
 *
 * What it does, in order:
 *   1. Create the Supabase Auth user
 *   2. Create the managers row, using the SAME id as the auth user
 *   3. Find the first unclaimed AI club in a Bronze league
 *   4. If no Bronze league has an open slot, build a whole new one
 *   5. Claim that club for this manager (claimed_by)
 *
 * If anything after step 1 fails, the auth user is deleted again. Without
 * that, a half-finished signup would leave an auth account with no manager
 * row -- and that email could never be used to sign up again.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { createLeagueInstance } from '../../../lib/leagueCreator'

const TARGET_TIER = 'Bronze'

interface ClaimedClub {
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
      .update({ claimed_by: managerId })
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

export async function POST(request: Request) {
  let authUserId: string | null = null

  try {
    const body = await request.json().catch(() => null)
    const email = String(body?.email ?? '').trim().toLowerCase()
    const password = String(body?.password ?? '')
    const username = String(body?.username ?? '').trim()

    if (!email || !password || !username) {
      return NextResponse.json(
        { ok: false, error: 'Email, password and manager name are all required.' },
        { status: 400 },
      )
    }
    if (password.length < 8) {
      return NextResponse.json(
        { ok: false, error: 'Password must be at least 8 characters.' },
        { status: 400 },
      )
    }

    // ---- 1. auth user -------------------------------------------------
    const { data: created, error: authErr } =
      await supabaseAdmin.auth.admin.createUser({
        email,
        password,
        email_confirm: true, // no confirmation email while testing
      })

    if (authErr || !created?.user) {
      return NextResponse.json(
        { ok: false, error: authErr?.message ?? 'Could not create account.' },
        { status: 400 },
      )
    }
    authUserId = created.user.id

    // ---- 2. manager row, sharing the auth user's id --------------------
    const { error: managerErr } = await supabaseAdmin.from('managers').insert({
      id: authUserId,
      email,
      username,
    })

    if (managerErr) {
      const taken = managerErr.message.includes('managers_username_key')
      throw new Error(
        taken
          ? 'That manager name is already taken.'
          : `Could not create manager: ${managerErr.message}`,
      )
    }

    // ---- 3/4/5. find a slot, build a league if there is none, claim it --
    //
    // Two people can sign up in the same second, and both of the awkward
    // cases end with a real person bounced off the signup page (chat 40):
    //
    //   - both see NO free slots, and both build a league. That is two
    //     leagues, forty clubs, a thousand players and 760 fixtures, each
    //     holding one human. The unique index on a league's name means the
    //     second insert is refused, and the loser simply uses the league the
    //     winner just built.
    //   - both see the SAME last free slot. Claiming is already safe -- the
    //     update only writes where claimed_by is still null, so exactly one
    //     wins -- but the loser used to be told "every open slot was taken"
    //     and have his account deleted under him. He now goes round again and
    //     gets a league of his own.
    const { club: claimed, createdLeague } = await findClubFor(authUserId)

    return NextResponse.json({
      ok: true,
      managerId: authUserId,
      username,
      claimedClubId: claimed.id,
      claimedClubName: claimed.name,
      tier: TARGET_TIER,
      createdLeague,
    })
  } catch (err) {
    // undo the auth user so this email is not left stranded
    if (authUserId) {
      await supabaseAdmin.auth.admin.deleteUser(authUserId).catch(() => {})
      await supabaseAdmin.from('managers').delete().eq('id', authUserId)
    }
    const message = err instanceof Error ? err.message : 'Signup failed.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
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
async function findClubFor(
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
