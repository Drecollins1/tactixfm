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

export default function SignedInRedirect() {
  const router = useRouter()
  useEffect(() => {
    let gone = false
    supabase.auth.getSession().then(({ data }) => {
      if (!gone && data.session) router.replace('/dashboard')
    })
    return () => {
      gone = true
    }
  }, [router])
  return null
}
