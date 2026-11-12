/**
 * Tactix FM — Play a match
 *
 * POST /api/play
 *   header: Authorization: Bearer <access token>
 *   body:   { matchId }
 *
 * Lets a manager kick off one of their own matches as soon as it is due,
 * rather than waiting up to a minute for the scheduler.
 *
 * All the playing itself is done by lib/playMatch.ts -- the same code the
 * scheduler uses -- so there is one copy of the rules. This route only
 * decides whether THIS manager may play THIS match right now.
 *
 * The match is saved as LIVE. The score is revealed on the match page as the
 * match unfolds, and points are added at full time.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { playMatch, MatchError, CannotFieldSide } from '../../../lib/playMatch'
import { KickoffHeld } from '../../../lib/kickoffGate'

export const maxDuration = 60

export async function POST(request: Request) {
  try {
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

    const body = await request.json().catch(() => null)
    const matchId = String(body?.matchId ?? '').trim()

    if (!matchId) {
      return NextResponse.json(
        { ok: false, error: 'No match was given.' },
        { status: 400 },
      )
    }

    // ---- their club ------------------------------------------------------
    const { data: myClub, error: myErr } = await supabaseAdmin
      .from('clubs')
      .select('id')
      .eq('claimed_by', userData.user.id)
      .maybeSingle()

    if (myErr) throw new Error(`Could not read your club: ${myErr.message}`)

    if (!myClub) {
      return NextResponse.json(
        { ok: false, error: 'You have not claimed a club yet.' },
        { status: 400 },
      )
    }

    // ---- the fixture -----------------------------------------------------
    const { data: match, error: matchErr } = await supabaseAdmin
      .from('matches')
      .select('id, status, home_club_id, away_club_id, match_date')
      .eq('id', matchId)
      .maybeSingle()

    if (matchErr) throw new Error(`Could not read the match: ${matchErr.message}`)

    if (!match) {
      return NextResponse.json(
        { ok: false, error: 'That match does not exist.' },
        { status: 400 },
      )
    }

    if (match.home_club_id !== myClub.id && match.away_club_id !== myClub.id) {
      return NextResponse.json(
        { ok: false, error: 'That is not one of your matches.' },
        { status: 403 },
      )
    }

    // ---- has it kicked off? ----------------------------------------------
    // Checked here rather than only in the page. A hidden button is not a
    // rule; this is.
    if (match.match_date) {
      const kickoff = new Date(match.match_date).getTime()
      if (Number.isFinite(kickoff) && kickoff > Date.now()) {
        const when = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Africa/Lagos',
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(new Date(match.match_date))

        return NextResponse.json(
          {
            ok: false,
            error: `That match has not kicked off yet. It starts ${when} WAT.`,
          },
          { status: 400 },
        )
      }
    }

    // ---- play it (claims the fixture, saves it as live) -------------------
    const played = await playMatch(match.id)

    // The score is deliberately NOT returned: it is revealed as the match
    // unfolds on the match page.
    return NextResponse.json({
      ok: true,
      matchId: played.matchId,
      live: true,
      fullTimeAt: played.fullTimeAt,
    })
  } catch (err) {
    /**
     * A FIXTURE THAT IS WAITING FOR AN EARLIER MATCH (chat 95).
     *
     * The same check the scheduler goes through, because it lives inside
     * playMatch and not in either route: this button cannot get past it.
     * Until his club' earlier match has finished and been through
     * discipline, nobody knows who is suspended, so a side picked now
     * could contain a man who was sent off in it.
     *
     * He is told WHY, in words, and the fixture is left scheduled. The
     * reason names the club and the kind of wait -- never a card, a score
     * or a player, because the earlier match has not been revealed to him
     * yet.
     */
    if (err instanceof KickoffHeld) {
      return NextResponse.json(
        { ok: false, waiting: true, why: err.code, error: err.message },
        { status: 409 },
      )
    }

    /**
     * A FIXTURE THAT WILL BE AWARDED, NOT PLAYED (chat 60).
     *
     * The Play button is a manual nudge for a match the scheduler has not
     * got to. It deliberately does NOT resolve the walkover itself: a
     * manager pressing a button should not be the thing that awards a 3-0,
     * least of all against his own opponent. The cron owns that decision
     * and will take it within the minute.
     *
     * What he gets instead is the reason, in words. Before this he would
     * have been told "Da Newbreed FC has only 5 players in its Starting
     * XI" and left to guess whether the match was ever going to happen.
     */
    if (err instanceof CannotFieldSide) {
      return NextResponse.json(
        {
          ok: false,
          walkover: true,
          side: err.side,
          error:
            err.side === 'both'
              ? `${err.message} Neither club can start, so this fixture will be`
                + ' recorded as a double forfeit shortly.'
              : `${err.message} This fixture will be awarded shortly.`,
        },
        { status: 409 },
      )
    }

    const message =
      err instanceof MatchError || err instanceof Error
        ? err.message
        : 'Could not play the match.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
