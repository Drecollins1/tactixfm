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
import { buildRolloverPlan } from '../../../lib/rollover'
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

async function apply() {
  const build = await buildRolloverPlan(supabaseAdmin, { requireReady: true })

  if (!build.ready || !build.plan) {
    const aged = await ageIfDue()
    return NextResponse.json({
      ok: true,
      rolled: false,
      aged,
      reason: `Season not finished: ${build.remainingMatches} matches left.`,
    })
  }

  const { data, error } = await supabaseAdmin.rpc('apply_rollover', {
    p_plan: build.plan,
  })

  if (error) {
    if (error.message.includes('ALREADY_ROLLED')) {
      const aged = await ageIfDue()
      return NextResponse.json({ ok: true, rolled: false, aged, reason: 'Already rolled over.' })
    }
    throw new Error(`Rollover failed and nothing was changed: ${error.message}`)
  }

  // the evidence: what every eligibility call compared (chat 41)
  await supabaseAdmin
    .from('rollover_log')
    .insert({ season_id: build.plan.old_season_id, summary: build.summary })

  const aged = await ageIfDue()

  return NextResponse.json({ ok: true, rolled: true, result: data, summary: build.summary, aged })
}

function fail(err: unknown) {
  const message = err instanceof Error ? err.message : 'Rollover failed.'
  return NextResponse.json({ ok: false, error: message }, { status: 400 })
}

// The scheduler knocks with GET.
export async function GET(request: Request) {
  const denied = checkSecret(request)
  if (denied) return denied

  try {
    return await apply()
  } catch (err) {
    return fail(err)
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
    return fail(err)
  }
}
