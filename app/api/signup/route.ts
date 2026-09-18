/**
 * Tactix FM — Signup
 *
 * POST /api/signup   { email, password, username }
 *
 * IT CREATES AN ACCOUNT AND NOTHING ELSE (chat 40).
 *
 * It used to create the auth user, the manager AND claim a club, all in one
 * go, with the auth user marked confirmed so no email was ever sent. That line
 * carried the comment "no confirmation email while testing" and had outlived
 * the testing by some months: anyone could register an address they did not
 * own, and that address would hold a real club in a live league for ever.
 *
 * Now: Supabase creates an UNCONFIRMED user and sends the confirmation email.
 * The manager and the club are made on the manager's FIRST SIGN-IN, by
 * /api/me. Nothing is held by an address nobody has proved they own.
 *
 * The chosen manager name is carried on the account until then, and checked
 * for availability here so the person is told straight away rather than after
 * clicking a link.
 */

import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null)
    const email = String(body?.email ?? '').trim().toLowerCase()
    const password = String(body?.password ?? '')
    const username = String(body?.username ?? '').trim()

    if (!email || !password || !username) {
      return NextResponse.json(
        { ok: false, error: 'Email, password and manager name are all required.' },
        { status: 400 },
      )
    }
    if (password.length < 8) {
      return NextResponse.json(
        { ok: false, error: 'Password must be at least 8 characters.' },
        { status: 400 },
      )
    }

    // Told now rather than after clicking a link. It is taken for real at
    // claim time, so a name can still go in the meantime -- rare, and handled
    // there by adding a number rather than by turning the person away.
    const { data: existing } = await supabaseAdmin
      .from('managers')
      .select('id')
      .ilike('username', username)
      .maybeSingle()

    if (existing) {
      return NextResponse.json(
        { ok: false, error: 'That manager name is already taken.' },
        { status: 400 },
      )
    }

    // The PUBLIC client on purpose: signUp is what makes Supabase send the
    // confirmation email. The admin client creates users silently, which is
    // exactly how this went unnoticed.
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY

    if (!url || !key) {
      return NextResponse.json(
        { ok: false, error: 'The server is not configured to sign people up.' },
        { status: 500 },
      )
    }

    const publicClient = createClient(url, key, { auth: { persistSession: false } })

    const { data: created, error: signUpErr } = await publicClient.auth.signUp({
      email,
      password,
      options: { data: { username } },
    })

    if (signUpErr) {
      return NextResponse.json(
        { ok: false, error: signUpErr.message },
        { status: 400 },
      )
    }

    // Supabase says nothing about whether the address already existed, on
    // purpose: it stops people fishing for which emails are registered. The
    // trouble is what that looks like to an honest person who has forgotten
    // whether he signed up -- a screen promising an email that never comes.
    // Ola hit exactly that.
    //
    // So the answer is still the same either way, and the SCREEN says both
    // things: if the address is new, watch for the email; if it already has an
    // account, no new email is sent, sign in or reset the password. Nothing is
    // revealed, and nobody is left waiting for a message that is not coming.
    return NextResponse.json({
      ok: true,
      needsConfirmation: !created?.session,
      email,
      username,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Signup failed.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
