'use client'

/**
 * Club Empire — Signup page  (/signup)
 *
 * Two things happen when the button is pressed:
 *   1. POST /api/signup   -- creates the account and claims a club
 *   2. signInWithPassword -- signs THIS browser in, so later pages know
 *                            who the user is
 *
 * Step 2 matters. The signup route runs on the server with the secret key,
 * which creates the account but leaves the browser signed out. Without the
 * sign-in, the club setup page would have no trustworthy way to tell who is
 * using it.
 */

import { useState } from 'react'
import Link from 'next/link'
import { supabase } from '../../lib/supabase'

interface SignupSuccess {
  username: string
  claimedClubName: string
  tier: string
  signedIn: boolean
}

export default function SignupPage() {
  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<SignupSuccess | null>(null)

  async function submit() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, username, password }),
      })
      const data = await res.json()
      if (!data.ok) {
        setError(data.error ?? 'Signup failed.')
        return
      }

      // the account exists; now sign this browser in
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email,
        password,
      })

      setDone({
        username: data.username,
        claimedClubName: data.claimedClubName,
        tier: data.tier,
        signedIn: !signInErr,
      })
    } catch {
      setError('Could not reach the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="ce-page">
      <style>{css}</style>

      <div className="ce-frame">
        <p className="ce-mark">Club Empire</p>

        {done ? (
          <section className="ce-done">
            <h1 className="ce-title">You&rsquo;re in.</h1>
            <p className="ce-lede">
              {done.username}, you have taken over {done.claimedClubName} in the{' '}
              {done.tier} league.
            </p>

            <dl className="ce-sheet">
              <div className="ce-row">
                <dt>Manager</dt>
                <dd>{done.username}</dd>
              </div>
              <div className="ce-row">
                <dt>Club</dt>
                <dd>{done.claimedClubName}</dd>
              </div>
              <div className="ce-row">
                <dt>League</dt>
                <dd>{done.tier}</dd>
              </div>
              <div className="ce-row">
                <dt>Signed in</dt>
                <dd>{done.signedIn ? 'Yes' : 'No'}</dd>
              </div>
            </dl>

            {!done.signedIn && (
              <p className="ce-error" role="alert">
                Your account was created but this device was not signed in. Use
                the login page to continue.
              </p>
            )}

            <Link
              className="ce-go"
              href={done.signedIn ? '/setup' : '/login'}
            >
              {done.signedIn ? 'Name your club' : 'Go to login'}
            </Link>
          </section>
        ) : (
          <section>
            <h1 className="ce-title">Claim a club.</h1>
            <p className="ce-lede">
              Every Bronze league has clubs running without a manager. Take one
              over and start building.
            </p>

            <div className="ce-fields">
              <label className="ce-field">
                <span>Manager name</span>
                <input
                  type="text"
                  value={username}
                  autoComplete="nickname"
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="What the league will call you"
                />
              </label>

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
                  autoComplete="new-password"
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters"
                />
              </label>
            </div>

            {error && (
              <p className="ce-error" role="alert">
                {error}
              </p>
            )}

            <button className="ce-go" onClick={submit} disabled={busy}>
              {busy ? 'Finding you a club' : 'Claim my club'}
            </button>

            <p className="ce-note">
              Free to join. You start in Bronze with 100,000 coins.
            </p>
          </section>
        )}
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

.ce-field input:focus {
  outline: none;
  border-bottom-color: var(--lamp);
}

.ce-field input:focus-visible {
  outline: 2px solid var(--lamp);
  outline-offset: 4px;
}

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
a.ce-go { display: block; text-align: center; text-decoration: none; box-sizing: border-box; }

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

.ce-sheet {
  margin: 0;
  border-top: 1px solid var(--rule);
}

.ce-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 1rem;
  padding: 0.85rem 0;
  border-bottom: 1px solid var(--rule);
}

.ce-row dt {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  color: var(--muted);
  font-size: 0.95rem;
}

.ce-row dd {
  margin: 0;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.15rem;
  text-align: right;
}

.ce-done .ce-lede { margin-bottom: 2rem; }
`
