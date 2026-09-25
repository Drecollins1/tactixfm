/**
 * Tactix FM — Play the matches that are due
 *
 * GET  /api/simulate-due   -- called by Vercel's scheduler (every minute)
 * POST /api/simulate-due   -- called by hand (catch-up.js, curl)
 *   header: Authorization: Bearer <CRON_SECRET>
 *   body (POST only): { limit?: number, leagueId?: string }
 *
 * Each run does three jobs:
 *   0. PUT BACK the XI each manager picked before kickoff, on matches that
 *      have just ended (substitutions last for one match only).
 *   1. FINISH every live match whose full time has passed: mark it completed
 *      and add its points to the table (finish_matches(), one database call).
 *   2. KICK OFF every scheduled match whose kickoff has passed, oldest first.
 *      Each is played by the engine and saved as LIVE; the match page then
 *      reveals it in real time (1 match minute = 5 seconds).
 *
 * Matches are played ONE AT A TIME on purpose. The engine call is the slow
 * part, and a steady one-at-a-time pace keeps each run inside its time limit.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { playMatch, finishDueMatches } from '../../../lib/playMatch'
import { supabaseAdmin as db } from '../../../lib/supabaseAdmin'

// Allow up to 60 seconds. The engine on Render sleeps when idle, and the
// first match after it wakes takes 12-15 seconds.
export const maxDuration = 60

const DEFAULT_LIMIT = 5
const MAX_LIMIT = 20

// Stop STARTING new matches after this long, so a slow match cannot run past
// maxDuration and be cut off halfway. Anything left is picked up next run.
const TIME_BUDGET_MS = 40_000

/** Returns an error response if the secret is missing or wrong, else null. */
function checkSecret(request: Request): NextResponse | null {
  const secret = process.env.CRON_SECRET

  if (!secret) {
    return NextResponse.json(
      { ok: false, error: 'CRON_SECRET is not set on the server.' },
      { status: 500 },
    )
  }

  const header = request.headers.get('authorization') ?? ''
  const given = header.toLowerCase().startsWith('bearer ')
    ? header.slice(7).trim()
    : ''

  if (given !== secret) {
    return NextResponse.json({ ok: false, error: 'Not allowed.' }, { status: 401 })
  }

  return null
}

// Vercel's scheduler knocks with GET and sends CRON_SECRET automatically.
export async function GET(request: Request) {
  const denied = checkSecret(request)
  if (denied) return denied
  return run(MAX_LIMIT, null)
}

export async function POST(request: Request) {
  const denied = checkSecret(request)
  if (denied) return denied

  const body = await request.json().catch(() => null)
  const limit = Math.min(
    Math.max(Number(body?.limit) || DEFAULT_LIMIT, 1),
    MAX_LIMIT,
  )
  const leagueId = body?.leagueId ? String(body.leagueId) : null

  return run(limit, leagueId)
}

/**
 * Undo this match's substitutions on every live match that has just ended, and
 * put the day's work into the players' legs (chat 40).
 *
 * The order matters. Substitutions are undone FIRST, so the eleven that tire
 * are the eleven the manager picked -- the side he is responsible for and the
 * one his squad page shows him. A substitute who came on for the last ten
 * minutes does not go down as having played the match.
 *
 * apply_match_fatigue refuses to run twice on the same match, so a second pass
 * of the scheduler cannot tire a squad twice.
 */
async function restoreFinished() {
  // EVERY match that has just ended, not only the ones somebody paused.
  // The old query asked for lineup_before, which is set only when a manager
  // makes a substitution -- so most matches would have tired nobody.
  const { data } = await db
    .from('matches')
    .select('id, lineup_before')
    .eq('status', 'live')
    .eq('stats_applied', false)
    .lte('full_time_at', new Date().toISOString())
    .limit(20)

  for (const row of data ?? []) {
    if (row.lineup_before !== null) {
      await db.rpc('restore_lineups', { p_match: row.id })
    }
    await db.rpc('apply_match_fatigue', { p_match: row.id })
  }
}

