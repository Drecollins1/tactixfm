/**
 * Tactix FM — today's results across the league  (GET /api/league-today)
 *   header: Authorization: Bearer <access token>
 *
 * SUPERSEDED by /api/league-results (chat 43), which answers the same question
 * and every other round as well. Kept for one release only: this is a PWA, and
 * a manager whose cached bundle has not refreshed yet is still asking for this
 * path. Delete it after that.
 *
 * Every match played TODAY in this manager's league, newest first.
 *
 * Why it exists (chat 42): a manager asked for the day's scores to run past on
 * the club page. Sixty matches a day would not fit in a ticker -- one loop
 * would take five minutes -- so Ola's answer was better: the ticker keeps the
 * headlines, and the results live on a page. This is that page's data.
 *
 * Today means today in Lagos, like every other time a manager sees.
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
      return NextResponse.json({ ok: false, error: 'You are not signed in.' }, { status: 401 })
    }

    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token)
    if (userErr || !userData?.user) {
      return NextResponse.json(
        { ok: false, error: 'Your session has expired. Sign in again.' },
        { status: 401 },
      )
    }

    const managerId = userData.user.id

    const { data: club } = await supabaseAdmin
      .from('clubs')
      .select('id, name')
      .eq('claimed_by', managerId)
      .maybeSingle()

    if (!club) {
      return NextResponse.json(
        { ok: false, error: 'You have not claimed a club yet.' },
        { status: 400 },
      )
    }

    const { data: membership } = await supabaseAdmin
      .from('league_clubs')
      .select('league_id')
      .eq('club_id', club.id)
      .maybeSingle()

    if (!membership) {
      return NextResponse.json({ ok: true, clubId: club.id, league: null, matches: [] })
    }

    const { data: league } = await supabaseAdmin
      .from('leagues')
      .select('name')
      .eq('id', membership.league_id)
      .maybeSingle()

    // midnight in Lagos, as an instant. WAT is UTC+1 all year.
    const lagos = new Date(Date.now() + 60 * 60 * 1000)
    const startOfDay = new Date(
      Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), lagos.getUTCDate()) - 60 * 60 * 1000,
    )

    const { data: rows, error: matchErr } = await supabaseAdmin
      .from('matches')
      .select('id, round, match_date, home_club_id, away_club_id, home_score, away_score')
      .eq('league_id', membership.league_id)
      .eq('status', 'completed')
      .gte('match_date', startOfDay.toISOString())
      .order('match_date', { ascending: false })
      .limit(120)

    if (matchErr) throw new Error(`Could not read today's matches: ${matchErr.message}`)

    const ids = Array.from(
      new Set((rows ?? []).flatMap((m) => [m.home_club_id, m.away_club_id])),
    ) as string[]

    const names = new Map<string, string>()
    if (ids.length > 0) {
      const { data: clubs } = await supabaseAdmin.from('clubs').select('id, name').in('id', ids)
      for (const c of clubs ?? []) names.set(c.id as string, c.name as string)
    }

    const matches = (rows ?? []).map((m) => ({
      id: m.id as string,
      round: m.round as number | null,
      kickoff: (m.match_date as string) ?? null,
      home: names.get(m.home_club_id as string) ?? '',
      away: names.get(m.away_club_id as string) ?? '',
      homeScore: Number(m.home_score ?? 0),
      awayScore: Number(m.away_score ?? 0),
      mine: m.home_club_id === club.id || m.away_club_id === club.id,
    }))

    return NextResponse.json({
      ok: true,
      clubId: club.id,
      league: league?.name ?? null,
      matches,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not load today's results."
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
