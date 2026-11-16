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
 *
 * PLAYED AS THE CLOCK RUNS (chat 42): for a match kicked off after the
 * change, every GET plays the minutes the clock has reached (keepMoving in
 * lib/liveMatch.ts), a change during play is announced with announce_live
 * and simply applies from the next minute (Ola: "A"), and nothing is ever
 * replayed. Matches kicked off before the change finish the old way.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { SECONDS_PER_MINUTE } from '../../../lib/playMatch'
import {
  MAX_PAUSES, MAX_SUBS,
  minuteNow, stoppageFrom, resumeAfterPause, type MatchRow, type Orders,
  keepMoving, isLiveEngine, nextHint,
} from '../../../lib/liveMatch'
import type { MatchEvent } from '../../../lib/engine/types'
import { FORMATIONS as SHAPES, DEFAULT_FORMATION } from '../../../lib/engine/match-engine'
import { shapeFor, TEMPLATES } from '../../../lib/lineup'
import {
  arrange as arrangeXi, checkArrangement, ordersFor, effectiveRating,
  type Man as ArrangeMan,
} from '../../../lib/arrangeXi'
import { LABEL, allows, isInstruction, keptAfterMove, type Instruction } from '../../../lib/instructions'
import { awayKitAgainst } from '../../../lib/kits'
import { stage2Pilot } from '../../../lib/stage2Pilot'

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
  /**
   * 089 and 091 both refuse, and until now neither had a sentence here --
   * so a manager trying to bring back a man who had been sent off was told
   * "Something went wrong: ... SENT_OFF", which is the database talking to
   * itself in front of him.
   */
  SENT_OFF: 'That player has been sent off and takes no further part.',
  SUSPENDED: 'That player is suspended and cannot play.',
}

const friendly = (message: string) => {
  /**
   * A SUSPENSION SAYS WHO AND FOR HOW LONG, and that detail is the whole
   * point of it (chat 94). The table below would answer with one flat
   * sentence and throw the count away, so a refusal that carries its own
   * words is passed through as it stands.
   */
  const detailed = /SUSPENDED: (.+)$/.exec(message)
  if (detailed) return `${detailed[1].trim().replace(/.$/, '')}.`
  for (const [code, text] of Object.entries(MESSAGES)) {
    if (message.includes(code)) return text
  }
  return `Something went wrong: ${message}`
}

/**
 * THE TWO MEN THIS REQUEST NAMES, when both of them are the club's.
 *
 * Their roles say whether the asked-for OUTCOME is in place: the man going
 * off out of the eleven and used, the man coming on in it. That is a
 * necessary condition for this substitution having been made, and -- the
 * whole point of the function below -- nowhere near a sufficient one.
 *
 * AND WHETHER THEIR NAMES MEAN THEM. An announcement is given no player
 * identifier: the route calls it with a manager, a match, a kind and a line
 * of text, and 011 records 'player' as null. So the only evidence of a pair
 * is two NAMES, and two names are evidence of nothing if the club has two
 * men carrying one of them. That is not hypothetical here -- lib/engine/
 * types.ts carries an id on an event precisely because a goal once landed on
 * "a replacement player who happened to be another S. Adjei".
 *
 * So the club is asked whether each name belongs to one man. Either name
 * shared, and the line cannot identify this pair, whoever else it fits.
 */
async function theTwoMen(clubId: string, off: string, on: string) {
  if (!off || !on || off === on) return null
  const { data } = await supabaseAdmin
    .from('players')
    .select('id, name, squad_role')
    .eq('club_id', clubId)
    .in('id', [off, on])
  const went = (data ?? []).find((p) => String(p.id) === off)
  const came = (data ?? []).find((p) => String(p.id) === on)
  if (!went || !came) return null

  const { data: sharing } = await supabaseAdmin
    .from('players')
    .select('id, name')
    .eq('club_id', clubId)
    .in('name', [String(went.name), String(came.name)])
  const carrying = (name: string) =>
    (sharing ?? []).filter((p) => String(p.name) === name).length

  return {
    went: String(went.name),
    came: String(came.name),
    outcomeInPlace: went.squad_role === 'Used' && came.squad_role === 'Starting XI',
    namesMeanThem: carrying(String(went.name)) === 1 && carrying(String(came.name)) === 1,
  }
}

