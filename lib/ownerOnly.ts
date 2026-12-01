/**
 * Tactix FM — the owner gate
 *
 * One implementation of "is this Ola", used by every owner-only route.
 *
 * It was written out inline in /api/admin and copied nowhere, which was fine
 * while there was one such route. There are now three, and a gate that exists
 * in three places is a gate that will be subtly different in three places --
 * the kind of difference that is only noticed from the wrong side of it.
 *
 * TWO RULES, AND THEY ARE WHY THIS IS NOT JUST AN AUTH CHECK
 *
 * 1. WITH ALERT_MANAGER_ID UNSET, NOBODY GETS IN. Not "everybody", not "the
 *    first signed-in user" -- nobody, including Ola. A misconfigured
 *    environment must fail shut. It is the same manager id the failure
 *    alerts go to, so it is already set wherever it matters.
 *
 * 2. THE ANSWER IS 404, NEVER 401. An unauthorised caller should not learn
 *    that the route exists. The offers table sat open to the world for weeks
 *    (044) because nobody was looking at it; a 401 is an advertisement that
 *    there is something here worth looking at.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from './supabaseAdmin'

const OWNER = process.env.ALERT_MANAGER_ID ?? ''

/**
 * Null when the caller is the owner. Otherwise the response to return as-is.
 *
 * Deliberately shaped so the caller cannot forget to use it:
 *
 *   const no = await notTheOwner(request)
 *   if (no) return no
 */
export async function notTheOwner(request: Request): Promise<NextResponse | null> {
  const nope = () => NextResponse.json({ ok: false }, { status: 404 })

  if (!OWNER) return nope()

  const header = request.headers.get('authorization') ?? ''
  const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
  if (!token) return nope()

  const { data } = await supabaseAdmin.auth.getUser(token)
  if (!data?.user || data.user.id !== OWNER) return nope()

  return null
}