/**
 * Put out a legal side for anyone with an injured player still in his XI
 * (chat 40).
 *
 * TWO MINUTES BEFORE KICKOFF, so the manager has had every chance to sort it
 * himself and still sees the corrected side before it plays rather than
 * finding out afterwards. An injury is recorded at full time, so he usually
 * has two hours.
 *
 * Run again for matches that are already due, as a backstop: this scheduler
 * runs once a minute, and a slow or skipped run must not put an injured player
 * on the pitch. cover_injuries changes nothing when there is nothing to change.
 */
async function coverInjuriesSoon() {
  const soon = new Date(Date.now() + 2 * 60 * 1000).toISOString()

  const { data } = await db
    .from('matches')
    .select('home_club_id, away_club_id')
    .eq('status', 'scheduled')
    .lte('match_date', soon)
    .limit(20)

  const clubs = new Set<string>()
  for (const m of data ?? []) {
    clubs.add(m.home_club_id as string)
    clubs.add(m.away_club_id as string)
  }

  for (const club of clubs) {
    await db.rpc('cover_injuries', { p_club: club })
  }

  return clubs.size
}

async function run(limit: number, leagueId: string | null) {
  const started = Date.now()

  try {
    // ---- 1. finish live matches that have reached full time --------------
    // Put every squad back to the XI its manager picked before kickoff first:
    // substitutions made during a match last for that match only.
    await restoreFinished()
    let finished = await finishDueMatches()

    /**
     * A NIGHT'S REST (chat 42, from Dare: "whenever I wake up I still see them
     * tired and they didn't do anything throughout the night").
     *
     * Legs came back only when a club played, so the fourteen hours between
     * the last whistle at night and the first kickoff in the morning counted
     * for nothing. Now every club gets a THIRD of what it is missing back,
     * once a day, before the first round -- enough that a tired side wakes up
     * better, not so much that resting men during the day stops mattering.
     * Ola chose the third over a full recovery for exactly that reason.
     *
     * The database claims the day, so this can run on every tick and only the
     * first one does anything.
     */
    const { data: rested } = await supabaseAdmin.rpc('apply_overnight_rest')

    // ---- 1b. cover injuries in sides about to play ------------------------
    const covered = await coverInjuriesSoon()

    // ---- 2. kick off matches that are due ---------------------------------
    const now = new Date().toISOString()

    let query = supabaseAdmin
      .from('matches')
      .select('id', { count: 'exact' })
      .eq('status', 'scheduled')
      .lte('match_date', now)
      .order('match_date', { ascending: true })
      .limit(limit)

    if (leagueId) query = query.eq('league_id', leagueId)

    const { data: due, count, error: dueErr } = await query

    if (dueErr) throw new Error(`Could not find matches: ${dueErr.message}`)

    const played: unknown[] = []
    const failed: { matchId: string; error: string }[] = []
    let stoppedEarly = false

    for (const row of due ?? []) {
      if (Date.now() - started > TIME_BUDGET_MS) {
        stoppedEarly = true
        break
      }

      try {
        played.push(await playMatch(row.id))
      } catch (err) {
        // One bad squad should not stop the rest of the league playing.
        failed.push({
          matchId: row.id,
          error: err instanceof Error ? err.message : 'Unknown error',
        })
      }
    }

    // A backlog can produce matches whose full time is already past.
    if (played.length > 0) {
      await restoreFinished()
      finished += await finishDueMatches()
    }

    const attempted = played.length + failed.length
    const remaining = Math.max((count ?? 0) - attempted, 0)

    return NextResponse.json({
      ok: true,
      rested,
      finished,
      coveredClubs: covered,
      played: played.length,
      failed: failed.length,
      remaining,
      stoppedEarly,
      seconds: Math.round((Date.now() - started) / 1000),
      results: played,
      errors: failed,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not run the matches.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
