/**
 * Tactix FM — results across the league, round by round  (GET /api/league-results)
 *   header: Authorization: Bearer <access token>
 *   query:  ?season=<uuid>  (optional; the newest season this club has)
 *           ?round=<n>      (optional; the latest played round of it)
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
 * Round numbers start again each season, so a round alone is ambiguous and the
 * season is chosen first. A club can change league between seasons -- that is
 * what promotion is -- so each season is listed with the league that club
 * actually played in, not the one it sits in today.
 *
 * Finished seasons are read from match_archive, the season being played from
 * matches (048). The archive begins at the next rollover: seasons 1 to 7 were
 * deleted as they ended and are not coming back.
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

    type SeasonRow = {
      season_id: string
      season_number: number | null
      league_id: string | null
      league_name: string | null
      is_current: boolean
    }
    const { data: seasonRows } = await supabaseAdmin.rpc('seasons_for_club', { p_club: club.id })
    const seasons = ((seasonRows ?? []) as SeasonRow[]).sort(
      (a, b) => (b.season_number ?? 0) - (a.season_number ?? 0),
    )

    if (seasons.length === 0) {
      return NextResponse.json({
        ok: true, clubId: club.id, league: league?.name ?? null,
        season: null, seasons: [], round: null, rounds: [], matches: [],
      })
    }

    const wantSeason = new URL(request.url).searchParams.get('season')
    const season = seasons.find((s) => s.season_id === wantSeason) ?? seasons[0]

    /**
     * A finished season lives in the archive and the one being played lives in
     * matches. Lined up to the same shape here, so nothing below cares which
     * it came from.
     */
    type Row = {
      id: string
      round: number | null
      match_date: string | null
      home_club_id: string | null
      away_club_id: string | null
      home_score: number | null
      away_score: number | null
      home_name?: string | null
      away_name?: string | null
    }
    let all: Row[] = []

    if (season.is_current) {
      const q = supabaseAdmin
        .from('matches')
        .select('id, round, match_date, home_club_id, away_club_id, home_score, away_score')
        .eq('status', 'completed')
        .eq('season_id', season.season_id)
      if (season.league_id) q.eq('league_id', season.league_id)
      const { data, error: matchErr } = await q
        .order('match_date', { ascending: false })
        .limit(1200)
      if (matchErr) throw new Error(`Could not read the results: ${matchErr.message}`)
      all = (data ?? []) as Row[]

      /**
       * AND WHATEVER HAS ALREADY BEEN ARCHIVED (073).
       *
       * The rollover no longer deletes the old season's matches in one
       * statement -- it drains them in batches, over as many cron ticks as
       * it takes, because doing it in one took 12,436 ms against an
       * 8-second ceiling and failed in each of the last two seasons.
       *
       * Which means that for the length of the drain, a season that is
       * still the current one has some of its results in `matches` and the
       * rest in `match_archive`. The archive row is written by a BEFORE
       * DELETE trigger, so the hand-over is atomic per match: at every
       * single instant, every played match is in exactly one of the two.
       * Reading both and merging therefore makes this page complete at
       * every instant of the drain rather than merely at the end of it.
       *
       * Outside a rollover this finds nothing -- the archive holds no row
       * for a season whose matches are still there -- so it is one small
       * query and no change in what anybody sees.
       */
      const aq = supabaseAdmin
        .from('match_archive')
        .select('id, round, played_at, home_club_id, home_name, home_score, away_club_id, away_name, away_score')
        .eq('season_id', season.season_id)
      if (season.league_id) aq.eq('league_id', season.league_id)
      const { data: alsoArchived } = await aq.order('played_at', { ascending: false }).limit(1200)

      if (alsoArchived && alsoArchived.length > 0) {
        const have = new Set(all.map((m) => m.id))
        for (const m of alsoArchived as Record<string, unknown>[]) {
          if (have.has(m.id as string)) continue
          all.push({
            id: m.id as string,
            round: m.round as number | null,
            match_date: (m.played_at as string) ?? null,
            home_club_id: (m.home_club_id as string) ?? null,
            away_club_id: (m.away_club_id as string) ?? null,
            home_score: m.home_score as number | null,
            away_score: m.away_score as number | null,
            home_name: (m.home_name as string) ?? null,
            away_name: (m.away_name as string) ?? null,
          })
        }
      }
    } else {
      const q = supabaseAdmin
        .from('match_archive')
        .select(
          'id, round, played_at, home_club_id, home_name, home_score, away_club_id, away_name, away_score',
        )
        .eq('season_id', season.season_id)
      if (season.league_id) q.eq('league_id', season.league_id)
      const { data, error: archiveErr } = await q
        .order('played_at', { ascending: false })
        .limit(1200)
      if (archiveErr) throw new Error(`Could not read the results: ${archiveErr.message}`)
      all = ((data ?? []) as Record<string, unknown>[]).map((m) => ({
        id: m.id as string,
        round: m.round as number | null,
        match_date: (m.played_at as string) ?? null,
        home_club_id: (m.home_club_id as string) ?? null,
        away_club_id: (m.away_club_id as string) ?? null,
        home_score: m.home_score as number | null,
        away_score: m.away_score as number | null,
        home_name: (m.home_name as string) ?? null,
        away_name: (m.away_name as string) ?? null,
      }))
    }

    /** every round that has been played, newest first, with the day it fell on */
    const seen = new Map<number, string>()
    for (const m of all) {
      const r = Number(m.round)
      if (!Number.isFinite(r)) continue
      if (!seen.has(r)) seen.set(r, m.match_date ?? '')
    }
    const rounds = Array.from(seen.entries())
      .map(([round, played]) => ({ round, played }))
      .sort((a, b) => b.round - a.round)

    const asked = Number(new URL(request.url).searchParams.get('round'))
    const round = rounds.some((r) => r.round === asked) ? asked : rounds[0]?.round ?? null

    const rows = all.filter((m) => Number(m.round) === round)

    /**
     * The archive carries the names it was written with, because the clubs of
     * an old season may since have been deleted by a rollover. Only the season
     * being played needs them looked up.
     */
    const ids = Array.from(
      new Set(rows.flatMap((m) => [m.home_club_id, m.away_club_id])),
    ).filter(Boolean) as string[]
    const names = new Map<string, string>()
    if (season.is_current && ids.length > 0) {
      const { data: clubs } = await supabaseAdmin.from('clubs').select('id, name').in('id', ids)
      for (const c of clubs ?? []) names.set(c.id as string, c.name as string)
    }

    return NextResponse.json({
      ok: true,
      clubId: club.id,
      league: season.league_name ?? league?.name ?? null,
      season: season.season_id,
      seasons: seasons.map((s) => ({
        id: s.season_id,
        number: s.season_number,
        league: s.league_name,
        current: s.is_current,
      })),
      round,
      rounds,
      matches: rows.map((m) => ({
        id: m.id,
        round: m.round,
        kickoff: m.match_date,
        home: m.home_name ?? names.get(m.home_club_id ?? '') ?? '',
        away: m.away_name ?? names.get(m.away_club_id ?? '') ?? '',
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
