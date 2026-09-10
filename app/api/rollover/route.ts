/**
 * Club Empire — Sunday rollover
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

export const maxDuration = 60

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
    return NextResponse.json({
      ok: true,
      rolled: false,
      reason: `Season not finished: ${build.remainingMatches} matches left.`,
    })
  }

  const { data, error } = await supabaseAdmin.rpc('apply_rollover', {
    p_plan: build.plan,
  })

  if (error) {
    if (error.message.includes('ALREADY_ROLLED')) {
      return NextResponse.json({ ok: true, rolled: false, reason: 'Already rolled over.' })
    }
    throw new Error(`Rollover failed and nothing was changed: ${error.message}`)
  }

  return NextResponse.json({ ok: true, rolled: true, result: data, summary: build.summary })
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
