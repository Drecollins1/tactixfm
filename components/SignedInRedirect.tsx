'use client'

/**
 * Tactix FM — already signed in? Straight to your club.  (chat 42)
 *
 * Dare: "I have to sign in every time I come online." He didn't: the phone
 * had remembered him all along. But tactixfm.com opens on the front door,
 * which showed "Sign in" to everyone, so he signed in again every visit.
 *
 * Put on the front door and the login page. If this phone already has a
 * session, it goes to /dashboard (which sends a half-set-up manager on to
 * /setup or /squad/select as before). No session, nothing happens.
 */

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '../lib/supabase'

/**
 * ONCE, NEVER IN A CIRCLE (chat 42, Dare: the sign-in page "blinking").
 *
 * A session that the phone still holds but the server no longer accepts sent
 * the manager round a loop: login sees a session and jumps to the club, the
 * club asks the server, is told the session is no good, and sends him back to
 * login, which sees the session again. On screen that is a flicker with no
 * way out.
 *
 * So the jump is allowed once. If we land back here within half a minute, the
 * session is not to be trusted: stay put and let him sign in.
 */
const KEY = 'ce-sent-to-club'

export default function SignedInRedirect() {
  const router = useRouter()
  useEffect(() => {
    let gone = false

    let bounced = false
    try {
      const last = Number(sessionStorage.getItem(KEY) ?? 0)
      bounced = Number.isFinite(last) && Date.now() - last < 30_000
    } catch {
      // a browser that refuses storage simply never jumps
      bounced = true
    }
    if (bounced) return

    supabase.auth.getSession().then(({ data }) => {
      if (gone || !data.session) return
      try {
        sessionStorage.setItem(KEY, String(Date.now()))
      } catch {
        return
      }
      router.replace('/dashboard')
    })

    return () => {
      gone = true
    }
  }, [router])
  return null
}
