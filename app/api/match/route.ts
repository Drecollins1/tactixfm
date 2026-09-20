/**
 * Tactix FM — One match  (/api/match)
 *
 * GET  ?id=...                 what has happened by now
 * POST { id, action, ... }     a manager's changes during the match
 *        action: 'pause'   ask for a pause at the next stoppage
 *                'sub'     playerOff, playerOn (only while paused)
 *                'tactic'  tactic (only while paused)
 *                'done'    finished making changes
 *
 * The server is the only place that knows a live match's future: GET hands
 * out only the moments whose time has come, plus which side attacks next --
 * never what happens. Live matches are also hidden from the public database
 * key (migration 008).
 *
 * Every GET also moves the match on when it needs to: it starts a pause once
 * play reaches a stoppage someone asked for, and resumes play (replaying the
 * rest of the match with the new tactics and players) when the pause ends.
 * That way the match keeps moving even if nobody is looking. (chat 39)
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { SECONDS_PER_MINUTE } from '../../../lib/playMatch'
import {
  MAX_PAUSES, MAX_SUBS, PAUSE_SECONDS,
  minuteNow, stoppageFrom, resumeAfterPause, type MatchRow,
} from '../../../lib/liveMatch'
import type { MatchEvent } from '../../../lib/engine/types'
import { FORMATIONS as SHAPES, DEFAULT_FORMATION } from '../../../lib/engine/match-engine'
import { awayKitAgainst } from '../../../lib/kits'

export const maxDuration = 30

const GOAL_TYPES = ['goal', 'own_goal', 'penalty_goal']

const MESSAGES: Record<string, string> = {
  NO_CLUB: 'You have not claimed a club yet.',
  NO_MATCH: 'That match does not exist.',
  NOT_LIVE: 'That match is not being played.',
  NOT_YOUR_MATCH: 'That is not one of your matches.',
  NO_PAUSES_LEFT: `You have used all ${MAX_PAUSES} of your pauses.`,
  NOT_PAUSED: 'Play has already restarted.',
  HALF_TIME_GONE: 'Half time has already gone.',
  NO_SUBS_LEFT: `You have used all ${MAX_SUBS} substitutions.`,
  NOT_YOURS: 'That player is not in your squad.',
  NOT_ON_PITCH: 'That player is not on the pitch.',
  ALREADY_ON: 'That player is already on the pitch.',
  ALREADY_USED: 'That player has already been substituted.',
  NOT_A_SUBSTITUTE: 'Only your 7 substitutes can come on.',
  INJURED: 'That player is injured and cannot come on.',
  NEED_ONE_KEEPER: 'You must keep exactly one goalkeeper on the pitch.',
}

const friendly = (message: string) => {
  for (const [code, text] of Object.entries(MESSAGES)) {
    if (message.includes(code)) return text
  }
  return `Something went wrong: ${message}`
}

async function managerFrom(request: Request) {
  const header = request.headers.get('authorization') ?? ''
  const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
  if (!token) return { error: 'You are not signed in.', status: 401 as const }
  const { data, error } = await supabaseAdmin.auth.getUser(token)
  if (error || !data?.user) {
    return { error: 'Your session has expired. Sign in again.', status: 401 as const }
  }
  return { managerId: data.user.id }
}

const FIELDS =
  'id, round, match_date, status, home_club_id, away_club_id, home_score, away_score, ' +
  'commentary, match_stats, full_time_at, started_at, league_id, engine_state, ' +
  'paused_until, pause_started_at, pause_minute, pause_requests, subs_used, ready, lineup_before, ' +
  'home_formation, away_formation, home_tactic, away_tactic'

async function readMatch(id: string) {
  const { data, error } = await supabaseAdmin.from('matches').select(FIELDS).eq('id', id).maybeSingle()
  if (error) throw new Error(`Could not load the match: ${error.message}`)
  return data as (MatchRow & Record<string, unknown>) | null
}

/**
 * Keep a live match moving: start a pause that is due, or resume play when a
 * pause is over. Returns the match as it now stands.
 */
