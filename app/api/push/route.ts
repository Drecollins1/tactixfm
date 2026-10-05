/**
 * Tactix FM — turning reminders on and off  (/api/push)
 *
 * POST   { subscription } to start getting reminders on this device
 * DELETE { endpoint }     to stop on this device
 * GET                     whether this is set up at all, for the UI
 *
 * A manager may be on a phone and a laptop, so the key is the ENDPOINT, not
 * the manager: each device is its own row and each can be turned off on its
 * own. Re-subscribing the same device updates the row rather than making a
 * second one, because browsers hand out a new key pair for the same endpoint
 * when a subscription is refreshed.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { pushConfigured } from '../../../lib/push'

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

export async function GET() {
  // the UI hides the whole thing when the keys are not set, rather than
  // offering a button that cannot work
  return NextResponse.json({ ok: true, configured: pushConfigured })
}

export async function POST(request: Request) {
  try {
    if (!pushConfigured) {
      return NextResponse.json(
        { ok: false, error: 'Reminders are not switched on for this site yet.' },
        { status: 400 },
      )
    }

    const who = await managerFrom(request)
    if ('error' in who) {
      return NextResponse.json({ ok: false, error: who.error }, { status: who.status })
    }

    const body = (await request.json().catch(() => ({}))) as {
      subscription?: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
    }
    const sub = body.subscription
    const endpoint = typeof sub?.endpoint === 'string' ? sub.endpoint : ''
    const p256dh = typeof sub?.keys?.p256dh === 'string' ? sub.keys.p256dh : ''
    const auth = typeof sub?.keys?.auth === 'string' ? sub.keys.auth : ''

    if (!endpoint || !p256dh || !auth) {
      return NextResponse.json(
        { ok: false, error: 'That device did not give us what we need.' },
        { status: 400 },
      )
    }

    // one statement: the same device coming back updates its keys and its
    // owner rather than leaving a stale row behind
    const { error } = await supabaseAdmin.from('push_subscriptions').upsert(
      { manager_id: who.managerId, endpoint, p256dh, auth, failed_at: null },
      { onConflict: 'endpoint' },
    )

    if (error) {
      return NextResponse.json(
        { ok: false, error: 'Could not switch reminders on just now.' },
        { status: 400 },
      )
    }

    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ ok: false, error: 'Could not switch reminders on.' }, { status: 400 })
  }
}

export async function DELETE(request: Request) {
  try {
    const who = await managerFrom(request)
    if ('error' in who) {
      return NextResponse.json({ ok: false, error: who.error }, { status: who.status })
    }

    const body = (await request.json().catch(() => ({}))) as { endpoint?: unknown }
    const endpoint = typeof body.endpoint === 'string' ? body.endpoint : ''
    if (!endpoint) {
      return NextResponse.json({ ok: false, error: 'No device given.' }, { status: 400 })
    }

    // scoped to the manager as well as the endpoint, so one manager can never
    // unsubscribe another's device by quoting its endpoint
    await supabaseAdmin
      .from('push_subscriptions')
      .delete()
      .eq('endpoint', endpoint)
      .eq('manager_id', who.managerId)

    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ ok: false, error: 'Could not switch reminders off.' }, { status: 400 })
  }
}
