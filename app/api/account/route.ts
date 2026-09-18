/**
 * Tactix FM — Delete my account  (/api/account)
 *
 * POST { password }   -- deletes the signed-in manager's account, for good.
 *
 * Everything this needs was already built (chat 40):
 *   - managers.id has a foreign key to auth.users with ON DELETE CASCADE, so
 *     deleting the login deletes the manager
 *   - a trigger frees the club as the manager goes: the next person inherits
 *     the players and the league record, but never the ground or the coins
 *
 * THE PASSWORD IS ASKED FOR AGAIN on purpose. This is the one action in the
 * game that cannot be undone, and a phone left unlocked on a table should not
 * be enough to end somebody's club.
 */

import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'

export async function POST(request: Request) {
  try {
    const header = request.headers.get('authorization') ?? ''
    const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''

    if (!token) {
      return NextResponse.json({ ok: false, error: 'You are not signed in.' }, { status: 401 })
    }

    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token)
    if (userErr || !userData?.user?.email) {
      return NextResponse.json(
        { ok: false, error: 'Your session has expired. Sign in again.' },
        { status: 401 },
      )
    }

    const body = await request.json().catch(() => null)
    const password = String(body?.password ?? '')

    if (!password) {
      return NextResponse.json(
        { ok: false, error: 'Enter your password to confirm.' },
        { status: 400 },
      )
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    if (!url || !key) {
      return NextResponse.json({ ok: false, error: 'The server is not configured.' }, { status: 500 })
    }

    // prove it is really them, not just a browser someone walked past
    const check = createClient(url, key, { auth: { persistSession: false } })
    const { error: wrongPassword } = await check.auth.signInWithPassword({
      email: userData.user.email,
      password,
    })

    if (wrongPassword) {
      return NextResponse.json(
        { ok: false, error: 'That password is not right.' },
        { status: 400 },
      )
    }

    // what they are about to lose, so the answer can say it plainly
    const { data: club } = await supabaseAdmin
      .from('clubs')
      .select('name')
      .eq('claimed_by', userData.user.id)
      .maybeSingle()

    const { error: deleteErr } = await supabaseAdmin.auth.admin.deleteUser(userData.user.id)

    if (deleteErr) {
      return NextResponse.json(
        { ok: false, error: `Could not delete your account: ${deleteErr.message}` },
        { status: 400 },
      )
    }

    return NextResponse.json({ ok: true, club: club?.name ?? null })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not delete your account.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