async function advance(m: MatchRow & Record<string, unknown>) {
  if (m.status !== 'live') return m

  const now = Date.now()
  const pausedUntil = m.paused_until ? new Date(m.paused_until).getTime() : 0

  // 1. a pause that has finished (or that both managers have finished with)
  if (pausedUntil > 0) {
    const ready = (m.ready ?? {}) as Record<string, boolean>
    const asked = ((m.pause_requests as Record<string, unknown>)?.sides ?? {}) as Record<string, boolean>
    const everyoneDone =
      Object.keys(asked).length > 0 && Object.keys(asked).every((side) => ready[side])

    if (now >= pausedUntil || everyoneDone) {
      const announce = ((m.pause_requests as Record<string, unknown>)?.announce ?? []) as MatchEvent[]
      const pausedMs = Math.max(0, Math.min(now, pausedUntil) - (Number(m.pause_started_at) || now))
      await resumeAfterPause(m, announce, pausedMs)
      return (await readMatch(m.id))!
    }
    return m
  }

  // 2. somebody asked for a pause: start it at the stoppage chosen when they
  // asked. The minute was fixed then, so it cannot be missed between checks.
  const requests = (m.pause_requests ?? {}) as Record<string, unknown>
  const waiting = (requests.waiting ?? {}) as Record<string, boolean>
  if (Object.keys(waiting).length > 0) {
    const minute = minuteNow(m, now)
    const at = Number(requests.stopAt)
    const target = Number.isFinite(at) ? at : Number(stoppageFrom(m, minute)?.minute ?? NaN)

    if (Number.isFinite(target) && target <= minute) {
      await supabaseAdmin.rpc('pause_now', {
        p_match: m.id,
        p_minute: target,
        p_seconds: PAUSE_SECONDS,
      })
      return (await readMatch(m.id))!
    }
  }

  return m
}

