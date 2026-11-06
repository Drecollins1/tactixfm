/**
 * Tactix FM — Club setup
 *
 * POST /api/club-setup
 *   header: Authorization: Bearer <access token>
 *   body:   { clubName, badgeColor, homeKitColor, awayKitColor }
 *
 * Renames the club the manager claimed at signup and records its colours.
 * This can only be done ONCE -- setup_completed_at is stamped on success and
 * checked on every later attempt.
 *
 * The manager is identified from the access token, never from the request
 * body. If the browser could name its own manager id, anyone could rename
 * anyone else's club.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { giveSquad, type SquadOutcome } from '../../../lib/giveSquad'

const NAME_MIN = 3
const NAME_MAX = 30
const HEX = /^#[0-9a-fA-F]{6}$/

export async function POST(request: Request) {
  try {
    // ---- who is asking? ------------------------------------------------
    const header = request.headers.get('authorization') ?? ''
    const token = header.toLowerCase().startsWith('bearer ')
      ? header.slice(7).trim()
      : ''

    if (!token) {
      return NextResponse.json(
        { ok: false, error: 'You are not signed in.' },
        { status: 401 },
      )
    }

    const { data: userData, error: userErr } =
      await supabaseAdmin.auth.getUser(token)

    if (userErr || !userData?.user) {
      return NextResponse.json(
        { ok: false, error: 'Your session has expired. Sign in again.' },
        { status: 401 },
      )
    }

    const managerId = userData.user.id

    // ---- what did they send? -------------------------------------------
    const body = await request.json().catch(() => null)
    const clubName = String(body?.clubName ?? '').trim()
    const badgeColor = String(body?.badgeColor ?? '').trim()
    const homeKitColor = String(body?.homeKitColor ?? '').trim()
    const awayKitColor = String(body?.awayKitColor ?? '').trim()

    if (clubName.length < NAME_MIN || clubName.length > NAME_MAX) {
      return NextResponse.json(
        {
          ok: false,
          error: `Club name must be between ${NAME_MIN} and ${NAME_MAX} characters.`,
        },
        { status: 400 },
      )
    }

    for (const [label, value] of [
      ['Badge colour', badgeColor],
      ['Home kit colour', homeKitColor],
      ['Away kit colour', awayKitColor],
    ] as const) {
      if (!HEX.test(value)) {
        return NextResponse.json(
          { ok: false, error: `${label} is not a valid colour.` },
          { status: 400 },
        )
      }
    }

    // ---- which club is theirs? -----------------------------------------
    const { data: club, error: clubErr } = await supabaseAdmin
      .from('clubs')
      .select('id, name, setup_completed_at, squad_selected_at, league_tier, selected_formation')
      .eq('claimed_by', managerId)
      .maybeSingle()

    if (clubErr) throw new Error(`Could not read your club: ${clubErr.message}`)

    if (!club) {
      return NextResponse.json(
        { ok: false, error: 'You have not claimed a club yet.' },
        { status: 400 },
      )
    }

    if (club.setup_completed_at) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Your club has already been set up. Names cannot be changed.',
        },
        { status: 400 },
      )
    }

    // ---- is the name free in this league? -------------------------------
    const { data: membership, error: memberErr } = await supabaseAdmin
      .from('league_clubs')
      .select('league_id')
      .eq('club_id', club.id)
      .maybeSingle()

    if (memberErr) throw new Error(`Could not find your league: ${memberErr.message}`)

    if (membership) {
      const { data: rivals, error: rivalErr } = await supabaseAdmin
        .from('league_clubs')
        .select('club_id')
        .eq('league_id', membership.league_id)

      if (rivalErr) throw new Error(`Could not read the league: ${rivalErr.message}`)

      const otherIds = (rivals ?? [])
        .map((r) => r.club_id)
        .filter((id) => id !== club.id)

      if (otherIds.length > 0) {
        const { data: clash, error: clashErr } = await supabaseAdmin
          .from('clubs')
          .select('id')
          .in('id', otherIds)
          .ilike('name', clubName)
          .limit(1)

        if (clashErr) throw new Error(`Could not check the name: ${clashErr.message}`)

        if (clash && clash.length > 0) {
          return NextResponse.json(
            {
              ok: false,
              error: 'Another club in your league already uses that name.',
            },
            { status: 400 },
          )
        }
      }
    }

    // ---- save -----------------------------------------------------------
    // The setup_completed_at guard is repeated here on purpose: between the
    // check above and this write, a second request could have slipped in.
    const { data: saved, error: saveErr } = await supabaseAdmin
      .from('clubs')
      .update({
        name: clubName,
        badge_color: badgeColor,
        home_kit_color: homeKitColor,
        away_kit_color: awayKitColor,
        setup_completed_at: new Date().toISOString(),
      })
      .eq('id', club.id)
      .is('setup_completed_at', null)
      .select('id, name')

    if (saveErr) {
      const taken = saveErr.message.includes('clubs_name')
      return NextResponse.json(
        {
          ok: false,
          error: taken
            ? 'That club name is already taken.'
            : `Could not save your club: ${saveErr.message}`,
        },
        { status: 400 },
      )
    }

    if (!saved || saved.length === 0) {
      return NextResponse.json(
        { ok: false, error: 'Your club has already been set up.' },
        { status: 400 },
      )
    }

    /**
     * AND HIS SQUAD, IN THE SAME BREATH (chat 59).
     *
     * Choosing eighteen players from a pool of thirty used to stand between
     * naming a club and playing for it. It is gone: a manager who finishes
     * this request has a complete, legal side.
     *
     * The squad is given AFTER setup is stamped rather than before, so a
     * manager whose club is mid-match still gets his club -- replace_squad
     * refuses to delete men who are on the pitch, and the scheduler gives
     * him his squad when the whistle goes. Until then the club keeps the
     * side that is playing, which is a legal one. It is never without a
     * squad, and squad_selected_at stays null until a real one is saved.
     *
     * A failure here does not undo the setup: the club is named, and the
     * same scheduler picks the squad up on its next pass.
     */
    let squad: SquadOutcome = { state: 'already' }
    try {
      squad = await giveSquad(supabaseAdmin, {
        id: club.id,
        league_tier: club.league_tier,
        selected_formation: club.selected_formation,
      })
    } catch (squadErr) {
      // say so in the log, hand the manager his club anyway
      console.error('could not give a squad to ' + club.id, squadErr)
      squad = { state: 'deferred' }
    }

    return NextResponse.json({
      ok: true,
      clubId: saved[0].id,
      clubName: saved[0].name,
      previousName: club.name,
      squadReady: squad.state === 'given' || squad.state === 'already',
      squadSize: squad.state === 'given' ? squad.size : undefined,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Setup failed.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
