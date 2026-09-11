/**
 * Club Empire — One match, as far as it has got  (GET /api/match?id=...)
 *   header: Authorization: Bearer <access token>
 *
 * The server is the only place that knows the future of a live match.
 * While a match is live this returns ONLY the moments whose time has come
 * (1 match minute = SECONDS_PER_MINUTE real seconds from kickoff, by the
 * server's clock), the score so far, and which side attacks next -- never
 * what happens next. The phone asks every 2 seconds.
 *
 * Live matches are also hidden from the public database key (row-level
 * security only shows scheduled and completed matches), so nobody can read
 * the result early. (chat 39)
 *
 * Finished matches return everything: all moments, stats, and both clubs'
 * league positions (ordered by position) once the table has been updated.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { SECONDS_PER_MINUTE } from '../../../lib/playMatch'

const GOAL_TYPES = ['goal', 'own_goal', 'penalty_goal']

interface Ev {
  minute: number
  type: string
  team: 'home' | 'away' | null
  player: string | null
  commentary: string
}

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

    const id = new URL(request.url).searchParams.get('id') ?? ''
    if (!id) {
      return NextResponse.json({ ok: false, error: 'No match was given.' }, { status: 400 })
    }

    const { data: m, error: matchErr } = await supabaseAdmin
      .from('matches')
      .select(
        'id, round, match_date, status, home_club_id, away_club_id, home_score, away_score, commentary, match_stats, full_time_at, league_id',
      )
      .eq('id', id)
      .maybeSingle()

    if (matchErr) throw new Error(`Could not load the match: ${matchErr.message}`)
    if (!m) {
      return NextResponse.json({ ok: false, error: 'That match does not exist.' }, { status: 404 })
    }

    const { data: clubs } = await supabaseAdmin
      .from('clubs')
      .select('id, name, home_kit_color, away_kit_color')
      .in('id', [m.home_club_id, m.away_club_id])

    const home = (clubs ?? []).find((c) => c.id === m.home_club_id)
    const away = (clubs ?? []).find((c) => c.id === m.away_club_id)

    const now = Date.now()
    const msPerMinute = SECONDS_PER_MINUTE * 1000
    const kickoff = m.match_date ? new Date(m.match_date).getTime() : NaN
    const fullTime = m.full_time_at ? new Date(m.full_time_at).getTime() : NaN
    const all = (Array.isArray(m.commentary) ? m.commentary : []) as Ev[]

    const phase =
      m.status === 'completed'
        ? 'finished'
        : m.status === 'live'
          ? Number.isFinite(fullTime) && now < fullTime
            ? 'live'
            : 'finished'
          : 'upcoming'

    let events: Ev[] = []
    let score: { home: number; away: number } | null = null
    let next: { team: 'home' | 'away' | null; at: number } | null = null

    if (phase === 'live') {
      const minute = Number.isFinite(kickoff) ? Math.floor((now - kickoff) / msPerMinute) : 0
      events = all.filter((e) => Number(e.minute) <= minute)
      const upcoming = all.find((e) => Number(e.minute) > minute)
      // only WHO attacks next and WHEN -- never what happens
      if (upcoming && Number.isFinite(kickoff)) {
        next = { team: upcoming.team, at: kickoff + Number(upcoming.minute) * msPerMinute }
      }
      const goals = events.filter((e) => GOAL_TYPES.includes(e.type))
      score = {
        home: goals.filter((e) => e.team === 'home').length,
        away: goals.filter((e) => e.team === 'away').length,
      }
    } else if (phase === 'finished') {
      events = all
      score = { home: m.home_score ?? 0, away: m.away_score ?? 0 }
    }

    // both clubs' league positions, once the table has this result in it
    let places: { id: string; name: string; pos: number; pts: number }[] = []
    if (m.status === 'completed' && m.league_id) {
      const { data: rows } = await supabaseAdmin
        .from('league_clubs')
        .select('club_id, points, goals_for, goals_against')
        .eq('league_id', m.league_id)
      const { data: named } = await supabaseAdmin
        .from('clubs')
        .select('id, name')
        .in('id', (rows ?? []).map((r) => r.club_id))
      const nameOf = new Map((named ?? []).map((c) => [c.id as string, c.name as string]))
      const sorted = [...(rows ?? [])].sort((x, y) => {
        if ((y.points ?? 0) !== (x.points ?? 0)) return (y.points ?? 0) - (x.points ?? 0)
        const xg = (x.goals_for ?? 0) - (x.goals_against ?? 0)
        const yg = (y.goals_for ?? 0) - (y.goals_against ?? 0)
        if (yg !== xg) return yg - xg
        if ((y.goals_for ?? 0) !== (x.goals_for ?? 0)) return (y.goals_for ?? 0) - (x.goals_for ?? 0)
        return (nameOf.get(x.club_id) ?? '').localeCompare(nameOf.get(y.club_id) ?? '')
      })
      places = sorted
        .map((r, i) => ({
          id: r.club_id as string,
          name: nameOf.get(r.club_id) ?? 'Unknown club',
          pos: i + 1,
          pts: r.points ?? 0,
        }))
        .filter((p) => p.id === m.home_club_id || p.id === m.away_club_id)
      // already in position order: the higher-placed club comes first
    }

    return NextResponse.json({
      ok: true,
      serverNow: now,
      phase,
      match: {
        id: m.id,
        round: m.round,
        kickoff: m.match_date,
        status: m.status,
        fullTimeAt: m.full_time_at ?? null,
        homeId: m.home_club_id,
        awayId: m.away_club_id,
        homeName: home?.name ?? 'Unknown club',
        awayName: away?.name ?? 'Unknown club',
        homeKit: home?.home_kit_color ?? '#1F7A4D',
        awayKit: away?.away_kit_color ?? '#EDE7D9',
      },
      msPerMinute,
      events,
      score,
      next,
      stats: phase === 'finished' ? m.match_stats ?? null : null,
      places,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not load the match.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
