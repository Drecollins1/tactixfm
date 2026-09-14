/**
 * Club Empire — Give existing players a profile (chat 40)
 *
 * GET  /api/regenerate-attributes   -- how many players still need one
 * POST /api/regenerate-attributes   -- do it
 *   header: Authorization: Bearer <CRON_SECRET>
 *   body: { limit?: number, all?: boolean }
 *
 * A one-off. Every player in the database was built before profiles existed,
 * so his attributes are his overall rating times a fixed figure for his
 * position plus a few points of noise -- nothing to read, and no profile at
 * all. Goalkeepers have no handling, reflexes or kicking, because those
 * columns did not exist until migration 014.
 *
 * This rebuilds each player's attributes AT HIS EXISTING RATING AND POSITION.
 * Nothing else about him changes: same name, same club, same rating, same
 * price, same squad role. He simply becomes a particular kind of player
 * rather than a number.
 *
 * Safe to run more than once: by default it only touches players who have no
 * profile yet, so it can be run again to pick up where it left off. Pass
 * { all: true } to rebuild everyone from scratch.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { generateFor, type Position } from '../../../lib/playerGenerator'
import { ATTRIBUTE_NAMES } from '../../../lib/engine/attributes'

export const maxDuration = 60

const DEFAULT_LIMIT = 400
const MAX_LIMIT = 1500
const AT_ONCE = 20
const TIME_BUDGET_MS = 45_000

const KNOWN: Position[] = [
  'GK', 'CB', 'LB', 'RB', 'CDM', 'CM', 'CAM', 'LM', 'RM', 'ST', 'CF', 'LW', 'RW',
]

function checkSecret(request: Request): NextResponse | null {
  const secret = process.env.CRON_SECRET
  if (!secret) {
    return NextResponse.json(
      { ok: false, error: 'CRON_SECRET is not set on the server.' },
      { status: 500 },
    )
  }
  const header = request.headers.get('authorization') ?? ''
  const given = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
  if (given !== secret) {
    return NextResponse.json({ ok: false, error: 'Not allowed.' }, { status: 401 })
  }
  return null
}

export async function GET(request: Request) {
  const denied = checkSecret(request)
  if (denied) return denied

  const [{ count: total }, { count: done }] = await Promise.all([
    supabaseAdmin.from('players').select('id', { count: 'exact', head: true }),
    supabaseAdmin.from('players').select('id', { count: 'exact', head: true }).not('profile', 'is', null),
  ])

  return NextResponse.json({
    ok: true,
    players: total ?? 0,
    withProfile: done ?? 0,
    remaining: (total ?? 0) - (done ?? 0),
  })
}

export async function POST(request: Request) {
  const denied = checkSecret(request)
  if (denied) return denied

  const started = Date.now()
  const body = await request.json().catch(() => null)
  const limit = Math.min(Math.max(Number(body?.limit) || DEFAULT_LIMIT, 1), MAX_LIMIT)
  const all = body?.all === true

  try {
    let query = supabaseAdmin
      .from('players')
      .select('id, position, overall_rating', { count: 'exact' })
      .order('id', { ascending: true })
      .limit(limit)

    if (!all) query = query.is('profile', null)

    const { data: players, count, error } = await query
    if (error) throw new Error(`Could not read the players: ${error.message}`)

    const rows = players ?? []
    let updated = 0
    let skipped = 0
    const profiles: Record<string, number> = {}
    let stoppedEarly = false

    for (let i = 0; i < rows.length; i += AT_ONCE) {
      if (Date.now() - started > TIME_BUDGET_MS) {
        stoppedEarly = true
        break
      }

      const batch = rows.slice(i, i + AT_ONCE)
      const results = await Promise.all(
        batch.map(async (p) => {
          const position = p.position as Position
          const rating = Number(p.overall_rating)
          if (!KNOWN.includes(position) || !Number.isFinite(rating)) return null

          const fresh = generateFor('Bronze', position, { rating })
          const patch: Record<string, number | string> = { profile: fresh.profile }
          for (const name of ATTRIBUTE_NAMES) patch[name] = fresh[name]

          const { error: updErr } = await supabaseAdmin
            .from('players')
            .update(patch)
            .eq('id', p.id)

          return updErr ? null : fresh.profile
        }),
      )

      for (const r of results) {
        if (r === null) skipped++
        else {
          updated++
          profiles[r] = (profiles[r] ?? 0) + 1
        }
      }
    }

    return NextResponse.json({
      ok: true,
      updated,
      skipped,
      remaining: Math.max((count ?? 0) - updated, 0),
      stoppedEarly,
      seconds: Math.round((Date.now() - started) / 1000),
      profiles,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not rebuild the players.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
