/**
 * Club Empire — the ground  (/api/stadium)
 *
 * POST with no body: build the next level.
 *
 * Coins had one use -- buying players -- so a manager who liked his squad had
 * nothing to spend them on (chat 40). A bigger ground is the first thing that
 * changes that, and it is deliberately the SAFEST kind of upgrade: it does
 * nothing to any player's rating, so the market stays honest and the balance
 * measured in chat 39 and 40 is untouched. It simply makes a home crowd worth
 * more, and only at home.
 *
 * Each division unlocks one more level, so a bigger ground is something
 * promotion earns rather than something coins alone can buy. A relegated club
 * keeps what it built; it just cannot build further until it climbs back.
 *
 * The money and the ground move together inside upgrade_stadium(), in guarded
 * statements, so two taps in the same second buy one level and not two.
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
  if (message.includes('CAPPED')) {
    return 'Your ground is as big as this division allows. Win promotion to build it further.'
  }
  if (message.includes('NOT_ENOUGH')) return 'You do not have enough coins for that yet.'
  if (message.includes('RACED')) return 'Something else changed your ground just then. Try again.'
  return 'Could not build your ground just now.'
}

export async function POST(request: Request) {
  try {
    const who = await managerFrom(request)
    if ('error' in who) {
      return NextResponse.json({ ok: false, error: who.error }, { status: who.status })
    }

    const { data, error } = await supabaseAdmin.rpc('upgrade_stadium', {
      p_manager: who.managerId,
    })

    if (error) {
      return NextResponse.json({ ok: false, error: friendly(error.message) }, { status: 400 })
    }

    return NextResponse.json({ ok: true, result: data })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not build your ground.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
