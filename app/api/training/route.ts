/**
 * Tactix FM — the training hub  (/api/training)
 *
 * POST with no body: build the next level (chat 41).
 *
 * The hub decides how many players a manager can put on TRAINING FOCUS: one at
 * level 1, up to five at level 5. A focused player grows faster at the
 * rollover -- a young one even from the bench -- and an old one declines more
 * slowly. Nobody ever grows past his potential, so money buys a faster road to
 * a player's limit, never a higher limit.
 *
 * Like the stadium, the coins and the level move together inside
 * upgrade_training(), in guarded statements, so two taps buy one level.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'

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

function friendly(message: string): string {
  if (message.includes('NO_CLUB')) return 'You have not claimed a club yet.'
  if (message.includes('CAPPED')) return 'Your training hub is already as good as it gets.'
  if (message.includes('NOT_ENOUGH')) return 'You do not have enough coins for that yet.'
  if (message.includes('RACED')) return 'Something else changed your hub just then. Try again.'
  return 'Could not build your training hub just now.'
}

export async function POST(request: Request) {
  try {
    const who = await managerFrom(request)
    if ('error' in who) {
      return NextResponse.json({ ok: false, error: who.error }, { status: who.status })
    }

    const { data, error } = await supabaseAdmin.rpc('upgrade_training', {
      p_manager: who.managerId,
    })

    if (error) {
      return NextResponse.json({ ok: false, error: friendly(error.message) }, { status: 400 })
    }

    return NextResponse.json({ ok: true, result: data })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not build your training hub.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
