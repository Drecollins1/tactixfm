'use client'

/**
 * Club Empire — Squad  (/squad)
 *
 * The permanent squad screen: who is in the side, and how they play.
 *
 * STARTING XI (chat 39): tap players to put them in or take them out of the
 * Starting XI, then save. Only the Starting XI plays; the bench is filled
 * automatically with the best 7 of the rest (no substitutes exist yet).
 *
 * The formation picker is hidden for now: the match engine does not use
 * formation yet, and a control that does nothing would mislead managers.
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

interface XiRule {
  label: string
  positions: string[]
  min: number
  max: number
}

const XI_SIZE = 11

const POSITION_ORDER = [
  'GK', 'CB', 'LB', 'RB', 'LWB', 'RWB',
  'CDM', 'CM', 'CAM', 'LM', 'RM',
  'ST', 'CF', 'LW', 'RW',
]

function byPosition(a: Player, b: Player) {
  const ai = POSITION_ORDER.indexOf(a.position)
  const bi = POSITION_ORDER.indexOf(b.position)
  if (ai !== bi) return ai - bi
  return b.overall_rating - a.overall_rating
}

function sameSet(a: Set<string>, b: Set<string>) {
  if (a.size !== b.size) return false
  for (const x of a) if (!b.has(x)) return false
  return true
}

export default function SquadPage() {
  const { loading: authLoading, signedIn } = useManager({ requireAuth: true })

  const [loading, setLoading] = useState(true)
  const [players, setPlayers] = useState<Player[]>([])
  const [clubName, setClubName] = useState('')
  const [squadPicked, setSquadPicked] = useState(true)
  const [tactics, setTactics] = useState<string[]>([])
  const [tactic, setTactic] = useState('balanced')
  const [savedTactic, setSavedTactic] = useState('balanced')
  const [rules, setRules] = useState<XiRule[]>([])
  const [xi, setXi] = useState<Set<string>>(new Set())
  const [savedXi, setSavedXi] = useState<Set<string>>(new Set())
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

      const list = (body.players ?? []) as Player[]
      const current = new Set(
        list.filter((p) => p.squad_role === 'Starting XI').map((p) => p.id),
      )

      setClubName(body.club.name)
      setSquadPicked(body.club.squadPicked)
      setTactic(body.club.tactic)
      setSavedTactic(body.club.tactic)
      setTactics(body.tactics ?? [])
      setRules((body.xiRules ?? []) as XiRule[])
      setPlayers(list)
      setXi(current)
      setSavedXi(new Set(current))
    } catch {
      setError('Could not reach the server. Check your connection.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!authLoading && signedIn) load()
  }, [authLoading, signedIn, load])

  async function post(payload: Record<string, unknown>, done: string) {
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
        body: JSON.stringify(payload),
      })

      const body = await res.json()
      if (!body.ok) {
        setError(body.error ?? 'Could not save.')
        return
      }

      // re-read from the server rather than trusting what we sent
      await load()
      setFlash(done)
    } catch {
      setError('Could not reach the server. Check your connection.')
    } finally {
      setBusy(false)
    }
  }

  function toggle(id: string) {
    setFlash(null)
    setError(null)
    setXi((current) => {
      const next = new Set(current)
      if (next.has(id)) {
        next.delete(id)
      } else {
        if (next.size >= XI_SIZE) {
          setError('Your Starting XI is full. Take someone out first.')
          return current
        }
        next.add(id)
      }
      return next
    })
  }

  // ---- how the chosen XI measures up -----------------------------------
  const chosen = players.filter((p) => xi.has(p.id))
  const counts = rules.map((r) => {
    const n = chosen.filter((p) => r.positions.includes(p.position)).length
    return { ...r, n, ok: n >= r.min && n <= r.max }
  })
  const problem =
    xi.size !== XI_SIZE
      ? `Pick ${XI_SIZE} players (${xi.size} picked).`
      : counts.find((c) => !c.ok)
        ? (() => {
            const c = counts.find((x) => !x.ok)!
            const want = c.min === c.max ? `exactly ${c.min}` : `${c.min} to ${c.max}`
            return `Needs ${want} ${c.label}.`
          })()
        : null

  const xiChanged = !sameSet(xi, savedXi)
  const tacticChanged = tactic !== savedTactic

  const inXi = players.filter((p) => xi.has(p.id)).sort(byPosition)
  const others = players.filter((p) => !xi.has(p.id)).sort(byPosition)

  function row(p: Player) {
    const on = xi.has(p.id)
    const savedRole = p.squad_role ?? 'Reserve'
    return (
      <li key={p.id} className="pick">
        <button
          className={on ? 'ce-row on' : 'ce-row'}
          onClick={() => toggle(p.id)}
          aria-pressed={on}
        >
          <span className="ce-pos">{p.position}</span>
          <span className="ce-name">
            <span>
              {p.name}
              {!on && savedRole !== 'Starting XI' && (
                <span className="ce-tag">{savedRole}</span>
              )}
            </span>
            <small>{p.age} yrs</small>
          </span>
          <span className="ce-rating">
            {p.overall_rating}
            <small>{p.potential_rating}</small>
          </span>
        </button>
      </li>
    )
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

            <section className="ce-tactics ce-tactic">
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

            <button
              className="ce-go"
              onClick={() => post({ tactic }, 'Tactic saved.')}
              disabled={!tacticChanged || busy}
            >
              {busy ? 'Saving' : tacticChanged ? 'Save tactic' : 'Tactic saved'}
            </button>

            <h2 className="ce-h2">
              Starting XI <span>{xi.size}/{XI_SIZE}</span>
            </h2>

            <p className="ce-note">
              Tap a player to put them in or take them out. Only the Starting XI
              plays. The bench fills itself with your best 7 of the rest.
            </p>

            <div className="ce-counts">
              {counts.map((c) => (
                <span key={c.label} className={c.ok ? 'ce-count' : 'ce-count bad'}>
                  {c.label} {c.n}
                </span>
              ))}
            </div>

            {error && (
              <p className="ce-error" role="alert">
                {error}
              </p>
            )}
            {flash && <p className="ce-flash">{flash}</p>}

            <button
              className="ce-go"
              onClick={() => post({ startingXI: Array.from(xi) }, 'Starting XI saved.')}
              disabled={!xiChanged || problem !== null || busy}
            >
              {busy
                ? 'Saving'
                : !xiChanged
                  ? 'Starting XI saved'
                  : problem ?? 'Save Starting XI'}
            </button>

            <ul className="ce-list">{inXi.map(row)}</ul>

            <h2 className="ce-h2">
              Bench and reserves <span>{others.length}</span>
            </h2>
            <ul className="ce-list">{others.map(row)}</ul>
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
.ce-tactic { margin-bottom: 1rem; }

.ce-counts { display: flex; flex-wrap: wrap; gap: 0.4rem; margin: 0 0 1rem; }

.ce-count {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.85rem;
  padding: 0.2rem 0.5rem;
  border: 1px solid var(--rule);
  border-radius: 2px;
  color: var(--muted);
}

.ce-count.bad { color: var(--lamp); border-color: var(--lamp); }

.ce-note { font-size: 0.9rem; color: var(--muted); margin: 0 0 1rem; line-height: 1.5; }

.ce-list li.pick { padding: 0; }

.ce-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 0.85rem;
  padding: 0.6rem 0.5rem;
  background: transparent;
  border: 0;
  border-left: 2px solid transparent;
  color: var(--cream);
  text-align: left;
  cursor: pointer;
  font-family: inherit;
}

.ce-row.on { background: var(--raised); border-left-color: var(--lamp); }

.ce-row.on .ce-pos { color: var(--lamp); }

.ce-row:focus-visible { outline: 2px solid var(--lamp); outline-offset: -2px; }

.ce-tag {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.75rem;
  color: var(--muted);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0.05rem 0.35rem;
  margin-left: 0.4rem;
}
`