/**
 * DID THIS MATCH RECORD THAT EXACT SUBSTITUTION? (16 November 2026)
 *
 * STATE DOES NOT IDENTIFY A PAIR, and the first version of this fix read as
 * though it did. A off for B, then C off for D, leaves A used and D on the
 * pitch -- so "A for D" finds the outcome of a substitution that never
 * happened, and so does "A for E" for any man who started the match. Both
 * would have been reported back as made.
 *
 * The pairing is stored in exactly one place: the line the announcement
 * writes, `<club> — <on> on for <off>`, into the commentary and into the
 * engine's own record (save_advance rewrites commentary from engine_state,
 * which is why 079 writes its own notification to both). subs_used is a
 * count, lineup_before is the eleven at kickoff, and the players carry no
 * history -- none of them can say who came on for whom.
 *
 * So this asks the record, for the whole line in order, which "A for D"
 * cannot match. It FAILS CLOSED: no line, no claim. The caller then
 * describes the state instead of asserting a substitution.
 *
 * THE LINE IS NAMES, NOT MEN. It carries no identifier -- see theTwoMen
 * above -- so a club with two men of one name cannot be read from it at all,
 * and the caller does not ask: it declines first. That costs a manager
 * nothing. Not recognising a repeat means an accurate refusal of a change
 * make_sub has already refused.
 */
