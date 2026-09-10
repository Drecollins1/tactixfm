'use client'

/**
 * Club Empire — Squad  (/squad)
 *
 * The permanent squad screen: who is in the side, and how they play.
 *
 * Grouped by squad role rather than listed flat, because "who is in my XI"
 * is the question a manager actually opens this page to answer.
 *
 * The one-time player pick lives at /squad/select, not here.
 */

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useManager } from '../../lib/useManager'

interface Player {
  id: string
  name: string
  age: number
  position: string
  squad_role: string | null
  overall_rating: number
  potential_rating: number
  pace: number
  shooting: number
  passing: number
  defending: number
}

const ROLE_ORDER = ['Starting XI', 'Bench', 'Reserve']

const POSITION_ORDER = [
  'GK', 'CB', 'LB', 'RB',
  'CDM', 'CM', 'CAM', 'LM', 'RM',
  'ST', 'CF', 'LW', 'RW',
]

function byPosition(a: Player, b: Player) {
  const ai = POSITION_ORDER.indexOf(a.position)
  const bi = POSITION_ORDER.indexOf(b.position)
  if (ai !== bi) return ai - bi
  return b.overall_rating - a.overall_rating
}

export default function SquadPage() {
  const { loading: authLoading, signedIn } = useManager({ requireAuth: true })

  const [loading, setLoading] = useState(true)
  const [players, setPlayers] = useState<Player[]>([])
  const [clubName, setClubName] = useState('')
  const [squadPicked, setSquadPicked] = useState(true)
  const [formations, setFormations] = useState<string[]>([])
  const [tactics, setTactics] = useState<string[]>([])
  const [formation, setFormation] = useState('4-4-2')
  const [tactic, setTactic] = useState('balanced')
  const [savedFormation, setSavedFormation] = useState('4-4-2')
  const [savedTactic, setSavedTactic] = useState('balanced')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    if (!token) return

    try {
      const res = await fetch('/api/squad', {
        headers: { Authorization: `Bearer ${token}` },
      })
      const body = await res.json()

      if (!body.ok) {
        setError(body.error ?? 'Could not load your squad.')
        return
      }

      setClubName(body.club.name)
      setSquadPicked(body.club.squadPicked)
      setFormation(body.club.formation)
      setTactic(body.club.tactic)
      setSavedFormation(body.club.formation)
      setSavedTactic(body.club.tactic)
      setFormations(body.formations ?? [])
      setTactics(body.tactics ?? [])
      setPlayers((body.players ?? []) as Player[])
    } catch {
      setError('Could not reach the server. Check your connection.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!authLoading && signedIn) load()
  }, [authLoading, signedIn, load])

  const dirty = formation !== savedFormation || tactic !== savedTactic

  async function save() {
    setBusy(true)
    setError(null)
    setFlash(null)
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) {
        setError('Your session has expired. Sign in again.')
        return
      }

      const res = await fetch('/api/squad', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ formation, tactic }),
      })

      const body = await res.json()
      if (!body.ok) {
        setError(body.error ?? 'Could not save.')
        return
      }

      // take what the server confirmed, not what we sent
      setSavedFormation(body.formation)
      setSavedTactic(body.tactic)
      setFormation(body.formation)
      setTactic(body.tactic)
      setFlash('Tactics saved.')
    } catch {
      setError('Could not reach the server. Check your connection.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="ce-page">
      <style>{css}</style>

      <div className="ce-frame">
        <p className="ce-mark">Club Empire</p>

        {authLoading || loading ? (
          <p className="ce-lede">Loading your squad.</p>
        ) : error && players.length === 0 ? (
          <>
            <h1 className="ce-title">Something is wrong.</h1>
            <p className="ce-lede">{error}</p>
          </>
        ) : (
          <>
            <h1 className="ce-title">{clubName}</h1>
            <p className="ce-lede">{players.length} players.</p>

            {!squadPicked && (
              <p className="ce-callout">
                You have not picked your squad yet.{' '}
                <a href="/squad/select">Pick it now</a>.
              </p>
            )}

            <section className="ce-tactics">
              <label className="ce-select">
                <span>Formation</span>
                <select
                  value={formation}
                  onChange={(e) => setFormation(e.target.value)}
                >
                  {formations.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </label>

              <label className="ce-select">
                <span>Tactic</span>
                <select value={tactic} onChange={(e) => setTactic(e.target.value)}>
                  {tactics.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
            </section>

            {error && (
              <p className="ce-error" role="alert">
                {error}
              </p>
            )}
            {flash && <p className="ce-flash">{flash}</p>}

            <button className="ce-go" onClick={save} disabled={!dirty || busy}>
              {busy ? 'Saving' : dirty ? 'Save tactics' : 'Tactics saved'}
            </button>

            {ROLE_ORDER.map((role) => {
              const group = players
                .filter((p) => (p.squad_role ?? 'Reserve') === role)
                .sort(byPosition)

              if (group.length === 0) return null

              return (
                <section key={role}>
                  <h2 className="ce-h2">
                    {role} <span>{group.length}</span>
                  </h2>
                  <ul className="ce-list">
                    {group.map((p) => (
                      <li key={p.id}>
                        <span className="ce-pos">{p.position}</span>
                        <span className="ce-name">
                          {p.name}
                          <small>{p.age} yrs</small>
                        </span>
                        <span className="ce-rating">
                          {p.overall_rating}
                          <small>{p.potential_rating}</small>
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )
            })}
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

.ce-callout {
  margin: 0 0 1.75rem;
  padding: 0.8rem 0.9rem;
  background: var(--raised);
  border-left: 2px solid var(--lamp);
  font-size: 0.95rem;
  line-height: 1.5;
}

.ce-callout a { color: var(--lamp); }

.ce-tactics { display: flex; gap: 1rem; margin-bottom: 1.25rem; }

.ce-select { flex: 1; display: block; }

.ce-select span {
  display: block;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.9rem;
  color: var(--muted);
  margin-bottom: 0.35rem;
}

.ce-select select {
  width: 100%;
  box-sizing: border-box;
  background: var(--raised);
  color: var(--cream);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0.7rem 0.6rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.1rem;
}

.ce-select select:focus-visible { outline: 2px solid var(--lamp); outline-offset: 2px; }

.ce-go {
  width: 100%;
  margin-bottom: 2.5rem;
  background: var(--lamp);
  color: #14100A;
  border: 0;
  border-radius: 2px;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.1rem;
  padding: 0.85rem 1rem;
  cursor: pointer;
}

.ce-go:disabled { opacity: 0.35; cursor: default; }

.ce-go:focus-visible { outline: 2px solid var(--cream); outline-offset: 3px; }

.ce-error, .ce-flash {
  margin: 0 0 1rem;
  padding: 0.65rem 0.85rem;
  background: var(--raised);
  font-size: 0.95rem;
  line-height: 1.45;
}

.ce-error { border-left: 2px solid #D4674A; }
.ce-flash { border-left: 2px solid #2E7D52; }

.ce-h2 {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.05rem;
  color: var(--muted);
  margin: 0 0 0.5rem;
  padding-bottom: 0.4rem;
  border-bottom: 1px solid var(--rule);
  display: flex;
  justify-content: space-between;
}

.ce-h2 span { color: var(--lamp); }

.ce-list { list-style: none; margin: 0 0 2.25rem; padding: 0; }

.ce-list li {
  display: flex;
  align-items: center;
  gap: 0.85rem;
  padding: 0.6rem 0;
  border-bottom: 1px solid var(--rule);
}

.ce-pos {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.85rem;
  color: var(--muted);
  width: 2.6rem;
  flex: none;
}

.ce-name {
  flex: 1;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.1rem;
  display: flex;
  flex-direction: column;
}

.ce-name small {
  font-family: 'Barlow', system-ui, sans-serif;
  font-weight: 400;
  font-size: 0.8rem;
  color: var(--muted);
}

.ce-rating {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.4rem;
  text-align: right;
  display: flex;
  flex-direction: column;
  line-height: 1;
}

.ce-rating small {
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--muted);
  margin-top: 0.15rem;
}
`
