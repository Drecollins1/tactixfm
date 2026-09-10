/**
 * Club Empire — Who am I?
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

    const { data: manager, error: managerErr } = await supabaseAdmin
      .from('managers')
      .select('id, username, email, coins, cash_balance')
      .eq('id', managerId)
      .maybeSingle()

    if (managerErr) {
      throw new Error(`Could not read your account: ${managerErr.message}`)
    }

    // A signed-in user with no manager row should not happen -- signup rolls
    // back if the manager insert fails. Reported honestly rather than hidden.
    if (!manager) {
      return NextResponse.json(
        {
          ok: false,
          signedIn: true,
          error: 'Your account has no manager record. Contact support.',
        },
        { status: 400 },
      )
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
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not load your account.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
