'use client'

/**
 * Club Empire — Fixtures  (/fixtures)
 *
 * The manager's own season, grouped by matchday. Six matches a day Monday to
 * Saturday, two on Sunday, which is a lot to scan as a flat list -- the day
 * headings are what make it readable on a phone.
 *
 * Match simulation is not built yet, so this shows real status rather than
 * buttons that would do nothing when pressed.
 */

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useManager } from '../../lib/useManager'

interface Fixture {
  id: string
  round: number | null
  kickoff: string | null
  status: string
  atHome: boolean
  opponent: string
  us: number | null
  them: number | null
  outcome: 'W' | 'D' | 'L' | null
}

const DAY_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
})

const TIME_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

/** Group key: the calendar day in Lagos, not in the reader's own zone. */
const DAY_KEY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Lagos',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export default function FixturesPage() {
  const { loading: authLoading, signedIn } = useManager({ requireAuth: true })

  const [loading, setLoading] = useState(true)
  const [fixtures, setFixtures] = useState<Fixture[]>([])
  const [clubName, setClubName] = useState('')
  const [now, setNow] = useState<number>(Date.now())
  const [playing, setPlaying] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    if (!token) return

    try {
      const res = await fetch('/api/fixtures', {
        headers: { Authorization: `Bearer ${token}` },
      })
      const body = await res.json()

      if (!body.ok) {
        setError(body.error ?? 'Could not load your fixtures.')
        return
      }

      setClubName(body.clubName)
      setFixtures((body.fixtures ?? []) as Fixture[])
      if (body.now) setNow(new Date(body.now).getTime())
    } catch {
      setError('Could not reach the server. Check your connection.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!authLoading && signedIn) load()
  }, [authLoading, signedIn, load])

  async function play(matchId: string) {
    setPlaying(matchId)
    setError(null)
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) {
        setError('Your session has expired. Sign in again.')
        return
      }

      const res = await fetch('/api/play', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ matchId }),
      })

      const body = await res.json()
      if (!body.ok) {
        setError(body.error ?? 'Could not play the match.')
        return
      }

      // re-read from the server rather than patching the row by hand
      await load()
    } catch {
      setError('Could not reach the server. Check your connection.')
    } finally {
      setPlaying(null)
    }
  }

  function statusLabel(f: Fixture) {
    if (f.status === 'completed') return 'Result'
    if (!f.kickoff) return 'To be confirmed'
    const kickoff = new Date(f.kickoff).getTime()
    if (kickoff <= now) return 'Kicking off'
    return TIME_FORMAT.format(new Date(f.kickoff))
  }

  // group into matchdays, preserving the order the server sent
  const days: { key: string; label: string; games: Fixture[] }[] = []
  for (const f of fixtures) {
    if (!f.kickoff) continue
    const d = new Date(f.kickoff)
    const key = DAY_KEY.format(d)
    let bucket = days.find((x) => x.key === key)
    if (!bucket) {
      bucket = { key, label: DAY_FORMAT.format(d), games: [] }
      days.push(bucket)
    }
    bucket.games.push(f)
  }

  return (
    <main className="ce-page">
      <style>{css}</style>

      <div className="ce-frame">
        <p className="ce-mark">Club Empire</p>

        {authLoading || loading ? (
          <p className="ce-lede">Loading your fixtures.</p>
        ) : error ? (
          <>
            <h1 className="ce-title">Something is wrong.</h1>
            <p className="ce-lede">{error}</p>
          </>
        ) : fixtures.length === 0 ? (
          <>
            <h1 className="ce-title">No fixtures.</h1>
            <p className="ce-lede">
              Your club has no matches scheduled yet.
            </p>
          </>
        ) : (
          <>
            <h1 className="ce-title">Fixtures</h1>
            <p className="ce-lede">
              {clubName} &middot; {fixtures.length} matches. All times WAT.
            </p>

            {error && (
              <p className="ce-error" role="alert">
                {error}
              </p>
            )}

            {days.map((day) => (
              <section key={day.key}>
                <h2 className="ce-h2">{day.label}</h2>
                <ul className="ce-list">
                  {day.games.map((f) => (
                    <li key={f.id} className={f.outcome ? 'played' : ''}>
                      <span className="ce-round">{f.round}</span>
                      <span className="ce-where">{f.atHome ? 'H' : 'A'}</span>
                      <span className="ce-opp">{f.opponent}</span>
                      {f.status === 'live' ? (
                        <a className="ce-result" href={`/match/${f.id}`}>
                          <span className="ce-live">LIVE</span>
                        </a>
                      ) : f.outcome ? (
                        <a className="ce-result" href={`/match/${f.id}`}>
                          <span className={`ce-outcome ${f.outcome}`}>
                            {f.outcome}
                          </span>
                          {f.us}&ndash;{f.them}
                        </a>
                      ) : f.status === 'scheduled' &&
                        f.kickoff &&
                        new Date(f.kickoff).getTime() <= now ? (
                        <button
                          className="ce-play"
                          onClick={() => play(f.id)}
                          disabled={playing !== null}
                        >
                          {playing === f.id ? 'Playing' : 'Play'}
                        </button>
                      ) : (
                        <span className="ce-time">{statusLabel(f)}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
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

  min-height: 100dvh;
  background: var(--pitch);
  color: var(--cream);
  font-family: 'Barlow', system-ui, sans-serif;
  display: flex;
  justify-content: center;
  padding: 2rem 1.25rem 3rem;
}

.ce-frame { width: 100%; max-width: 30rem; }

.ce-mark {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  color: var(--muted);
  margin: 0 0 2.5rem;
}

.ce-title {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: clamp(2.2rem, 10vw, 3rem);
  line-height: 1;
  margin: 0 0 0.4rem;
}

.ce-lede { font-size: 0.95rem; color: var(--muted); margin: 0 0 2rem; }

.ce-h2 {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1rem;
  color: var(--lamp);
  margin: 0 0 0.4rem;
  padding-bottom: 0.35rem;
  border-bottom: 1px solid var(--rule);
}

.ce-list { list-style: none; margin: 0 0 2rem; padding: 0; }

.ce-list li {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  padding: 0.65rem 0;
  border-bottom: 1px solid var(--rule);
}

.ce-list li.played { opacity: 0.75; }

.ce-round {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.85rem;
  color: var(--muted);
  width: 1.5rem;
  flex: none;
  text-align: right;
}

.ce-where {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.8rem;
  color: var(--lamp);
  border: 1px solid var(--rule);
  padding: 0.05rem 0.35rem;
  border-radius: 2px;
  flex: none;
}

.ce-opp {
  flex: 1;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.1rem;
}

.ce-time {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.95rem;
  color: var(--muted);
  flex: none;
}

.ce-result {
  color: var(--cream);
  text-decoration: none;
  display: flex;
  align-items: center;
  gap: 0.45rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.05rem;
  flex: none;
}

.ce-outcome {
  font-size: 0.85rem;
  width: 1.4rem;
  height: 1.4rem;
  display: grid;
  place-items: center;
  border-radius: 2px;
  background: var(--rule);
}

.ce-play {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  background: var(--lamp);
  color: #14100A;
  border: 0;
  border-radius: 2px;
  padding: 0.4rem 0.85rem;
  cursor: pointer;
  flex: none;
}

.ce-play:disabled { opacity: 0.4; cursor: default; }

.ce-play:focus-visible { outline: 2px solid var(--cream); outline-offset: 2px; }

.ce-error {
  margin: -1rem 0 1.5rem;
  padding: 0.7rem 0.85rem;
  background: var(--raised);
  border-left: 2px solid #D4674A;
  font-size: 0.95rem;
  line-height: 1.45;
}

.ce-outcome.W { background: #2E7D52; }
.ce-outcome.D { background: #4A5A50; }
.ce-outcome.L { background: #7A3B2E; }

a.ce-result:hover .ce-outcome,
a.ce-result:focus-visible .ce-outcome { outline: 1px solid var(--lamp); }

a.ce-result:focus-visible { outline: 2px solid var(--lamp); outline-offset: 3px; }

.ce-live {
  background: #C0392B;
  color: #fff;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.8rem;
  letter-spacing: 0.06em;
  padding: 0.15rem 0.45rem;
  border-radius: 2px;
}
`
