/**
 * Tactix FM — results across the league, round by round  (GET /api/league-results)
 *   header: Authorization: Bearer <access token>
 *   query:  ?round=<n>   (optional; the latest played round if left out)
 *
 * Replaces /api/league-today, which could only ever answer one question --
 * what happened today -- and answered it with "No matches played yet today"
 * every morning (chat 43, from a manager at BARCA KINGS FC: "all league
 * results disappeared a day... I can't see the results of matches played
 * yesterday").
 *
 * WHY ROUNDS AND NOT DAYS
 *
 * The manager asked for a drop-down of days. Rounds are better and the data
 * already has them: a round is the whole league playing once, thirty matches
 * at a stroke, which is the thing you actually want to look at. A day is an
 * accident of scheduling -- this league plays six or seven rounds on a busy
 * day and three on a quiet one, so "yesterday" is a bag of fixtures cut in
 * half at midnight.
 *
 * THE SEASON
 *
 * Round numbers start again each season, so a round alone is ambiguous. The
 * season is taken from the most recent completed match in the league rather
 * than from a flag, which means this keeps working whatever the seasons table
 * is doing. Older seasons are not reachable yet; when they need to be, this
 * takes a season parameter the same way it takes a round.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'

export async function GET(request: Request) {
  try {
    const header = request.headers.get('authorization') ?? ''
    const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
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

    const { data: club } = await supabaseAdmin
      .from('clubs')
      .select('id, name')
      .eq('claimed_by', userData.user.id)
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
      return NextResponse.json({
        ok: true, clubId: club.id, league: null, round: null, rounds: [], matches: [],
      })
    }

    const { data: league } = await supabaseAdmin
      .from('leagues')
      .select('name')
      .eq('id', membership.league_id)
      .maybeSingle()

    // the season in play, read off the latest match rather than a flag
    const { data: newest } = await supabaseAdmin
      .from('matches')
      .select('season_id, round')
      .eq('league_id', membership.league_id)
      .eq('status', 'completed')
      .order('match_date', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (!newest) {
      return NextResponse.json({
        ok: true, clubId: club.id, league: league?.name ?? null,
        round: null, rounds: [], matches: [],
      })
    }

    const inSeason = supabaseAdmin
      .from('matches')
      .select('id, round, match_date, home_club_id, away_club_id, home_score, away_score')
      .eq('league_id', membership.league_id)
      .eq('status', 'completed')
    if (newest.season_id) inSeason.eq('season_id', newest.season_id)

    const { data: all, error: matchErr } = await inSeason
      .order('match_date', { ascending: false })
      .limit(1200)

    if (matchErr) throw new Error(`Could not read the results: ${matchErr.message}`)

    /** every round that has been played, newest first, with the day it fell on */
    const seen = new Map<number, string>()
    for (const m of all ?? []) {
      const r = Number(m.round)
      if (!Number.isFinite(r)) continue
      if (!seen.has(r)) seen.set(r, (m.match_date as string) ?? '')
    }
    const rounds = Array.from(seen.entries())
      .map(([round, played]) => ({ round, played }))
      .sort((a, b) => b.round - a.round)

    const asked = Number(new URL(request.url).searchParams.get('round'))
    const round = rounds.some((r) => r.round === asked) ? asked : rounds[0]?.round ?? null

    const rows = (all ?? []).filter((m) => Number(m.round) === round)

    const ids = Array.from(
      new Set(rows.flatMap((m) => [m.home_club_id, m.away_club_id])),
    ) as string[]
    const names = new Map<string, string>()
    if (ids.length > 0) {
      const { data: clubs } = await supabaseAdmin.from('clubs').select('id, name').in('id', ids)
      for (const c of clubs ?? []) names.set(c.id as string, c.name as string)
    }

    return NextResponse.json({
      ok: true,
      clubId: club.id,
      league: league?.name ?? null,
      round,
      rounds,
      matches: rows.map((m) => ({
        id: m.id as string,
        round: m.round as number | null,
        kickoff: (m.match_date as string) ?? null,
        home: names.get(m.home_club_id as string) ?? '',
        away: names.get(m.away_club_id as string) ?? '',
        homeScore: Number(m.home_score ?? 0),
        awayScore: Number(m.away_score ?? 0),
        mine: m.home_club_id === club.id || m.away_club_id === club.id,
      })),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not load the results.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