function announcedInThisMatch(m: MatchRow & Record<string, unknown>, said: string) {
  const says = (e: unknown) =>
    String((e as { commentary?: unknown } | null)?.commentary ?? '').includes(said)
  const told = (Array.isArray(m.commentary) ? m.commentary : []) as unknown[]
  if (told.some(says)) return true
  const state = m.engine_state as { events?: unknown } | null
  return Array.isArray(state?.events) ? (state.events as unknown[]).some(says) : false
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
  'home_formation, away_formation, home_tactic, away_tactic, home_orders, away_orders, ' +
  // the changes confirmed and not yet made: advanceLive needs them to know
  // there is anything to empty at a stoppage (chat 92)
  'home_queue, away_queue'

async function readMatch(id: string) {
  const { data, error } = await supabaseAdmin.from('matches').select(FIELDS).eq('id', id).maybeSingle()
  if (error) throw new Error(`Could not load the match: ${error.message}`)
  return data as (MatchRow & Record<string, unknown>) | null
}

/**
 * Keep a live match moving (chat 42: the work now lives in keepMoving, shared
 * with the scheduler). Twice at most: a pause ending, then the minutes after.
 */
async function advance(m: MatchRow & Record<string, unknown>) {
  for (let i = 0; i < 2; i++) {
    if (!(await keepMoving(m))) break
    m = (await readMatch(m.id))!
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
      if (isLiveEngine(m)) {
        // the future does not exist: a guess for the ball, nothing more (chat 42)
        next = nextHint(m, minute, now)
      } else if (upcoming && Number.isFinite(kickoff)) {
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
        /**
         * The club's STANDING choice, sent beside the match's one so the
         * screen can say which is which (chat 92). A shape picked during a
         * match lives on the match and is gone at full time; this is the
         * one the squad page holds, and it does not move.
         */
        savedFormation:
          (mine === 'home' ? home?.selected_formation : away?.selected_formation) ?? null,
        /**
         * CHANGES CONFIRMED AND NOT YET MADE (chat 92). It comes from the
         * match row, so a refresh, a second device or a reconnection all
         * see the same list -- which a plan living in the page never did.
         */
        queue: ((mine === 'home' ? m.home_queue : m.away_queue) ?? {}) as unknown,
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

    /**
     * THE STAGE 2 PILOT, and it runs LAST on purpose.
     *
     * `events` has already been cut down to the minutes this viewer is
     * allowed to see -- for a live match that is the filter above, which
     * is the whole reason migration 008 exists. Attaching accounts here,
     * after that, means a future event is not in the array to decorate
     * and no coordinate for it can go out early.
     *
     * Four gates, all server-side: the authorised manager, the named
     * fixture, an explicit ?stage2=1, and every revealed event actually
     * having an account. Any one of them says no and this is the same
     * response it has always been.
     */
    const pilot = stage2Pilot({
      engineState: m.engine_state,
      revealed: events,
      live: phase === 'live',
    })
    events = pilot.events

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
        .select('id, name, position, overall_rating, squad_role, freshness, injured_for, plays, push, instruction')
        .eq('club_id', clubId)
        .in('squad_role', ['Starting XI', 'Bench', 'Used'])
        .order('overall_rating', { ascending: false })
      // what each man is doing IN THIS MATCH: his standing setting, with any
      // order given during the match laid on top (chat 41)
      const orders = ((mine === 'home' ? m.home_orders : m.away_orders) ?? {}) as Orders
      squad = (data ?? []).map((p) => {
        const o = orders[String(p.id)]
        return {
          ...p,
          plays: o && 'plays' in o ? o.plays ?? null : p.plays ?? null,
          push: o && typeof o.push === 'number' ? o.push : p.push ?? 0,
          // the order wins over his standing setting, and he keeps it only
          // where he is actually playing (chat 95)
          instruction: keptAfterMove(
            o && 'instruction' in o ? o.instruction : p.instruction,
            ((o && 'plays' in o ? o.plays : p.plays) ?? p.position) as string,
          ),
        }
      })
    }

    /**
     * WHAT THE ENGINE IS ACTUALLY PLAYING (chat 92).
     *
     * `control.formation` is the stored pick. This is shapeFor's answer for
     * the eleven as it stands, which is what teamFor hands the engine --
     * and before phase 1 those two could differ without anything saying so,
     * which is the whole complaint. They should agree now; sending both is
     * what stops the screen ever again asserting one and meaning the other.
     *
     * It is set here rather than in the control block above because the
     * squad is read after it, and the men are the whole input.
     */
    if (control && mine) {
      const xi = (squad as { position: string; plays: string | null; squad_role: string }[])
        .filter((p) => p.squad_role === 'Starting XI')
      control.playingNow = shapeFor(
        xi.map((p) => ({ position: p.position, plays: p.plays })),
        (control.formation as string) ?? null,
      )
    }

    /**
     * THE ELEVEN ON EACH SIDE, by name and position (chat 44).
     *
     * The pitch used to be told only how many men were in each line --
     * {def: 4, mid: 4, fwd: 2} -- which is all the old renderer needed,
     * because it invented the football itself. Now it plays the account the
     * engine wrote, and that account names people: it says Owusu won it off
     * Diallo and slid it through to Afolabi. To draw that, the renderer has
     * to know which dot is Afolabi and that he is a left-back.
     *
     * Starting XI only, and nothing but a name and a slot: no ratings, no
     * freshness, nothing a manager could read off an opponent he is not
     * entitled to see.
     */
    const { data: onPitch } = await supabaseAdmin
      .from('players')
      .select('club_id, name, position, plays')
      .in('club_id', [m.home_club_id, m.away_club_id])
      .eq('squad_role', 'Starting XI')

    const lineupOf = (clubId: unknown) =>
      (onPitch ?? [])
        .filter((p) => p.club_id === clubId)
        .map((p) => ({
          name: p.name as string,
          position: ((p.plays as string | null) ?? p.position) as string,
        }))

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
        // what each side was told to do, so the pitch can SHOW the tactic and
        // not merely apply it (chat 43). The in-match choice wins over the
        // club's standing one, exactly as the engine reads it.
        homeTactic: m.home_tactic ?? home?.selected_tactic ?? 'balanced',
        awayTactic: m.away_tactic ?? away?.selected_tactic ?? 'balanced',
        // who is actually on the pitch, so the renderer can draw the account
        // the engine wrote rather than eleven anonymous dots (chat 44)
        homeLineup: lineupOf(m.home_club_id),
        awayLineup: lineupOf(m.away_club_id),
      },
      msPerMinute,
      // the server's own match minute: the page shows this rather than
      // counting for itself, so the clock can never run ahead of the
      // moments -- or past a pause
      liveMinute,
      events,
      // the SERVER decides whether the account is played, not the URL. The
      // page obeys this, so a query parameter on its own can turn nothing on.
      stage2: pilot.stage2,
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

/** Which line each position belongs to: 0 keeper, 1 defence, 2 midfield, 3 attack. */
const LINE_OF: Record<string, number> = {
  GK: 0,
  CB: 1, LB: 1, RB: 1, LWB: 1, RWB: 1,
  CDM: 2, CM: 2, CAM: 2, LM: 2, RM: 2,
  ST: 3, CF: 3, LW: 3, RW: 3,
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
        // minute by minute (chat 42) there is no future to pick a stoppage
        // from: the pause starts at the first one that happens
        if (m && !isLiveEngine(m)) {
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
      /**
       * Before kickoff counts (051). A half lasts about three minutes of real
       * time, so a manager who opens the page after the match has started has
       * very often missed the whistle already. Waiting for kickoff is the one
       * moment that reliably comes first.
       */
      if (!['live', 'scheduled', 'in_progress'].includes(m.status as string)) {
        return NextResponse.json({ ok: false, error: MESSAGES.NOT_LIVE }, { status: 400 })
      }

      const events = (Array.isArray(m.commentary) ? m.commentary : []) as MatchEvent[]
      const whistle = events.find((e) => e.type === 'half_time')

      /**
       * NOT KICKED OFF YET (051). Nothing has been played, so there is no
       * engine to ask and no whistle to be late for -- book it and be done.
       * Handled before isLiveEngine is consulted, which answers false for a
       * match with no engine_state and would otherwise send this down the
       * path meant for the old whole-match simulation and be refused.
       */
      if (m.status !== 'live') {
        const { data, error } = await supabaseAdmin.rpc('book_half_time', {
          p_manager: who.managerId,
          p_match: id,
        })
        if (error) {
          return NextResponse.json({ ok: false, error: friendly(error.message) }, { status: 400 })
        }
        return NextResponse.json({ ok: true, result: data })
      }

      const live = isLiveEngine(m)
      // minute by minute (chat 42) the whistle is not known in advance: the
      // talk can be booked until it has blown
      if (live ? Boolean(whistle) : !whistle || Number(whistle.minute) <= minuteNow(m)) {
        return NextResponse.json({ ok: false, error: MESSAGES.HALF_TIME_GONE }, { status: 400 })
      }

      /**
       * A match played minute by minute books the whistle itself (049), in a
       * place that does not touch `waiting` -- so this can be called the
       * moment the page opens, which is the only way the engine learns about
       * it before it plays the stretch the whistle falls in.
       *
       * The older whole-match path still asks for an ordinary free pause and
       * pins it to the whistle's minute, which it knows in advance.
       */
      if (live) {
        const { data, error } = await supabaseAdmin.rpc('book_half_time', {
          p_manager: who.managerId,
          p_match: id,
        })
        if (error) {
          return NextResponse.json({ ok: false, error: friendly(error.message) }, { status: 400 })
        }
        return NextResponse.json({ ok: true, result: data })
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
      if (after && whistle) {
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

    if (action === 'sub' || action === 'tactic' || action === 'formation'
      || action === 'orders' || action === 'arrange' || action === 'queue') {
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

      /**
       * WHERE WOULD EVERYONE STAND? (chat 92)
       *
       * body: { action: 'arrange', formation }
       *
       * Read-only, and the whole point of it. Picking a shape used to write
       * a label and move nobody, so the eleven went on counting to the old
       * shape and the engine went on playing it -- measured at 87 of 105
       * possible changes across the fifteen human clubs. This answers "who
       * moves, and what does it cost" BEFORE anything is written, so the
       * manager confirms an arrangement rather than a word.
       *
       * It writes nothing and announces nothing: a manager may look at all
       * seven shapes and pick none.
       */
      if (action === 'arrange') {
        const formation = String(body?.formation ?? '')
        if (!TEMPLATES[formation]) {
          return NextResponse.json(
            { ok: false, error: 'That is not a formation you can play.' },
            { status: 400 },
          )
        }
        const { data: squad } = await supabaseAdmin
          .from('players')
          .select('id, name, position, plays, overall_rating, freshness')
          .eq('club_id', club.id)
          .eq('squad_role', 'Starting XI')

        const orders = ((side === 'home' ? m.home_orders : m.away_orders) ?? {}) as Orders
        const xi: ArrangeMan[] = (squad ?? []).map((p) => {
          const o = orders[String(p.id)]
          return {
            id: String(p.id),
            name: String(p.name),
            position: String(p.position),
            plays: (o && 'plays' in o ? o.plays : p.plays) ?? null,
          }
        })
        if (xi.length !== 11) {
          return NextResponse.json(
            { ok: false, error: `You have ${xi.length} men on the pitch, not eleven.` },
            { status: 400 },
          )
        }

        const rating = new Map((squad ?? []).map((p) => [String(p.id), Number(p.overall_rating ?? 0)]))
        const fresh = new Map((squad ?? []).map((p) => [String(p.id), Number(p.freshness ?? 100)]))
        const a = arrangeXi(xi, formation)

        return NextResponse.json({
          ok: true,
          formation,
          // what the side is counted as right now, which is what the engine
          // is playing this minute -- not necessarily what was last picked
          playingNow: shapeFor(
            xi.map((p) => ({ position: p.position, plays: p.plays })),
            (side === 'home' ? m.home_formation : m.away_formation) ?? null,
          ),
          placings: a.placings.map((p) => ({
            ...p,
            rating: rating.get(p.id) ?? 0,
            effective: effectiveRating(rating.get(p.id) ?? 0, p.position, p.to),
            freshness: fresh.get(p.id) ?? 100,
          })),
          moves: a.moves.map((p) => p.id),
          outOfPosition: a.outOfPosition.map((p) => p.id),
        })
      }

      /**
       * PREPARE CHANGES WHILE PLAY GOES ON (chat 92, phase 5).
       *
       * body: { action: 'queue', subs: [{ off, on, slot? }], formation? }
       *
       * It writes a list and nothing else: no player moves, no counter
       * changes, no window is spent. The engine empties it at the next
       * stoppage it writes. Sending it again replaces it, which is how
       * editing and cancelling work -- an empty list is a cancellation.
       *
       * No announcement either. What a manager is THINKING of doing is his
       * own business; the other side finds out when it happens.
       */
      if (action === 'queue') {
        const subs = Array.isArray(body?.subs) ? body.subs : []
        const clean = subs.map((x: Record<string, unknown>) => ({
          off: String(x?.off ?? ''),
          on: String(x?.on ?? ''),
          slot: x?.slot ? String(x.slot) : null,
        })).filter((x: { off: string; on: string }) => x.off && x.on)
        /**
         * Refused, not trimmed. Taking the first five of six and saying
         * nothing would leave a manager with a plan he did not make, and
         * the counter would still read true -- which is the worst kind of
         * wrong. set_sub_queue checks this against what he has already
         * made as well; this is the earlier, clearer refusal.
         */
        if (clean.length > MAX_SUBS) {
          return NextResponse.json(
            { ok: false, error: MESSAGES.NO_SUBS_LEFT },
            { status: 400 },
          )
        }
        const formation = body?.formation ? String(body.formation) : null
        if (formation && !SHAPES[formation]) {
          return NextResponse.json(
            { ok: false, error: 'That is not a formation you can play.' },
            { status: 400 },
          )
        }
        /**
         * WHERE EVERY MAN IS TO STAND, carried with the plan (chat 94).
         *
         * Stored, not worked out. This is the arrangement the manager
         * confirmed, his own two-tap swaps included, and flush_sub_queue
         * applies exactly it -- nothing re-arranges the side later from an
         * eleven that is no longer the one he was looking at.
         *
         * Sanitised only: keys and values are forced to strings and the
         * slot has to be one the game knows. Whether the arrangement is
         * legal is settled where it can be settled -- at the whistle,
         * against the eleven that is actually on the pitch by then.
         */
        const rawOrders = body?.orders as Record<string, unknown> | undefined
        const orders = rawOrders && typeof rawOrders === 'object'
          ? Object.fromEntries(
            Object.entries(rawOrders)
              .map(([k, v]) => [String(k), String(v)])
              .filter(([, slot]) => slot in LINE_OF),
          )
          : null
        const { data, error } = await supabaseAdmin.rpc('set_sub_queue', {
          p_manager: who.managerId,
          p_match: id,
          p_queue: { subs: clean, formation, orders },
        })
        if (error) {
          return NextResponse.json({ ok: false, error: friendly(error.message) }, { status: 400 })
        }
        return NextResponse.json({ ok: true, result: data, queued: clean.length })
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
        /**
         * AND STAND THE ELEVEN IN IT (chat 92, Ola: "Don't just change the
         * displayed formation label. Fix the underlying problem where I
         * select 4-5-1 but the engine continues using 4-3-3").
         *
         * The label alone never did anything. teamFor plays shapeFor(xi,
         * chosen), which honours the pick only when the men already count
         * to it, so a shape change that moved nobody changed nothing. Now
         * confirming a shape writes WHERE EVERY MAN STANDS, in the same
         * update as the shape itself, so the two can never disagree.
         *
         * `assignments` is the manager's own arrangement when he has
         * adjusted the proposal; without it the proposal is used as it
         * stands. Either way it is checked whole and refused whole -- his
         * decision: never apply a partially invalid formation.
         *
         * The orders are written to the MATCH, exactly as a per-player
         * order is, so the squad page's formation and every man's saved
         * position come back untouched at full time.
         */
        const { data: squad } = await supabaseAdmin
          .from('players')
          .select('id, name, position, plays')
          .eq('club_id', club.id)
          .eq('squad_role', 'Starting XI')

        const was = ((side === 'home' ? m.home_orders : m.away_orders) ?? {}) as Orders
        const xi: ArrangeMan[] = (squad ?? []).map((p) => {
          const o = was[String(p.id)]
          return {
            id: String(p.id),
            name: String(p.name),
            position: String(p.position),
            plays: (o && 'plays' in o ? o.plays : p.plays) ?? null,
          }
        })
        if (xi.length !== 11) {
          return NextResponse.json(
            { ok: false, error: `You have ${xi.length} men on the pitch, not eleven.` },
            { status: 400 },
          )
        }

        const given = body?.assignments as Record<string, string> | undefined
        const assignment = given && typeof given === 'object'
          ? Object.fromEntries(Object.entries(given).map(([k, v]) => [String(k), String(v)]))
          : Object.fromEntries(arrangeXi(xi, formation).placings.map((p) => [p.id, p.to]))

        const verdict = checkArrangement(xi, formation, assignment)
        if (!verdict.ok) {
          return NextResponse.json({ ok: false, error: verdict.why }, { status: 400 })
        }

        // a man in his own position carries no order at all
        const slots = ordersFor(assignment, xi)
        const orders: Orders = { ...was }
        for (const [playerId, slot] of Object.entries(slots)) {
          const keep = { ...(orders[playerId] ?? {}) }
          keep.plays = slot
          orders[playerId] = keep
        }

        const { error } = await supabaseAdmin
          .from('matches')
          .update(side === 'home'
            ? { home_formation: formation, home_orders: orders }
            : { away_formation: formation, away_orders: orders })
          .eq('id', id)
        if (error) throw new Error(`Could not change formation: ${error.message}`)

        const movedCount = xi.filter((p) => (p.plays ?? p.position) !== assignment[p.id]).length
        line = movedCount > 0 ? `${formation} (${movedCount} moved)` : formation
      } else if (action === 'orders') {
        /**
         * WHERE A MAN PLAYS AND WHAT HE IS TOLD, DURING THE MATCH (chat 41).
         *
         * body: { action: 'orders', playerId, plays?, push?, swapWith? }
         *
         * The same controls as the squad page, for this match only -- like a
         * shape or tactic changed during play, they are gone at full time and
         * the squad page's settings come back. Allowed in play; they take
         * effect from the next stoppage.
         */
        const playerId = String(body?.playerId ?? '')
        const swapWith = body?.swapWith ? String(body.swapWith) : null
        const ids = swapWith ? [playerId, swapWith] : [playerId]
        const { data: men } = await supabaseAdmin
          .from('players')
          .select('id, name, position, squad_role, plays, push, instruction')
          .in('id', ids)
          .eq('club_id', club.id)
        const man = (men ?? []).find((x) => x.id === playerId)
        const other = swapWith ? (men ?? []).find((x) => x.id === swapWith) : null
        if (!man || man.squad_role !== 'Starting XI' || (swapWith && (!other || other.squad_role !== 'Starting XI'))) {
          return NextResponse.json({ ok: false, error: 'Only a man on the pitch can be moved.' }, { status: 400 })
        }

        const orders = { ...(((side === 'home' ? m.home_orders : m.away_orders) ?? {}) as Orders) }
        const spot = (x: { id: string; position: string; plays: string | null }) => {
          const o = orders[x.id]
          return (o && 'plays' in o ? o.plays : x.plays) ?? x.position
        }

        if (swapWith && other) {
          if (LINE_OF[man.position] !== LINE_OF[other.position] || man.position === 'GK') {
            return NextResponse.json({ ok: false, error: 'Only men of the same line can swap.' }, { status: 400 })
          }
          const a = spot(man), b = spot(other)
          orders[man.id] = { ...(orders[man.id] ?? {}), plays: b === man.position ? null : b }
          orders[other.id] = { ...(orders[other.id] ?? {}), plays: a === other.position ? null : a }
          // each of them keeps what he was told only if his new slot allows it
          for (const [who2, slot] of [[man, b], [other, a]] as const) {
            const held = orders[who2.id] && 'instruction' in orders[who2.id]
              ? orders[who2.id].instruction
              : who2.instruction
            orders[who2.id] = {
              ...orders[who2.id],
              instruction: keptAfterMove(held, slot as string),
            }
          }
          line = `${man.name} and ${other.name} swap places`
        } else {
          const mine = { ...(orders[man.id] ?? {}) }
          if (body && 'plays' in body) {
            const want = body.plays === null || body.plays === '' ? null : String(body.plays)
            if (want !== null && (!(want in LINE_OF) || LINE_OF[want] !== LINE_OF[man.position] || man.position === 'GK')) {
              return NextResponse.json({ ok: false, error: 'He can only be moved within his own line.' }, { status: 400 })
            }
            mine.plays = want === null || want === man.position ? null : want
            // moving him can take his instruction with it (chat 95)
            const held = 'instruction' in mine ? mine.instruction : man.instruction
            mine.instruction = keptAfterMove(held, (mine.plays ?? man.position) as string)
            line = `${man.name} moves to ${want ?? man.position}`
          } else if (body && 'push' in body) {
            const n = Number(body.push)
            if (![-1, 0, 1].includes(n) || (man.position === 'GK' && n !== 0)) {
              return NextResponse.json({ ok: false, error: 'That is not an instruction.' }, { status: 400 })
            }
            mine.push = n
            line = `${man.name} ${n > 0 ? 'pushes up' : n < 0 ? 'holds back' : 'plays as normal'}`
          } else if (body && 'instruction' in body) {
            /**
             * TOLD SOMETHING DURING THE MATCH (chat 95).
             *
             * Written to the MATCH, like a shape or a tactic changed in
             * play: it is gone at full time and his standing instruction
             * comes back. Judged against the slot he holds IN THIS MATCH,
             * which may be an order of its own.
             */
            const raw = body.instruction
            const want = raw === null || raw === '' || raw === 'none' ? null : raw
            const slotNow = ((('plays' in mine ? mine.plays : man.plays) ?? man.position)) as string
            if (want !== null && !allows(slotNow, want)) {
              return NextResponse.json(
                {
                  ok: false,
                  error: isInstruction(want)
                    ? `A ${slotNow} cannot be told to ${LABEL[want as Instruction].toLowerCase()}.`
                    : 'That is not an instruction.',
                },
                { status: 400 },
              )
            }
            mine.instruction = want as string | null
            line = want === null
              ? `${man.name} has no special instruction`
              : `${man.name}: ${LABEL[want as Instruction].toLowerCase()}`
          } else {
            return NextResponse.json({ ok: false, error: 'Nothing to change.' }, { status: 400 })
          }
          orders[man.id] = mine
        }

        const { error } = await supabaseAdmin
          .from('matches')
          .update(side === 'home' ? { home_orders: orders } : { away_orders: orders })
          .eq('id', id)
        if (error) throw new Error(`Could not give that order: ${error.message}`)
      } else if (action === 'sub') {
        const off = String(body?.playerOff ?? '')
        const on = String(body?.playerOn ?? '')
        const { data, error } = await supabaseAdmin.rpc('make_sub', {
          p_manager: who.managerId,
          p_match: id,
          p_off: off,
          p_on: on,
        })
        if (error) {
          /**
           * ASKED FOR TWICE, MADE ONCE (16 November 2026).
           *
           * make_sub is not idempotent and cannot be made so: the second
           * call for the same pair finds the man coming off already 'Used'
           * and refuses NOT_ON_PITCH. The refusal is right and the sentence
           * is wrong -- it reports the state as a fault when the state is
           * exactly what the manager asked for. Told "that player is not on
           * the pitch" about a change he has just made, a manager tries
           * SOMETHING ELSE, and that is what costs him a second
           * substitution out of five.
           *
           * THREE ANSWERS, AND THE MIDDLE ONE IS THE CAREFUL ONE.
           *
           *  1. The record of this match says this exact man came on for
           *     this exact man: it was made, and saying so is the truth.
           *     Nothing is written and nothing is announced -- the line went
           *     in with the first attempt, and a second would describe a
           *     change that never happened.
           *
           *  2. The two men are in that state and nothing ties them to each
           *     other -- no line, or a line that cannot be read as meaning
           *     THEM because the club has two men of one of their names. A
           *     off for B and then C off for D leaves A used and D on the
           *     pitch, so "A for D" is a substitution that never happened,
           *     and so is "A for E" for any man who started. The state is
           *     described, exactly, and no substitution is claimed. It is
           *     still a refusal, because the change asked for cannot be made
           *     -- and make_sub has already refused it, so it costs nothing.
           *
           *  3. Anything else: the refusal make_sub gave, in its own words.
           */
          const men = await theTwoMen(club.id, off, on)
          if (!men || !men.outcomeInPlace) {
            return NextResponse.json({ ok: false, error: friendly(error.message) }, { status: 400 })
          }
          const made = `${men.came} on for ${men.went}`
          if (men.namesMeanThem && announcedInThisMatch(m, `${club.name} — ${made}`)) {
            return NextResponse.json({ ok: true, already: true, line: made })
          }
          return NextResponse.json({
            ok: false,
            error: `${men.went} has already been substituted,`
              + ` and ${men.came} is already on the pitch.`,
          }, { status: 400 })
        }
        const r = data as { on: string; off: string }
        /**
         * AND HIS ORDERS COME OFF WITH HIM (chat 95).
         *
         * make_sub does not know about the orders bag. A substituted man's
         * entry would simply sit there: harmless, because he is no longer
         * in the eleven and nothing reads it -- but it would come back to
         * life if he were somehow named again, and a bag that describes men
         * who are not playing is a bag nobody can read. The player who came
         * ON is left with none, which is the same rule the squad page uses.
         */
        const bag = { ...(((side === 'home' ? m.home_orders : m.away_orders) ?? {}) as Orders) }
        if (String(body?.playerOff ?? '') in bag) {
          delete bag[String(body?.playerOff ?? '')]
          const { error: bagErr } = await supabaseAdmin
            .from('matches')
            .update(side === 'home' ? { home_orders: bag } : { away_orders: bag })
            .eq('id', id)
          // a sub that happened must not be reported as a failure because
          // its tidying up did not
          if (bagErr) console.error('could not clear orders for a substituted man:', bagErr.message)
        }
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
      // minute by minute (chat 42) the line goes in at the minute being
      // played, pause or no pause, and into the engine's own record too so
      // the next minute played cannot wipe it
      const { error: sayErr } = await supabaseAdmin.rpc(isLiveEngine(m) ? 'announce_live' : 'announce_change', {
        p_manager: who.managerId,
        p_match: id,
        p_kind: action === 'sub' ? 'substitution' : 'tactic',
        p_text:
          action === 'sub' || action === 'orders'
            ? `${club.name} — ${line}`
            : action === 'formation'
              ? `${club.name} switch to ${line}`
              : `${club.name} switch to ${line}`,
      })

      /**
       * THE ANNOUNCEMENT IS NOT THE CHANGE (16 November 2026).
       *
       * By the time this line is read the change has COMMITTED: a
       * substitution has moved two men and spent one of five, an order is in
       * the bag the engine reads at the next minute, a tactic is on the row.
       * A 400 here told the manager that none of it had happened, and the
       * only thing he could do about it was try again -- which for an order
       * is free, and for a substitution is not.
       *
       * Doing the two steps the other way round is worse: announcing first
       * would put substitutions in the commentary that never happened. Both
       * in one transaction is what flush_sub_queue does (079) and is right
       * for a queue, but announce_live is hand-made and differs between
       * projects, so this path cannot be built on it and tested.
       *
       * So the change is reported as made -- because it was -- with a
       * warning naming what was lost: the commentary line, and with it the
       * other manager's notification. The match itself is not wrong either
       * way, because the page reads the players, not the commentary.
       */
      if (sayErr) {
        console.error(
          `[match ${id}] ${action} landed but `
          + `${isLiveEngine(m) ? 'announce_live' : 'announce_change'} failed: ${sayErr.message}`,
        )
      }
      const notAnnounced = sayErr
        ? 'Your change was made. The live commentary could not be updated, so the other'
          + ' manager may not have been told.'
        : null

      // A tactic change outside a pause: play the rest of the match with it,
      // from the next stoppage, exactly as a pause would.
      // Minute by minute (chat 42) nothing is replayed: the next minute played
      // reads the new choice.
      if (!isLiveEngine(m) && (action === 'tactic' || action === 'formation' || action === 'orders') && pausedUntil <= Date.now()) {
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

      return NextResponse.json(
        notAnnounced ? { ok: true, line, warning: notAnnounced } : { ok: true, line },
      )
    }

    return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not make that change.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
