/**
 * Tactix FM — Who am I?
 *
 * GET /api/me
 *   header: Authorization: Bearer <access token>
 *
 * One place that answers "who is signed in, and what is their club". Every
 * page that needs to know uses this rather than working it out for itself.
 *
 * It runs on the server with the secret key. That matters because the
 * managers table has no public read policy on purpose -- a browser cannot
 * read it directly, and should not be able to.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { findClubFor } from '../../../lib/claimClub'

/**
 * A manager's first sign-in (chat 40).
 *
 * Signup creates an account and nothing else, so the first time someone
 * arrives with a CONFIRMED address and no manager row, this is where he
 * becomes a manager and takes over a club.
 *
 * It happens here rather than on the login page because every way into the
 * game passes through /api/me -- logging in, following the link from the
 * email, or simply opening a page. There is no route in that misses it.
 */
async function firstSignIn(
  userId: string,
  email: string,
  wanted: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  // A name can be taken between signing up and confirming. Adding a number is
  // kinder than turning away someone who has just clicked the link in good
  // faith.
  let username = wanted
  for (let attempt = 0; attempt < 20; attempt++) {
    const { error } = await supabaseAdmin.from('managers').insert({
      id: userId,
      email,
      username,
    })

    if (!error) break

    if (!error.message.includes('managers_username_key')) {
      return { ok: false, error: `Could not create your manager: ${error.message}` }
    }
    username = `${wanted}${attempt + 2}`
  }

  try {
    await findClubFor(userId)
    return { ok: true }
  } catch (err) {
    // the manager exists but has no club: leave the row, because the next
    // request will try again rather than making a second manager
    const message = err instanceof Error ? err.message : 'Could not find you a club.'
    return { ok: false, error: message }
  }
}

export async function GET(request: Request) {
  try {
    const header = request.headers.get('authorization') ?? ''
    const token = header.toLowerCase().startsWith('bearer ')
      ? header.slice(7).trim()
      : ''

    if (!token) {
      return NextResponse.json(
        { ok: false, signedIn: false, error: 'Not signed in.' },
        { status: 401 },
      )
    }

    const { data: userData, error: userErr } =
      await supabaseAdmin.auth.getUser(token)

    if (userErr || !userData?.user) {
      return NextResponse.json(
        { ok: false, signedIn: false, error: 'Session expired.' },
        { status: 401 },
      )
    }

    const managerId = userData.user.id

    let { data: manager, error: managerErr } = await supabaseAdmin
      .from('managers')
      .select('id, username, email, coins, cash_balance, last_seen_at')
      .eq('id', managerId)
      .maybeSingle()

    if (managerErr) {
      throw new Error(`Could not read your account: ${managerErr.message}`)
    }

    // No manager row means this is a first sign-in: make him a manager and
    // find him a club (chat 40).
    if (!manager) {
      const email = userData.user.email ?? ''
      const wanted =
        String((userData.user.user_metadata as Record<string, unknown>)?.username ?? '').trim() ||
        email.split('@')[0] ||
        'Manager'

      const made = await firstSignIn(managerId, email, wanted)
      if (!made.ok) {
        return NextResponse.json(
          { ok: false, signedIn: true, error: made.error },
          { status: 400 },
        )
      }

      const { data: fresh } = await supabaseAdmin
        .from('managers')
        .select('id, username, email, coins, cash_balance, last_seen_at')
        .eq('id', managerId)
        .maybeSingle()

      manager = fresh ?? null
    }

    if (!manager) {
      return NextResponse.json(
        {
          ok: false,
          signedIn: true,
          error: 'Your account could not be set up. Try again in a moment.',
        },
        { status: 400 },
      )
    }

    /**
     * LAST SEEN (chat 42).
     *
     * Ola asked how often his managers play. Supabase records only the last
     * SIGN-IN, and since a phone keeps a manager signed in for weeks, his own
     * row said 15 September on a day he had played all morning. Counting
     * pauses was no better: it misses anyone who does not pause.
     *
     * Every page passes through here, so here is where the clock is stamped.
     * At most once every five minutes per manager, so a page that polls costs
     * nothing extra, and never in the way of the answer.
     */
    const seenAt = manager.last_seen_at ? new Date(manager.last_seen_at).getTime() : 0
    if (Date.now() - seenAt > 5 * 60 * 1000) {
      void supabaseAdmin
        .from('managers')
        .update({ last_seen_at: new Date().toISOString() })
        .eq('id', managerId)
        .then(() => undefined)
    }

    const { data: club, error: clubErr } = await supabaseAdmin
      .from('clubs')
      .select(
        'id, name, league_tier, badge_color, home_kit_color, away_kit_color, selected_formation, selected_tactic, setup_completed_at, squad_selected_at',
      )
      .eq('claimed_by', managerId)
      .maybeSingle()

    if (clubErr) throw new Error(`Could not read your club: ${clubErr.message}`)

    // Which league instance the club sits in, if any.
    let league: { id: string; name: string; tier: string } | null = null

    if (club) {
      const { data: membership } = await supabaseAdmin
        .from('league_clubs')
        .select('league_id')
        .eq('club_id', club.id)
        .maybeSingle()

      if (membership) {
        const { data: leagueRow } = await supabaseAdmin
          .from('leagues')
          .select('id, name, tier')
          .eq('id', membership.league_id)
          .maybeSingle()

        league = leagueRow ?? null
      }
    }

    return NextResponse.json({
      ok: true,
      signedIn: true,
      manager,
      club: club ?? null,
      league,
      setupDone: Boolean(club?.setup_completed_at),
      squadPicked: Boolean(club?.squad_selected_at),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not load your account.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
