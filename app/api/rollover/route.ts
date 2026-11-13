/**
 * Tactix FM — Sunday rollover
 *
 * All three doors are locked with CRON_SECRET.
 *
 * POST /api/rollover   body: { "mode": "preview" }   (the default)
 *   Shows what WOULD happen if the season ended with today's standings.
 *   Changes nothing. Works mid-week.
 *
 * POST /api/rollover   body: { "mode": "apply" }
 *   Runs the rollover, but only if every match of the season is complete.
 *
 * GET  /api/rollover
 *   For the scheduler. Same as apply. Before the season ends it does nothing
 *   (one cheap count), so it is safe to call every few minutes.
 *
 * The plan is built in lib/rollover.ts and applied by the apply_rollover()
 * database function as ONE all-or-nothing unit. If anything fails, the
 * database undoes all of it and the old season stays exactly as it was.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { beforeGate } from '../../../lib/rolloverGate'
import { alertOwner } from '../../../lib/alert'
import { buildRolloverPlan } from '../../../lib/rollover'
import { runRollover } from '../../../lib/rolloverRun'
import { buildAgeingPlan, seasonToAge } from '../../../lib/ageing'

/**
 * A SEASON OLDER (chat 41). Straight after a season closes: everyone ages a
 * year, grows or declines, retirements happen and are announced, youth fill
 * the gaps, the top three are paid and everyone's legs reset. One all-or-
 * nothing step in the database (apply_ageing), and only ever once a season.
 *
 * Called on EVERY scheduler tick, not just the one that closes the season,
 * so if ageing ever fails after a successful rollover the next tick finishes
 * the job. When there is nothing to do it costs one small query.
 */
async function ageIfDue() {
  const season = await seasonToAge(supabaseAdmin)
  if (!season) return null
  const { plan, summary } = await buildAgeingPlan(supabaseAdmin, season)
  const { data, error } = await supabaseAdmin.rpc('apply_ageing', { p_plan: plan })
  if (error) {
    if (error.message.includes('ALREADY_AGED')) return null
    throw new Error(`Ageing failed and nothing was changed: ${error.message}`)
  }
  return { season: season.season_number, result: data, summary }
}

/**
 * AND EVERY CARD OF THE SEASON IS WIPED (chat 94, Ola's amendment: "clear
 * accumulated yellows and all remaining card suspensions, including
 * red-card bans. No unserved suspension carries into the new season").
 *
 * ITS OWN PASS, not a line inside ageIfDue. A season is aged once under
 * apply_ageing's own aged_at claim; were the clear part of that call and
 * failed after it, seasonToAge would return null for ever and the clear
 * would never happen. Found by its own query it is simply done on the next
 * tick -- the same reason ageing is not inside the rollover itself.
 *
 * THE MOST RECENTLY CLOSED SEASON AND NO OTHER. Every season that closed
 * before 090 existed also has a null discipline_cleared_at; migration 091
 * marks those as cleared precisely so this cannot walk backwards through
 * them, clearing every live suspension in the game once per tick. Asking
 * for the newest closed season is the second half of the same thought.
 *
 * IT PRESERVES THE RECORD. clear_discipline_at_rollover zeroes counters on
 * players. Every card ever shown stays in its match's own commentary and no
 * match row is touched.
 */
async function clearDisciplineIfDue() {
  const { data } = await supabaseAdmin
    .from('seasons')
    .select('id, season_number, discipline_cleared_at')
    .eq('is_active', false)
    .order('season_number', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!data || data.discipline_cleared_at) return null

  const { data: out, error } = await supabaseAdmin
    .rpc('clear_discipline_at_rollover', { p_season: data.id })
  if (error) {
    /* not fatal: the season is closed either way and the next tick finds
       this undone and does it. Said out loud, though -- a ban that should
       have been lifted is a player a manager cannot pick. */
    console.error('could not clear discipline at the rollover:', error.message)
    return { season: data.season_number, error: error.message }
  }
  return { season: data.season_number, result: out }
}

// 120, not 60, since chat 41: the call that closes a season now ages it too
export const maxDuration = 120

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

/**
 * NOT BEFORE 22:00 WAT ON THE SEASON'S LAST SUNDAY. The arithmetic moved to
 * lib/rolloverGate.ts in 103, unchanged, because the academy page now shows a
 * manager the same instant and two copies of it would be two chances to be
 * wrong. Its header carries the whole explanation of why end_date is not it.
 */
async function tooEarly(): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from('seasons')
    .select('end_date')
    .eq('is_active', true)
    .maybeSingle()
  return beforeGate((data?.end_date as string | undefined) ?? null)
}

async function apply() {
  if (await tooEarly()) {
    const aged = await ageIfDue()
    const cleared = await clearDisciplineIfDue()
    return NextResponse.json({
      ok: true,
      rolled: false,
      aged,
      cleared,
      reason: 'The rollover waits until 22:00 WAT on the season\'s last Sunday.',
    })
  }

  /**
   * FREEZE, DRAIN, APPLY (073). The season used to turn inside one
   * PostgREST request, and that request is cancelled at 8 seconds while the
   * delete alone measured 12,436 ms on production -- which is why the last
   * two seasons did not turn on time.
   *
   * runRollover freezes the plan before deleting anything (eligibility is
   * derived from the matches being deleted, so the order is not optional),
   * drains the old matches in batches within its own time budget, and then
   * calls the same all-or-nothing apply_rollover as before. Anything left
   * undrained is picked up by the next tick five minutes later.
   *
   * On a season small enough for today's code to cope, this is one batch
   * and then the apply, inside this tick: the same outcome for one extra
   * round trip. It behaves differently only where the old path failed.
   */
  const run = await runRollover(supabaseAdmin)

  if (!run.rolled) {
    const aged = await ageIfDue()
    const cleared = await clearDisciplineIfDue()
    return NextResponse.json({
      ok: true,
      rolled: false,
      aged,
      cleared,
      drained: run.drained,
      remaining: run.remaining,
      batches: run.batches,
      reason: run.reason,
    })
  }

  const aged = await ageIfDue()
  const cleared = await clearDisciplineIfDue()

  return NextResponse.json({
    ok: true,
    rolled: true,
    result: run.result,
    summary: run.summary,
    drained: run.drained,
    batches: run.batches,
    aged,
    cleared,
  })
}

async function fail(err: unknown) {
  const message = err instanceof Error ? err.message : 'Rollover failed.'
  /**
   * TELL SOMEBODY (chat 42). This is the exact spot where season 7 answered
   * 400 every five minutes for most of a day with nobody any the wiser. At
   * most one alert every couple of hours, and never allowed to throw -- a
   * failing notification must not change what the route answers.
   */
  await alertOwner(
    'rollover',
    'Rollover failed',
    message.slice(0, 180),
  )
  return NextResponse.json({ ok: false, error: message }, { status: 400 })
}

// The scheduler knocks with GET.
export async function GET(request: Request) {
  const denied = checkSecret(request)
  if (denied) return denied

  try {
    return await apply()
  } catch (err) {
    return await fail(err)
  }
}

export async function POST(request: Request) {
  const denied = checkSecret(request)
  if (denied) return denied

  try {
    const body = await request.json().catch(() => null)
    const mode = body?.mode === 'apply' ? 'apply' : 'preview'

    if (mode === 'apply') return await apply()

    const build = await buildRolloverPlan(supabaseAdmin, { requireReady: false })

    return NextResponse.json({
      ok: true,
      preview: true,
      ready: build.ready,
      remainingMatches: build.remainingMatches,
      summary: build.summary,
    })
  } catch (err) {
    return await fail(err)
  }
}
