'use client'

/**
 * Tactix FM — what happened when you clicked the link in your email
 *
 * Clicking that link CONFIRMS the address and SIGNS THE BROWSER IN, then drops
 * the manager back on the front page. Nothing said so. Ola went through it
 * himself, saw the ordinary homepage, and could not tell whether it had
 * worked -- then found he had been signed in the whole time (chat 40).
 *
 * A first attempt read the answer out of the "#" in the address. That never
 * fired: the Supabase client takes those tokens for itself and clears the hash
 * before anything else can look. So this asks the plain question instead --
 * is this browser signed in? -- which is true however the person got here.
 */

import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

type Outcome =
  | { kind: 'signedIn' }
  | { kind: 'expired' }
  | { kind: 'error'; text: string }

export default function ConfirmBanner() {
  const [outcome, setOutcome] = useState<Outcome | null>(null)

  useEffect(() => {
    let cancelled = false

    // an error never signs anybody in, so read that before anything else
    const raw = window.location.hash.replace(/^#/, '')
    if (raw) {
      const params = new URLSearchParams(raw)
      const error = params.get('error')
      if (error) {
        // "expired" nearly always means a link clicked twice: they are good
        // once. Saying "invalid" sends people hunting for a problem that is
        // not there.
        setOutcome(
          params.get('error_code') === 'otp_expired'
            ? { kind: 'expired' }
            : {
                kind: 'error',
                text:
                  params.get('error_description')?.replace(/\+/g, ' ') ??
                  'That link did not work.',
              },
        )
        window.history.replaceState(null, '', window.location.pathname)
        return
      }
    }

    supabase.auth.getSession().then(({ data }) => {
      if (cancelled || !data.session) return
      setOutcome({ kind: 'signedIn' })
      window.history.replaceState(null, '', window.location.pathname)
    })

    return () => {
      cancelled = true
    }
  }, [])

  if (!outcome) return null

  if (outcome.kind === 'signedIn') {
    return (
      <div className="ce-banner good" role="status">
        <b>You&rsquo;re in.</b> Your club is waiting — name it and pick your
        eleven.
        <a href="/setup">Continue</a>
      </div>
    )
  }

  if (outcome.kind === 'expired') {
    return (
      <div className="ce-banner" role="status">
        <b>That link has already been used.</b> If you have confirmed your email
        already, just sign in.
        <a href="/login">Sign in</a>
      </div>
    )
  }

  return (
    <div className="ce-banner" role="alert">
      <b>That link did not work.</b> {outcome.text}
      <a href="/signup">Start again</a>
    </div>
  )
}
