'use client'

/**
 * Tactix FM — Login  (/login)
 *
 * Signs an existing manager back in and sends them to /setup, which shows
 * their club if setup is done, or the naming form if it is not. That becomes
 * the dashboard once the dashboard exists.
 */

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '../../lib/supabase'
import SignedInRedirect from '../../components/SignedInRedirect'

export default function LoginPage() {
  const router = useRouter()
  /**
   * Where to go once signed in. /setup unless ?next= asks otherwise, and only
   * ever a path on this site -- an open redirect is how a sign-in page gets
   * used to send somebody somewhere that merely looks like it (chat 43).
   *
   * Read off the address at the moment of signing in rather than through
   * useSearchParams, which would put this page behind a Suspense boundary to
   * be prerendered at all. The value is wanted once, in an event handler.
   */
  function where(): string {
    if (typeof window === 'undefined') return '/setup'
    const asked = new URLSearchParams(window.location.search).get('next') ?? ''
    const safe =
      asked.startsWith('/') && !asked.startsWith('//') && /^[A-Za-z0-9/_-]*$/.test(asked)
    return safe ? asked : '/setup'
  }
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function signIn() {
    setBusy(true)
    setError(null)
    try {
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      })

      if (signInErr) {
        // Supabase returns the same message for a wrong password and an
        // unknown email, on purpose -- it stops people fishing for which
        // addresses are registered.
        setError('That email and password do not match an account.')
        return
      }

      router.push(where())
    } catch {
      setError('Could not reach the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="ce-page">
      <style>{css}</style>
      {/* already signed in on this phone: no need to sign in again (chat 42) */}
      <SignedInRedirect />

      <div className="ce-frame">
        <p className="ce-mark">Tactix FM</p>

        <h1 className="ce-title">Back to work.</h1>
        <p className="ce-lede">Sign in to pick up where your club left off.</p>

        <div className="ce-fields">
          <label className="ce-field">
            <span>Email</span>
            <input
              type="email"
              value={email}
              autoComplete="email"
              inputMode="email"
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
            />
          </label>

          <label className="ce-field">
            <span>Password</span>
            <input
              type="password"
              value={password}
              autoComplete="current-password"
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Your password"
            />
          </label>
        </div>

        {error && (
          <p className="ce-error" role="alert">
            {error}
          </p>
        )}

        <button className="ce-go" onClick={signIn} disabled={busy}>
          {busy ? 'Signing in' : 'Sign in'}
        </button>

        <p className="ce-note">
          No club yet? <a href="/signup">Claim one</a>.
        </p>
      </div>
    </main>
  )
}

const css = `
@import url('https://fonts.googleapis.com/css2?family=Barlow:wght@400;500&family=Barlow+Semi+Condensed:wght@500;600;700&display=swap');

.ce-page {
  --pitch:  #0B1712;
  --raised: #132019;
  --rule:   #26372D;
  --cream:  #EDE7D9;
  --muted:  #869A8D;
  --lamp:   #E9A13B;

  min-height: 100dvh;
  background: var(--pitch);
  color: var(--cream);
  font-family: 'Barlow', system-ui, sans-serif;
  display: flex;
  justify-content: center;
  padding: 2rem 1.25rem 3rem;
}

.ce-frame { width: 100%; max-width: 26rem; }

.ce-mark {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  letter-spacing: 0.02em;
  color: var(--muted);
  margin: 0 0 3.5rem;
}

.ce-title {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: clamp(2.6rem, 12vw, 3.4rem);
  line-height: 0.95;
  letter-spacing: -0.01em;
  margin: 0 0 0.85rem;
}

.ce-lede {
  font-size: 1rem;
  line-height: 1.55;
  color: var(--muted);
  margin: 0 0 2.5rem;
  max-width: 32ch;
}

.ce-fields { display: flex; flex-direction: column; gap: 1.75rem; }

.ce-field { display: block; }

.ce-field span {
  display: block;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.95rem;
  color: var(--muted);
  margin-bottom: 0.4rem;
}

.ce-field input {
  width: 100%;
  box-sizing: border-box;
  background: transparent;
  border: 0;
  border-bottom: 1px solid var(--rule);
  color: var(--cream);
  font-family: inherit;
  font-size: 1.15rem;
  padding: 0.35rem 0 0.55rem;
  border-radius: 0;
}

.ce-field input::placeholder { color: #4E6157; }

.ce-field input:focus { outline: none; border-bottom-color: var(--lamp); }

.ce-field input:focus-visible { outline: 2px solid var(--lamp); outline-offset: 4px; }

.ce-go {
  width: 100%;
  margin-top: 2.5rem;
  background: var(--lamp);
  color: #14100A;
  border: 0;
  border-radius: 2px;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.2rem;
  padding: 0.95rem 1rem;
  cursor: pointer;
}

.ce-go:disabled { opacity: 0.55; cursor: default; }

.ce-go:focus-visible { outline: 2px solid var(--cream); outline-offset: 3px; }

.ce-error {
  margin: 1.5rem 0 0;
  padding: 0.7rem 0.85rem;
  background: var(--raised);
  border-left: 2px solid #D4674A;
  color: var(--cream);
  font-size: 0.95rem;
  line-height: 1.45;
}

.ce-note {
  margin: 1.5rem 0 0;
  font-size: 0.9rem;
  line-height: 1.5;
  color: var(--muted);
}

.ce-note a { color: var(--lamp); }
`
