'use client'

/**
 * Tactix FM — Club setup  (/setup)
 *
 * Uses the shared useManager hook rather than working out the session for
 * itself. requireAuth sends signed-out visitors to /login.
 */

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '../../lib/supabase'
import { useManager } from '../../lib/useManager'

export default function SetupPage() {
  const { loading, signedIn, club, refresh, error: authError } = useManager({
    requireAuth: true,
  })

  const [clubName, setClubName] = useState('')
  const [badge, setBadge] = useState('#1F7A4D')
  const [homeKit, setHomeKit] = useState('#1F7A4D')
  const [awayKit, setAwayKit] = useState('#EDE7D9')

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const router = useRouter()

  /**
   * Setup is one-time, and now it is also the last thing asked of a new
   * manager (chat 59). Picking eighteen players from a pool of thirty used
   * to stand here; the squad is given with the club, so there is nowhere to
   * send him but his own dashboard.
   *
   * `?welcome=1` is how the dashboard knows to say his squad is ready. It
   * is a one-time greeting, not a state -- a refresh without the parameter
   * simply shows the dashboard, which is the right behaviour for a line
   * that has already been read.
   */
  useEffect(() => {
    if (loading || !club || !club.setup_completed_at) return
    router.replace('/dashboard?welcome=1')
  }, [loading, club, router])

  async function save() {
    setBusy(true)
    setError(null)
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token

      if (!token) {
        setError('Your session has expired. Sign in again.')
        return
      }

      const res = await fetch('/api/club-setup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          clubName,
          badgeColor: badge,
          homeKitColor: homeKit,
          awayKitColor: awayKit,
        }),
      })

      const result = await res.json()
      if (!result.ok) {
        setError(result.error ?? 'Could not save your club.')
        return
      }

      // re-read from the server rather than assuming what was saved
      await refresh()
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

        {loading ? (
          <p className="ce-lede">Checking your account.</p>
        ) : !signedIn ? (
          <p className="ce-lede">Sending you to the login page.</p>
        ) : authError ? (
          <section>
            <h1 className="ce-title">Something is wrong.</h1>
            <p className="ce-lede">{authError}</p>
          </section>
        ) : !club ? (
          <section>
            <h1 className="ce-title">No club yet.</h1>
            <p className="ce-lede">
              You have not claimed a club. Go back to signup and claim one.
            </p>
          </section>
        ) : club.setup_completed_at ? (
          <section>
            <h1 className="ce-title">{club.name}.</h1>
            <p className="ce-lede">
              Your club is set up. Taking you on now.
            </p>

            <dl className="ce-sheet">
              <div className="ce-row">
                <dt>Badge</dt>
                <dd>
                  <span
                    className="ce-chip"
                    style={{ background: club.badge_color ?? '#000' }}
                  />
                  {club.badge_color}
                </dd>
              </div>
              <div className="ce-row">
                <dt>Home kit</dt>
                <dd>
                  <span
                    className="ce-chip"
                    style={{ background: club.home_kit_color ?? '#000' }}
                  />
                  {club.home_kit_color}
                </dd>
              </div>
              <div className="ce-row">
                <dt>Away kit</dt>
                <dd>
                  <span
                    className="ce-chip"
                    style={{ background: club.away_kit_color ?? '#000' }}
                  />
                  {club.away_kit_color}
                </dd>
              </div>
            </dl>
          </section>
        ) : (
          <section>
            <h1 className="ce-title">Name your club.</h1>
            <p className="ce-lede">
              You took over {club.name}. Give it your own name and colours.
              This is a one-time choice.
            </p>

            <div className="ce-fields">
              <label className="ce-field">
                <span>Club name</span>
                <input
                  type="text"
                  value={clubName}
                  maxLength={30}
                  onChange={(e) => setClubName(e.target.value)}
                  placeholder="3 to 30 characters"
                />
              </label>

              <div className="ce-swatches">
                <label className="ce-swatch">
                  <span>Badge</span>
                  <input
                    type="color"
                    value={badge}
                    onChange={(e) => setBadge(e.target.value)}
                  />
                </label>

                <label className="ce-swatch">
                  <span>Home kit</span>
                  <input
                    type="color"
                    value={homeKit}
                    onChange={(e) => setHomeKit(e.target.value)}
                  />
                </label>

                <label className="ce-swatch">
                  <span>Away kit</span>
                  <input
                    type="color"
                    value={awayKit}
                    onChange={(e) => setAwayKit(e.target.value)}
                  />
                </label>
              </div>
            </div>

            {error && (
              <p className="ce-error" role="alert">
                {error}
              </p>
            )}

            <button className="ce-go" onClick={save} disabled={busy}>
              {busy ? 'Saving' : 'Save my club'}
            </button>
          </section>
        )}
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
  letter-spacing: 0.02em;
  color: var(--muted);
  margin: 0 0 3.5rem;
}

.ce-title {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: clamp(2.4rem, 11vw, 3.2rem);
  line-height: 0.95;
  letter-spacing: -0.01em;
  margin: 0 0 0.85rem;
}

.ce-lede {
  font-size: 1rem;
  line-height: 1.55;
  color: var(--muted);
  margin: 0 0 2.5rem;
  max-width: 34ch;
}

.ce-fields { display: flex; flex-direction: column; gap: 2rem; }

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
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.5rem;
  padding: 0.35rem 0 0.55rem;
  border-radius: 0;
}

.ce-field input::placeholder {
  color: #4E6157;
  font-weight: 500;
  font-size: 1.1rem;
}

.ce-field input:focus { outline: none; border-bottom-color: var(--lamp); }

.ce-field input:focus-visible { outline: 2px solid var(--lamp); outline-offset: 4px; }

.ce-swatches { display: flex; gap: 1.25rem; }

.ce-swatch { flex: 1; display: block; }

.ce-swatch span {
  display: block;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.95rem;
  color: var(--muted);
  margin-bottom: 0.45rem;
}

.ce-swatch input {
  width: 100%;
  height: 3.25rem;
  padding: 0;
  background: transparent;
  border: 1px solid var(--rule);
  border-radius: 2px;
  cursor: pointer;
}

.ce-swatch input:focus-visible { outline: 2px solid var(--lamp); outline-offset: 3px; }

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

.ce-sheet { margin: 0; border-top: 1px solid var(--rule); }

.ce-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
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
  display: flex;
  align-items: center;
  gap: 0.6rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.05rem;
}

.ce-chip {
  display: inline-block;
  width: 1.35rem;
  height: 1.35rem;
  border-radius: 2px;
  border: 1px solid var(--rule);
}
`
