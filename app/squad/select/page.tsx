'use client'

/**
 * Club Empire — Squad selection  (/squad)
 *
 * Pick 18 players from a pool of 30. The remaining 7 of the 25-man squad are
 * added automatically as reserves.
 *
 * The counters at the top are the important part of this screen: a manager
 * should never get to the end and be told they cannot field a team.
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { supabase } from '../../../lib/supabase'
import { useManager } from '../../../lib/useManager'

const PICK_COUNT = 18

const GROUPS = [
  { key: 'GK', label: 'Keepers', positions: ['GK'], min: 2 },
  { key: 'DEF', label: 'Defenders', positions: ['CB', 'LB', 'RB'], min: 5 },
  {
    key: 'MID',
    label: 'Midfielders',
    positions: ['CDM', 'CM', 'CAM', 'LM', 'RM'],
    min: 5,
  },
  { key: 'FWD', label: 'Forwards', positions: ['ST', 'CF', 'LW', 'RW'], min: 3 },
] as const

interface PoolPlayer {
  pool_id: number
  name: string
  age: number
  position: string
  overall_rating: number
  potential_rating: number
  pace: number
  shooting: number
  passing: number
  defending: number
}

function groupOf(position: string) {
  return GROUPS.find((g) => (g.positions as readonly string[]).includes(position))
}

export default function SquadPage() {
  const { loading: authLoading, signedIn } = useManager({ requireAuth: true })

  const [loadingPool, setLoadingPool] = useState(true)
  const [pool, setPool] = useState<PoolPlayer[]>([])
  const [clubName, setClubName] = useState('')
  const [alreadySelected, setAlreadySelected] = useState(false)
  const [picked, setPicked] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<{ squadSize: number } | null>(null)

  const loadPool = useCallback(async () => {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    if (!token) return

    try {
      const res = await fetch('/api/squad-pool', {
        headers: { Authorization: `Bearer ${token}` },
      })
      const body = await res.json()

      if (!body.ok) {
        setError(body.error ?? 'Could not load your pool.')
        return
      }

      setClubName(body.clubName ?? '')
      setAlreadySelected(Boolean(body.alreadySelected))
      setPool((body.pool ?? []) as PoolPlayer[])
    } catch {
      setError('Could not reach the server. Check your connection.')
    } finally {
      setLoadingPool(false)
    }
  }, [])

  useEffect(() => {
    if (!authLoading && signedIn) loadPool()
  }, [authLoading, signedIn, loadPool])

  function toggle(id: number) {
    setError(null)
    setPicked((current) =>
      current.includes(id)
        ? current.filter((x) => x !== id)
        : current.length >= PICK_COUNT
          ? current
          : [...current, id],
    )
  }

  const counts = GROUPS.map((g) => ({
    ...g,
    count: picked.filter((id) => {
      const p = pool.find((x) => x.pool_id === id)
      return p ? (g.positions as readonly string[]).includes(p.position) : false
    }).length,
  }))

  const shortfalls = counts.filter((c) => c.count < c.min)
  const canSave = picked.length === PICK_COUNT && shortfalls.length === 0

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

      const res = await fetch('/api/squad-select', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ picks: picked }),
      })

      const body = await res.json()
      if (!body.ok) {
        setError(body.error ?? 'Could not save your squad.')
        return
      }

      setSaved({ squadSize: body.squadSize })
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

        {authLoading || loadingPool ? (
          <p className="ce-lede">Loading your pool.</p>
        ) : saved ? (
          <section>
            <h1 className="ce-title">Squad locked.</h1>
            <p className="ce-lede">
              {clubName} has {saved.squadSize} players. Your 18 picks, plus 7
              reserves added automatically.
            </p>
            <Link className="ce-go" href="/dashboard">
              Go to my club
            </Link>
          </section>
        ) : alreadySelected ? (
          <section>
            <h1 className="ce-title">Already picked.</h1>
            <p className="ce-lede">
              {clubName} has its squad. You cannot pick again.
            </p>
            <Link className="ce-go" href="/dashboard">
              Go to my club
            </Link>
          </section>
        ) : (
          <section>
            <h1 className="ce-title">Pick your squad.</h1>
            <p className="ce-lede">
              Choose {PICK_COUNT} of these {pool.length} players for {clubName}.
              Seven reserves are added for you.
            </p>

            <div className="ce-tally">
              <div className="ce-total">
                <strong>{picked.length}</strong> of {PICK_COUNT}
              </div>
              <div className="ce-quotas">
                {counts.map((c) => (
                  <span
                    key={c.key}
                    className={c.count < c.min ? 'ce-quota short' : 'ce-quota met'}
                  >
                    {c.label} {c.count}/{c.min}
                  </span>
                ))}
              </div>
            </div>

            <ul className="ce-list">
              {pool.map((p) => {
                const on = picked.includes(p.pool_id)
                const full = picked.length >= PICK_COUNT && !on
                return (
                  <li key={p.pool_id}>
                    <button
                      className={on ? 'ce-player on' : 'ce-player'}
                      onClick={() => toggle(p.pool_id)}
                      disabled={full}
                      aria-pressed={on}
                    >
                      <span className="ce-pos">{p.position}</span>
                      <span className="ce-name">
                        {p.name}
                        <small>
                          {p.age} yrs &middot; {groupOf(p.position)?.label ?? ''}
                        </small>
                      </span>
                      <span className="ce-rating">
                        {p.overall_rating}
                        <small>{p.potential_rating}</small>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>

            {error && (
              <p className="ce-error" role="alert">
                {error}
              </p>
            )}

            <button className="ce-go" onClick={save} disabled={!canSave || busy}>
              {busy
                ? 'Saving'
                : shortfalls.length > 0
                  ? `Need more ${shortfalls[0].label.toLowerCase()}`
                  : picked.length < PICK_COUNT
                    ? `Pick ${PICK_COUNT - picked.length} more`
                    : 'Lock in my squad'}
            </button>

            <p className="ce-note">
              This is a one-time choice. The players you leave behind are gone.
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

.ce-frame { width: 100%; max-width: 30rem; }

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
  line-height: 0.95;
  margin: 0 0 0.85rem;
}

.ce-lede {
  font-size: 1rem;
  line-height: 1.55;
  color: var(--muted);
  margin: 0 0 2rem;
  max-width: 36ch;
}

.ce-tally {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--pitch);
  padding: 0.75rem 0 0.9rem;
  border-bottom: 1px solid var(--rule);
  margin-bottom: 0.5rem;
}

.ce-total {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 1.05rem;
  color: var(--muted);
  margin-bottom: 0.5rem;
}

.ce-total strong { color: var(--cream); font-size: 1.6rem; }

.ce-quotas { display: flex; flex-wrap: wrap; gap: 0.4rem; }

.ce-quota {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.85rem;
  padding: 0.2rem 0.5rem;
  border: 1px solid var(--rule);
  border-radius: 2px;
}

.ce-quota.short { color: var(--lamp); border-color: var(--lamp); }
.ce-quota.met { color: var(--muted); }

.ce-list { list-style: none; margin: 0; padding: 0; }

.ce-player {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 0.85rem;
  background: transparent;
  border: 0;
  border-bottom: 1px solid var(--rule);
  border-left: 2px solid transparent;
  color: var(--cream);
  padding: 0.75rem 0.5rem;
  text-align: left;
  cursor: pointer;
  font-family: inherit;
}

.ce-player:disabled { opacity: 0.3; cursor: default; }

.ce-player.on {
  background: var(--raised);
  border-left-color: var(--lamp);
}

.ce-player:focus-visible { outline: 2px solid var(--lamp); outline-offset: -2px; }

.ce-pos {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.85rem;
  color: var(--muted);
  width: 2.6rem;
  flex: none;
}

.ce-player.on .ce-pos { color: var(--lamp); }

.ce-name {
  flex: 1;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.15rem;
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
  font-size: 1.5rem;
  text-align: right;
  display: flex;
  flex-direction: column;
  line-height: 1;
}

.ce-rating small {
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--muted);
  margin-top: 0.15rem;
}

.ce-go {
  width: 100%;
  margin-top: 2rem;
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

.ce-go:disabled { opacity: 0.4; cursor: default; }
a.ce-go { display: block; text-align: center; text-decoration: none; box-sizing: border-box; }

.ce-go:focus-visible { outline: 2px solid var(--cream); outline-offset: 3px; }

.ce-error {
  margin: 1.5rem 0 0;
  padding: 0.7rem 0.85rem;
  background: var(--raised);
  border-left: 2px solid #D4674A;
  font-size: 0.95rem;
  line-height: 1.45;
}

.ce-note {
  margin: 1.25rem 0 0;
  font-size: 0.9rem;
  line-height: 1.5;
  color: var(--muted);
}
`