export async function GET(request: Request) {
  try {
    const who = await managerFrom(request)
    if ('error' in who) {
      return NextResponse.json({ ok: false, error: who.error }, { status: who.status })
    }

    const id = new URL(request.url).searchParams.get('id') ?? ''
    if (!id) return NextResponse.json({ ok: false, error: 'No match was given.' }, { status: 400 })

    let m = await readMatch(id)
    if (!m) return NextResponse.json({ ok: false, error: MESSAGES.NO_MATCH }, { status: 404 })

    m = await advance(m)

    const { data: clubs } = await supabaseAdmin
      .from('clubs')
      .select('id, name, home_kit_color, away_kit_color, claimed_by, selected_tactic, selected_formation')
      .in('id', [m.home_club_id, m.away_club_id])

    const home = (clubs ?? []).find((c) => c.id === m!.home_club_id)
    const away = (clubs ?? []).find((c) => c.id === m!.away_club_id)

    const mine: 'home' | 'away' | null =
      home?.claimed_by === who.managerId ? 'home' : away?.claimed_by === who.managerId ? 'away' : null

    const now = Date.now()
    const msPerMinute = SECONDS_PER_MINUTE * 1000
    const kickoff = m.match_date ? new Date(m.match_date).getTime() : NaN
    const fullTime = m.full_time_at ? new Date(m.full_time_at).getTime() : NaN
    const all = (Array.isArray(m.commentary) ? m.commentary : []) as MatchEvent[]

    const phase =
      m.status === 'completed'
        ? 'finished'
        : m.status === 'live'
          ? Number.isFinite(fullTime) && now < fullTime
            ? 'live'
            : 'finished'
          : 'upcoming'

    let events: MatchEvent[] = []
    let liveMinute: number | null = null
    let score: { home: number; away: number } | null = null
    let next: { team: 'home' | 'away' | null; at: number } | null = null
    let control: Record<string, unknown> | null = null

    if (phase === 'live') {
      liveMinute = minuteNow(m, now)
      const minute = liveMinute
      events = all.filter((e) => Number(e.minute) <= minute)
      const upcoming = all.find((e) => Number(e.minute) > minute)
      if (upcoming && Number.isFinite(kickoff)) {
        // only WHO attacks next and WHEN -- never what happens
        next = { team: upcoming.team, at: now + (Number(upcoming.minute) - minute) * msPerMinute }
      }
      const goals = events.filter((e) => GOAL_TYPES.includes(e.type))
      score = {
        home: goals.filter((e) => e.team === 'home').length,
        away: goals.filter((e) => e.team === 'away').length,
      }

      const pausedUntil = m.paused_until ? new Date(m.paused_until).getTime() : 0
      const requests = (m.pause_requests ?? {}) as Record<string, unknown>
      const asked = (requests.sides ?? {}) as Record<string, boolean>
      const waitingNow = (requests.waiting ?? {}) as Record<string, boolean>
      const used = (requests.used ?? {}) as Record<string, number>

      control = {
        mine,
        minute,
        paused: pausedUntil > now,
        pausedUntil: pausedUntil > now ? pausedUntil : null,
        pauseMinute: m.pause_minute,
        pausedSides: pausedUntil > now ? asked : {},
        waiting: waitingNow,
        stopAt: Number.isFinite(Number(requests.stopAt)) ? Number(requests.stopAt) : null,
        // What is being played RIGHT NOW. A shape or tactic picked during a
        // match is stored on the MATCH, so it lasts until the whistle and no
        // longer (chat 41). The club's standing choice shows when nothing has
        // been changed today.
        tactic:
          (mine === 'home'
            ? m.home_tactic ?? home?.selected_tactic
            : m.away_tactic ?? away?.selected_tactic) ?? 'balanced',
        formation:
          (mine === 'home'
            ? m.home_formation ?? home?.selected_formation
            : m.away_formation ?? away?.selected_formation) ?? DEFAULT_FORMATION,
        formations: Object.keys(SHAPES),
        shapes: Object.fromEntries(Object.entries(SHAPES).map(([k, v]) => [k, v.shape])),
        ready: m.ready ?? {},
        pausesLeft: mine ? MAX_PAUSES - (used[mine] ?? 0) : 0,
        // a team talk already booked for the whistle (chat 41)
        halfTimeBooked: Boolean(
          mine && ((requests.freeSides ?? {}) as Record<string, boolean>)[mine],
        ),
        subsLeft: mine ? MAX_SUBS - ((m.subs_used ?? {})[mine] ?? 0) : 0,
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
        .eq('league_id', m.league_id as string)
      const { data: named } = await supabaseAdmin
        .from('clubs')
        .select('id, name')
        .in('id', (rows ?? []).map((r) => r.club_id))
      const nameOf = new Map((named ?? []).map((c) => [c.id as string, c.name as string]))
      places = [...(rows ?? [])]
        .sort((x, y) => {
          if ((y.points ?? 0) !== (x.points ?? 0)) return (y.points ?? 0) - (x.points ?? 0)
          const xg = (x.goals_for ?? 0) - (x.goals_against ?? 0)
          const yg = (y.goals_for ?? 0) - (y.goals_against ?? 0)
          if (yg !== xg) return yg - xg
          if ((y.goals_for ?? 0) !== (x.goals_for ?? 0)) return (y.goals_for ?? 0) - (x.goals_for ?? 0)
          return (nameOf.get(x.club_id) ?? '').localeCompare(nameOf.get(y.club_id) ?? '')
        })
        .map((r, i) => ({
          id: r.club_id as string,
          name: nameOf.get(r.club_id) ?? 'Unknown club',
          pos: i + 1,
          pts: r.points ?? 0,
        }))
        .filter((p) => p.id === m!.home_club_id || p.id === m!.away_club_id)
    }

    // the manager's own squad, for the changes panel
    let squad: unknown[] = []
    if (phase === 'live' && mine) {
      const clubId = mine === 'home' ? m.home_club_id : m.away_club_id
      const { data } = await supabaseAdmin
        .from('players')
        // freshness comes too: at a stoppage the question is who has legs left
        // (chat 41, from Dare's test -- he could not tell who to take off)
        .select('id, name, position, overall_rating, squad_role, freshness, injured_for')
        .eq('club_id', clubId)
        .in('squad_role', ['Starting XI', 'Bench', 'Used'])
        .order('overall_rating', { ascending: false })
      squad = data ?? []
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
        // when the engine actually played it: the page's ball timing uses this
        startedAt: m.started_at ?? null,
        homeId: m.home_club_id,
        awayId: m.away_club_id,
        homeName: home?.name ?? 'Unknown club',
        awayName: away?.name ?? 'Unknown club',
        // The visiting side changes if the two kits are too close to tell
        // apart, exactly as in real football (chat 41: Da Newbreed's home blue
        // and BamiTa's away blue were the same #0000ff, so the pitch showed 22
        // identical dots). The home side never changes.
        homeKit: home?.home_kit_color ?? '#1F7A4D',
        awayKit: awayKitAgainst(
          home?.home_kit_color ?? '#1F7A4D',
          away?.away_kit_color,
          away?.home_kit_color,
        ),
        // the pitch draws each side in its own shape
        homeShape: (SHAPES[m.home_formation ?? home?.selected_formation ?? ''] ?? SHAPES[DEFAULT_FORMATION]).shape,
        awayShape: (SHAPES[m.away_formation ?? away?.selected_formation ?? ''] ?? SHAPES[DEFAULT_FORMATION]).shape,
      },
      msPerMinute,
      // the server's own match minute: the page shows this rather than
      // counting for itself, so the clock can never run ahead of the
      // moments -- or past a pause
      liveMinute,
      events,
      score,
      next,
      control,
      squad,
      stats: phase === 'finished' ? m.match_stats ?? null : null,
      places,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not load the match.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}

export async function POST(request: Request) {
  try {
    const who = await managerFrom(request)
    if ('error' in who) {
      return NextResponse.json({ ok: false, error: who.error }, { status: who.status })
    }

    const body = await request.json().catch(() => null)
    const id = String(body?.id ?? '')
    const action = String(body?.action ?? '')

    if (!id || !action) {
      return NextResponse.json({ ok: false, error: 'That request was incomplete.' }, { status: 400 })
    }

    if (action === 'pause') {
      const { data, error } = await supabaseAdmin.rpc('request_pause', {
        p_manager: who.managerId,
        p_match: id,
      })
      if (error) {
        return NextResponse.json({ ok: false, error: friendly(error.message) }, { status: 400 })
      }

      // Fix WHICH stoppage this pause happens at, right now. Without this the
      // next stoppage can slip past between one check and the next, and the
      // pause never starts at all.
      const result = (data ?? {}) as Record<string, unknown>
      if (result.waiting) {
        const m = await readMatch(id)
        if (m) {
          const requests = (m.pause_requests ?? {}) as Record<string, unknown>
          if (!Number.isFinite(Number(requests.stopAt))) {
            const minute = minuteNow(m)
            const stop = stoppageFrom(m, minute)
            // the next stoppage from here; if there is none left, pause at once
            const stopAt = stop ? Number(stop.minute) : minute
            await supabaseAdmin
              .from('matches')
              .update({ pause_requests: { ...requests, stopAt } })
              .eq('id', id)
          }
        }
      }

      return NextResponse.json({ ok: true, result: data })
    }

    /**
     * A TEAM TALK AT HALF TIME (chat 41, Ola's decision: free, "since it is
     * half time").
     *
     * It uses the ordinary pause machinery, with two differences: the break is
     * booked for the half-time whistle rather than the next stoppage, and the
     * side is written into pause_requests.freeSides so pause_now does not
     * charge it against the three pauses.
     *
     * Worst case it adds the same 30 seconds a pause does, and the match itself
     * is untouched: still 90 minutes plus stoppage, same result.
     *
     * Known edge: if the other manager asks for an ordinary pause first, that
     * stoppage comes sooner and the break happens there instead. The talk still
     * costs nothing; it just arrives early.
     */
    if (action === 'halftime') {
      const m = await readMatch(id)
      if (!m) return NextResponse.json({ ok: false, error: MESSAGES.NO_MATCH }, { status: 404 })
      if (m.status !== 'live') {
        return NextResponse.json({ ok: false, error: MESSAGES.NOT_LIVE }, { status: 400 })
      }

      const events = (Array.isArray(m.commentary) ? m.commentary : []) as MatchEvent[]
      const whistle = events.find((e) => e.type === 'half_time')
      if (!whistle || Number(whistle.minute) <= minuteNow(m)) {
        return NextResponse.json({ ok: false, error: MESSAGES.HALF_TIME_GONE }, { status: 400 })
      }

      const { data, error } = await supabaseAdmin.rpc('request_pause', {
        p_manager: who.managerId,
        p_match: id,
        p_free: true,
      })
      if (error) {
        return NextResponse.json({ ok: false, error: friendly(error.message) }, { status: 400 })
      }

      // book it for the whistle. Read the row back first: request_pause has
      // just rewritten pause_requests.
      const after = await readMatch(id)
      if (after) {
        const requests = (after.pause_requests ?? {}) as Record<string, unknown>
        await supabaseAdmin
          .from('matches')
          .update({ pause_requests: { ...requests, stopAt: Number(whistle.minute) } })
          .eq('id', id)
      }

      return NextResponse.json({ ok: true, result: data })
    }

    if (action === 'done') {
      const { error } = await supabaseAdmin.rpc('pause_done', {
        p_manager: who.managerId,
        p_match: id,
      })
      if (error) {
        return NextResponse.json({ ok: false, error: friendly(error.message) }, { status: 400 })
      }
      return NextResponse.json({ ok: true })
    }

    if (action === 'sub' || action === 'tactic' || action === 'formation') {
      // A tactic change needs no pause: it is allowed at any moment and takes
      // effect at the next stoppage. Only substitutions need the ball out of
      // play. (chat 39, after Ola's test)
      const m = await readMatch(id)
      if (!m) return NextResponse.json({ ok: false, error: MESSAGES.NO_MATCH }, { status: 404 })

      const { data: club } = await supabaseAdmin
        .from('clubs')
        .select('id, name')
        .eq('claimed_by', who.managerId)
        .maybeSingle()

      if (!club) return NextResponse.json({ ok: false, error: MESSAGES.NO_CLUB }, { status: 400 })

      const side =
        m.home_club_id === club.id ? 'home' : m.away_club_id === club.id ? 'away' : null
      if (!side) {
        return NextResponse.json({ ok: false, error: MESSAGES.NOT_YOUR_MATCH }, { status: 403 })
      }

      const pausedUntil = m.paused_until ? new Date(m.paused_until).getTime() : 0
      if (action === 'sub' && pausedUntil <= Date.now()) {
        return NextResponse.json({ ok: false, error: MESSAGES.NOT_PAUSED }, { status: 400 })
      }

      let line: string
      if (action === 'formation') {
        const formation = String(body?.formation ?? '')
        if (!SHAPES[formation]) {
          return NextResponse.json(
            { ok: false, error: 'That is not a formation you can play.' },
            { status: 400 },
          )
        }

        // Mid-match the side is whatever is on the pitch. A manager cannot
        // conjure a fourth defender, so a shape that does not fit is ALLOWED:
        // the engine simply rates the thin line on fewer players. The page
        // warns what it costs. (Ola's rule: advise, do not block.)
        //
        // THIS MATCH ONLY (chat 41, Ola's decision). It used to be written to
        // the club, which made a reaction in the 70th minute the club's
        // permanent formation. Worse, combined with the rule just above, the
        // club was left set to a shape its own eleven did not fit -- and the
        // squad page then refused every swap, including a keeper for a keeper,
        // because it judged the whole side rather than the change. Da Newbreed
        // FC and Kaduna Kings were both found in that state.
        const { error } = await supabaseAdmin
          .from('matches')
          .update(side === 'home' ? { home_formation: formation } : { away_formation: formation })
          .eq('id', id)
        if (error) throw new Error(`Could not change formation: ${error.message}`)
        line = formation
      } else if (action === 'sub') {
        const { data, error } = await supabaseAdmin.rpc('make_sub', {
          p_manager: who.managerId,
          p_match: id,
          p_off: String(body?.playerOff ?? ''),
          p_on: String(body?.playerOn ?? ''),
        })
        if (error) {
          return NextResponse.json({ ok: false, error: friendly(error.message) }, { status: 400 })
        }
        const r = data as { on: string; off: string }
        line = `${r.on} on for ${r.off}`
      } else {
        const tactic = String(body?.tactic ?? '')
        if (!['attacking', 'balanced', 'defensive', 'counter'].includes(tactic)) {
          return NextResponse.json(
            { ok: false, error: 'That is not a tactic you can play.' },
            { status: 400 },
          )
        }
        // THIS MATCH ONLY, the same as the shape above (chat 41). Switching to
        // counter to hold a lead should not quietly become how the club plays
        // every week; the standing tactic lives on the squad page.
        const { error } = await supabaseAdmin
          .from('matches')
          .update(side === 'home' ? { home_tactic: tactic } : { away_tactic: tactic })
          .eq('id', id)
        if (error) throw new Error(`Could not change tactic: ${error.message}`)
        line = `${tactic}`
      }

      // Announced INSIDE the database, in one step: two changes in a row can
      // never overwrite each other. The other manager sees it straight away.
      const { error: sayErr } = await supabaseAdmin.rpc('announce_change', {
        p_manager: who.managerId,
        p_match: id,
        p_kind: action === 'sub' ? 'substitution' : 'tactic',
        p_text:
          action === 'sub'
            ? `${club.name} — ${line}`
            : action === 'formation'
              ? `${club.name} switch to ${line}`
              : `${club.name} switch to ${line}`,
      })

      if (sayErr) {
        return NextResponse.json({ ok: false, error: friendly(sayErr.message) }, { status: 400 })
      }

      // A tactic change outside a pause: play the rest of the match with it,
      // from the next stoppage, exactly as a pause would.
      if ((action === 'tactic' || action === 'formation') && pausedUntil <= Date.now()) {
        const fresh = await readMatch(id)
        if (fresh && fresh.status === 'live') {
          const minute = minuteNow(fresh)
          const stop = stoppageFrom(fresh, minute)
          const from = stop ? Number(stop.minute) : minute
          await supabaseAdmin
            .from('matches')
            .update({ pause_minute: from })
            .eq('id', id)
          const again = await readMatch(id)
          if (again) {
            await resumeAfterPause(again, [], 0)
          }
        }
      }

      return NextResponse.json({ ok: true, line })
    }

    return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not make that change.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
