'use client'

/**
 * Tactix FM — Confirm your email with a code  (/confirm)
 *
 * A LINK IN AN EMAIL IS NOT RELIABLE ON A PHONE (chat 40, Ola's decision after
 * hitting it repeatedly). Yahoo's app -- and plenty of others -- open links in
 * their own built-in browser, which does not share a session with the browser
 * the person actually uses. The confirmation happens in a window that is then
 * thrown away, so it looks as though nothing worked. Ola had to copy the link
 * out and paste it into Chrome every single time.
 *
 * A six-digit code sidesteps all of it. Nothing to tap, nothing for a mail app
 * to mangle, and it works the same on every phone and every provider.
 *
 * The address is carried here from the signup page, but it can be typed in
 * too, so someone who comes back tomorrow on a different device can still
 * finish.
 *
 * Note on the error wording below: Supabase cannot tell us whether a code was
 * wrong or merely old, so this page no longer pretends to know.
 */

import { Suspense, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { supabase } from '../../lib/supabase'

function ConfirmForm() {
  const router = useRouter()
  const params = useSearchParams()

  const [email, setEmail] = useState(params.get('email') ?? '')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [resent, setResent] = useState(false)

  async function confirm() {
    setBusy(true)
    setError(null)
    try {
      const { error: verifyErr } = await supabase.auth.verifyOtp({
        email: email.trim().toLowerCase(),
        token: code.trim(),
        type: 'signup',
      })

      if (verifyErr) {
        // ONE MESSAGE, BECAUSE SUPABASE ONLY GIVES US ONE ANSWER. A mistyped
        // code and a stale code both come back as "Token has expired or is
        // invalid", so the old test for the word "expired" matched BOTH and
        // told people their code had run out when they had simply fumbled a
        // digit. Chat 40 lost a long stretch chasing that (the real fault
        // then was an 8-digit code typed into a 6-digit box, and the wording
        // sent us looking in the wrong place entirely). The way out is the
        // same whichever it is: look again, or send another.
        setError(
          'That code did not work. It may be mistyped, or it may have expired — check it, or send another below.',
        )
        return
      }

      // verifying signs this browser in, so straight on to naming the club
      router.replace('/setup')
    } catch {
      setError('Could not reach the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  async function resend() {
    setBusy(true)
    setError(null)
    setResent(false)
    try {
      const { error: resendErr } = await supabase.auth.resend({
        type: 'signup',
        email: email.trim().toLowerCase(),
      })
      if (resendErr) {
        // Supabase's own wording leaks internals ("For security purposes, you
        // can only request this after 47 seconds"). Say the useful part.
        const m = resendErr.message.toLowerCase()
        setError(
          m.includes('security purposes') || m.includes('rate limit')
            ? 'Too many requests just now. Wait a minute, then try again.'
            : 'Could not send a new code. Try again in a moment.',
        )
        return
      }
      setResent(true)
    } catch {
      setError('Could not reach the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h1 className="ce-title">Enter your code.</h1>
      <p className="ce-lede">
        We have emailed you a six-digit code. Type it in and your club is
        waiting.
      </p>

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
          <span>Code</span>
          <input
            type="text"
            value={code}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            placeholder="123456"
          />
        </label>
      </div>

      {error && (
        <p className="ce-error" role="alert">
          {error}
        </p>
      )}

      {/* SAY IT AT THE MOMENT IT BECOMES TRUE. Supabase keeps one confirmation
          token per person, so sending another code overwrites the last one.
          Until now nothing on this page said so, and a manager on 6 November
          sat with two of our emails in his Yahoo inbox typing the code from
          the first -- which the page could only answer with "mistyped, or
          expired", sending him back to look at the wrong message again. */}
      {resent && (
        <p className="ce-note" role="status">
          A new code is on its way. Use that one — the older code has stopped
          working.
        </p>
      )}

      <button
        className="ce-go"
        onClick={confirm}
        disabled={busy || code.length !== 6 || !email}
      >
        {busy ? 'Checking' : 'Confirm'}
      </button>

      {/* A BUTTON, NOT A WORD IN A SENTENCE (chat 42). This was plain text at
          the end of the spam note, so a manager who never got his code did not
          see that he could ask for another one. */}
      <button
        className="ce-again"
        onClick={() => void resend()}
        disabled={busy || !email}
      >
        {busy ? 'Working' : 'Send another code'}
      </button>

      <p className="ce-note">
        No code? Look in your spam folder — it comes from hello@tactixfm.com. A
        code can take a few minutes to arrive. If you ask for another, only the
        newest one works, so use the most recent email.
      </p>

      <p className="ce-note">
        Already confirmed? <Link href="/login">Sign in</Link>.
      </p>
    </>
  )
}

export default function ConfirmPage() {
  return (
    <main className="ce-page">
      <style>{css}</style>
      <div className="ce-frame">
        <p className="ce-mark">Tactix FM</p>
        <Suspense fallback={<p className="ce-lede">Loading.</p>}>
          <ConfirmForm />
        </Suspense>
      </div>
    </main>
  )
}

const css = `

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
  color: var(--muted);
  margin: 0 0 3rem;
}

.ce-title {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: clamp(2.4rem, 11vw, 3.2rem);
  line-height: 0.98;
  margin: 0 0 0.85rem;
}

.ce-lede {
  font-size: 1rem;
  line-height: 1.55;
  color: var(--muted);
  margin: 0 0 2.5rem;
  max-width: 34ch;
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
.ce-go:disabled { opacity: 0.5; cursor: default; }

.ce-error {
  margin: 1.5rem 0 0;
  padding: 0.7rem 0.85rem;
  background: var(--raised);
  border-left: 2px solid #D4674A;
  font-size: 0.95rem;
  line-height: 1.45;
}

.ce-again {
  width: 100%;
  margin-top: 1rem;
  background: transparent;
  color: var(--cream);
  border: 1px solid var(--rule);
  border-radius: 2px;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.05rem;
  padding: 0.85rem 1rem;
  cursor: pointer;
}

.ce-again:disabled { opacity: 0.5; cursor: default; }
.ce-again:focus-visible { outline: 2px solid var(--lamp); outline-offset: 3px; }

.ce-note {
  margin: 1.25rem 0 0;
  font-size: 0.9rem;
  line-height: 1.55;
  color: var(--muted);
}
.ce-note a { color: var(--lamp); }

.ce-plain {
  background: none;
  border: 0;
  padding: 0;
  color: var(--lamp);
  font: inherit;
  cursor: pointer;
  text-decoration: underline;
}
.ce-plain:disabled { opacity: 0.5; cursor: default; }
`
