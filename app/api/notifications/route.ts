/**
 * Tactix FM — a manager's notifications  (/api/notifications)
 *   header: Authorization: Bearer <access token>
 *
 * GET                     the latest, with how many are unread
 * POST { }                mark them all read
 * POST { id }             mark one read
 *
 * The rows are written by triggers on `friendlies` (057), never from here,
 * so an event is announced because it HAPPENED rather than because some
 * caller remembered to announce it. That is the fault this whole thing
 * exists to fix: Arsenal accepted Ola's challenge and nothing told him,
 * because telling him was a step somebody would have had to write.
 *
 * Scoped to the caller's own club throughout -- here by the club lookup,
 * and again inside read_notifications, which finds the club itself from the
 * manager rather than trusting anything sent in.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'

/** how many to carry; older ones stay in the table, they just are not shown */
const SHOW = 20

async function managerFrom(request: Request) {
  const header = request.headers.get('authorization') ?? ''
  const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
  if (!token) return null
  const { data } = await supabaseAdmin.auth.getUser(token)
  return data?.user?.id ?? null
}

async function clubOf(managerId: string) {
  const { data } = await supabaseAdmin
    .from('clubs')
    .select('id')
    .eq('claimed_by', managerId)
    .maybeSingle()
  return (data?.id as string | undefined) ?? null
}

export async function GET(request: Request) {
  try {
    const managerId = await managerFrom(request)
    if (!managerId) {
      return NextResponse.json({ ok: false, error: 'You are not signed in.' }, { status: 401 })
    }
    const clubId = await clubOf(managerId)
    if (!clubId) return NextResponse.json({ ok: true, notifications: [], unread: 0 })

    const { data, error } = await supabaseAdmin
      .from('notifications')
      .select('id, kind, title, body, href, read_at, created_at')
      .eq('club_id', clubId)
      .order('created_at', { ascending: false })
      .limit(SHOW)
    if (error) throw new Error(error.message)

    const { count } = await supabaseAdmin
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('club_id', clubId)
      .is('read_at', null)

    return NextResponse.json({
      ok: true,
      unread: count ?? 0,
      notifications: (data ?? []).map((n) => ({
        id: n.id,
        kind: n.kind,
        title: n.title,
        body: n.body,
        href: n.href,
        unread: n.read_at === null,
        at: n.created_at,
      })),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not load your notifications.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}

export async function POST(request: Request) {
  try {
    const managerId = await managerFrom(request)
    if (!managerId) {
      return NextResponse.json({ ok: false, error: 'You are not signed in.' }, { status: 401 })
    }
    const body = await request.json().catch(() => null)
    const { data, error } = await supabaseAdmin.rpc('read_notifications', {
      p_manager: managerId,
      p_id: body?.id ? String(body.id) : null,
    })
    if (error) throw new Error(error.message)
    return NextResponse.json({ ok: true, read: data ?? 0 })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'That did not work.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
