'use client'

/**
 * Tactix FM — what happened when you clicked the link in your email
 *
 * Supabase sends a confirmed manager back to the site with the answer after a
 * "#" -- a fragment the browser keeps to itself and never sends to the server.
 * Nothing read it, so a manager who had just confirmed his address landed on
 * the front page with a bare "#" in the address bar and no word of what had
 * happened. Ola went through it and could not tell whether it had worked.
 *
 * This reads that fragment and says so plainly: confirmed, expired, or already
 * used. It then tidies the address bar, so a refresh does not show a stale
 * message.
 */

import { useEffect, useState } from 'react'

type Outcome =
  | { kind: 'confirmed' }
  | { kind: 'expired' }
  | { kind: 'error'; text: string }

export default function ConfirmBanner() {
  const [outcome, setOutcome] = useState<Outcome | null>(null)

  useEffect(() => {
    const raw = window.location.hash.replace(/^#/, '')
    if (!raw) return

    const params = new URLSearchParams(raw)
    const error = params.get('error')
    const code = params.get('error_code')
    const token = params.get('access_token')
    const type = params.get('type')

    if (error) {
      // An expired link is nearly always a link that has ALREADY been used --
      // they are good once. Saying "invalid" would send someone hunting for a
      // problem that is not there.
      if (code === 'otp_expired') setOutcome({ kind: 'expired' })
      else {
        setOutcome({
          kind: 'error',
          text: params.get('error_description')?.replace(/\+/g, ' ') ?? 'That link did not work.',
        })
      }
    } else if (token || type === 'signup' || type === 'magiclink') {
      setOutcome({ kind: 'confirmed' })
    }

    // leave the address bar clean either way
    window.history.replaceState(null, '', window.location.pathname)
  }, [])

  if (!outcome) return null

  if (outcome.kind === 'confirmed') {
    return (
      <div className="ce-banner good" role="status">
        <b>Your email is confirmed.</b> Sign in and your club is waiting.
        <a href="/login">Sign in</a>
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
