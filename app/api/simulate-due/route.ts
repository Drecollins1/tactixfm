/**
 * Club Empire — Play the matches that are due
 *
 * POST /api/simulate-due
 *   header: Authorization: Bearer <CRON_SECRET>
 *   body:   { limit?: number, leagueId?: string }
 *
 * Plays every scheduled match whose kickoff has passed, oldest first, so
 * AI-versus-AI games happen without anyone pressing a button.
 *
 * Deliberately batched. Each match is a call to the match engine, and 380 of
 * them in one request would time out long before it finished. The response
 * says how many are still waiting, so the caller can come back for more.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { playMatch } from '../../../lib/playMatch'

const DEFAULT_LIMIT = 5
const MAX_LIMIT = 20

export async function POST(request: Request) {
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

  try {
    const body = await request.json().catch(() => null)
    const limit = Math.min(
      Math.max(Number(body?.limit) || DEFAULT_LIMIT, 1),
      MAX_LIMIT,
    )
    const leagueId = body?.leagueId ? String(body.leagueId) : null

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

    for (const row of due ?? []) {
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

    const remaining = Math.max((count ?? 0) - (due?.length ?? 0), 0)

    return NextResponse.json({
      ok: true,
      played: played.length,
      failed: failed.length,
      remaining,
      results: played,
      errors: failed,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not run the matches.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
