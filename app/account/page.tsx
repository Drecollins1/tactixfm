'use client'

/**
 * Tactix FM — Your account  (/account)
 *
 * One thing only: leaving for good (chat 40, Ola's decision -- delete, not
 * deactivate). Keeping an account "deactivated" for someone who has asked you
 * to stop holding their data is a retention feature dressed as a privacy one.
 *
 * It asks for the password again and for the club's name to be typed out.
 * Neither is security theatre: this is the one action in the game that cannot
 * be undone, and the club's name is what makes a person stop and read.
 */

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { supabase } from '../../lib/supabase'
import { useManager } from '../../lib/useManager'

export default function AccountPage() {
  const router = useRouter()
  const { loading, signedIn, manager, club } = useManager({ requireAuth: true })

  const [password, setPassword] = useState('')
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [gone, setGone] = useState<string | null>(null)

  const clubName = club?.name ?? ''
  const nameMatches = clubName.length > 0 && typed.trim().toLowerCase() === clubName.toLowerCase()

  async function remove() {
    setBusy(true)
    setError(null)
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) {
        setError('Your session has expired. Sign in again.')
        return
      }

      const res = await fetch('/api/account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ password }),
      })
      const body = await res.json()

      if (!body.ok) {
        setError(body.error ?? 'Could not delete your account.')
        return
      }

      await supabase.auth.signOut()
      setGone(body.club ?? clubName)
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
        <p className="ce-mark">Tactix FM</p>

        {gone ? (
          <>
            <h1 className="ce-title">Your account is gone.</h1>
            <p className="ce-lede">
              {gone} is back in the league without a manager, and everything of
              yours has been deleted. Thanks for playing.
            </p>
            <Link className="ce-go" href="/">
              Back to the start
            </Link>
          </>
        ) : loading || !signedIn ? (
          <p className="ce-lede">Loading.</p>
        ) : (
          <>
            <h1 className="ce-title">Leave for good.</h1>
            <p className="ce-lede">
              This deletes your account and cannot be undone.
            </p>

            <ul className="ce-losing">
              <li>
                <b>{clubName || 'Your club'}</b> goes back to the league without
                a manager. Its players and its record stay; whatever you built or
                bought does not.
              </li>
              <li>
                Your coins go with you — {manager ? manager.coins.toLocaleString('en-GB') : '0'} of
                them.
              </li>
              <li>
                Your manager name, <b>{manager?.username ?? ''}</b>, is free for
                someone else.
              </li>
            </ul>

            <div className="ce-fields">
              <label className="ce-field">
                <span>Type your club&rsquo;s name to be sure</span>
                <input
                  type="text"
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  placeholder={clubName}
                />
              </label>

              <label className="ce-field">
                <span>Your password</span>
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

            <button
              className="ce-danger"
              onClick={remove}
              disabled={busy || !nameMatches || !password}
            >
              {busy ? 'Deleting' : 'Delete my account'}
            </button>

            <p className="ce-note">
              Changed your mind? <button className="ce-plain" onClick={() => router.back()}>Go back</button>.
            </p>
          </>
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
  --danger: #C0563E;

  min-height: 100dvh;
  background: var(--pitch);
  color: var(--cream);
  font-family: 'Barlow', system-ui, sans-serif;
  display: flex;
  justify-content: center;
  padding: 2rem 1.25rem 3rem;
}

.ce-frame { width: 100%; max-width: 28rem; }

.ce-mark {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  color: var(--muted);
  margin: 0 0 3rem;
}

.ce-title {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: clamp(2.3rem, 10vw, 3rem);
  line-height: 1;
  margin: 0 0 0.85rem;
}

.ce-lede { font-size: 1rem; line-height: 1.55; color: var(--muted); margin: 0 0 2rem; }

.ce-losing {
  list-style: none;
  margin: 0 0 2.5rem;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
}
.ce-losing li {
  font-size: 0.95rem;
  line-height: 1.5;
  color: var(--muted);
  padding-left: 0.9rem;
  border-left: 2px solid var(--rule);
}
.ce-losing b { color: var(--cream); }

.ce-fields { display: flex; flex-direction: column; gap: 1.5rem; }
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
  font-size: 1.1rem;
  padding: 0.35rem 0 0.55rem;
  border-radius: 0;
}
.ce-field input::placeholder { color: #4E6157; }
.ce-field input:focus { outline: none; border-bottom-color: var(--danger); }

.ce-danger {
  width: 100%;
  margin-top: 2.25rem;
  background: var(--danger);
  color: #FFF4F0;
  border: 0;
  border-radius: 2px;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.15rem;
  padding: 0.9rem 1rem;
  cursor: pointer;
}
.ce-danger:disabled { opacity: 0.4; cursor: default; }

.ce-go {
  display: inline-block;
  margin-top: 1.5rem;
  background: var(--lamp);
  color: #14100A;
  border-radius: 2px;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.1rem;
  padding: 0.8rem 1.4rem;
  text-decoration: none;
}

.ce-error {
  margin: 1.25rem 0 0;
  padding: 0.7rem 0.85rem;
  background: var(--raised);
  border-left: 2px solid var(--danger);
  font-size: 0.95rem;
  line-height: 1.45;
}

.ce-note { margin: 1.25rem 0 0; font-size: 0.9rem; color: var(--muted); }
.ce-plain {
  background: none;
  border: 0;
  padding: 0;
  color: var(--lamp);
  font: inherit;
  cursor: pointer;
  text-decoration: underline;
}
`
