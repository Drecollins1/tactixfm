/**
 * Club Empire — Fixtures
 *
 * GET /api/fixtures
 *   header: Authorization: Bearer <access token>
 *
 * Every match the manager's club plays this season, in order, with the
 * opponent named and the result where there is one.
 *
 * Scope is deliberately the club's own 38 matches, not the league's 380.
 * A fixture list answers "when do I play", and 380 rows on a phone answers
 * nothing.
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

    const { data: club, error: clubErr } = await supabaseAdmin
      .from('clubs')
      .select('id, name')
      .eq('claimed_by', userData.user.id)
      .maybeSingle()

    if (clubErr) throw new Error(`Could not read your club: ${clubErr.message}`)

    if (!club) {
      return NextResponse.json(
        { ok: false, error: 'You have not claimed a club yet.' },
        { status: 400 },
      )
    }

    const { data: matches, error: matchErr } = await supabaseAdmin
      .from('matches')
      .select(
        'id, round, match_date, status, home_club_id, away_club_id, home_score, away_score',
      )
      .or(`home_club_id.eq.${club.id},away_club_id.eq.${club.id}`)
      .order('match_date', { ascending: true })

    if (matchErr) throw new Error(`Could not read your fixtures: ${matchErr.message}`)

    const list = matches ?? []

    // name every opponent in one query rather than one per match
    const opponentIds = Array.from(
      new Set(
        list.flatMap((m) =>
          [m.home_club_id, m.away_club_id].filter((id) => id !== club.id),
        ),
      ),
    )

    const names = new Map<string, string>()
    if (opponentIds.length > 0) {
      const { data: others } = await supabaseAdmin
        .from('clubs')
        .select('id, name')
        .in('id', opponentIds)

      for (const o of others ?? []) names.set(o.id, o.name)
    }

    const fixtures = list.map((m) => {
      const atHome = m.home_club_id === club.id
      const opponentId = atHome ? m.away_club_id : m.home_club_id
      const us = atHome ? m.home_score : m.away_score
      const them = atHome ? m.away_score : m.home_score

      let outcome: 'W' | 'D' | 'L' | null = null
      if (m.status === 'completed' && typeof us === 'number' && typeof them === 'number') {
        outcome = us > them ? 'W' : us === them ? 'D' : 'L'
      }

      return {
        id: m.id,
        round: m.round,
        kickoff: m.match_date,
        status: m.status,
        atHome,
        opponent: names.get(opponentId) ?? 'Unknown club',
        // the score stays hidden until full time
        us: m.status === 'completed' ? us ?? null : null,
        them: m.status === 'completed' ? them ?? null : null,
        outcome,
      }
    })

    return NextResponse.json({
      ok: true,
      clubName: club.name,
      fixtures,
      // the server's own clock, so the page is not at the mercy of a phone
      // with the wrong time when deciding what has kicked off
      now: new Date().toISOString(),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not load your fixtures.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
