'use client'

/**
 * Tactix FM — friendlies  (/friendlies)
 *
 * Arrange a match against another real manager (chat 43). For the hours
 * between rounds, and the stretch on a Sunday after the last fixture has
 * been played and the rollover has not yet come.
 *
 * A friendly counts for NOTHING: no points, no coins, no goals, no
 * appearances, nothing drained. The page says so plainly rather than leaving
 * a manager to wonder whether he is risking his season on it.
 *
 * The rules are the database's (offer_friendly, answer_friendly), so nothing
 * here can talk the game into a fixture it would not allow -- including one
 * that would still be running when the season turns.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useManager } from '../../lib/useManager'
import { kickoffSlots } from '../../lib/kickoffSlots'
import { kickoffText } from '../../lib/matchClock'
import { useDeviceZone } from '../../lib/useDeviceZone'

type Friendly = {
  id: string
  mine: boolean
  them: string
  atHome: boolean
  status: string
  kickoff: string
  matchId: string | null
  result: { home: number; away: number; status: string } | null
}

type Club = { id: string; name: string; league_tier: string; badge_color: string | null }

/**
 * Every time on this screen now comes from lib/matchClock.ts (chat 88): the
 * same Lagos clock kickoffSlots always used, labelled WAT, with the
 * manager's own beside it when his device disagrees.
 *
 * The deadline and the slot list are built from one source, which is what
 * lib/kickoffSlots.ts set out to guarantee. Its own header records the fault
 * it was written to prevent: two clocks on one screen, neither labelled. A
 * British manager in winter had exactly that again -- so now both are named.
 */

export default function FriendliesPage() {
  const { loading: authLoading, signedIn } = useManager({ requireAuth: true })
  /** the manager's own clock, once the page is alive; null on the server (chat 88) */
  const zone = useDeviceZone()
  const [list, setList] = useState<Friendly[]>([])
  const [clubs, setClubs] = useState<Club[]>([])
  const [until, setUntil] = useState<string | null>(null)
  /** whether friendlies are open at all, and when they come back (chat 44) */
  const [open, setOpen] = useState(true)
  const [opensAt, setOpensAt] = useState<number | null>(null)
  const [why, setWhy] = useState<string | null>(null)
  const [who, setWho] = useState('')
  const [when, setWhen] = useState('')
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const token = useCallback(async () => {
    const { data } = await supabase.auth.getSession()
    return data.session?.access_token ?? null
  }, [])

  const load = useCallback(async () => {
    const t = await token()
    if (!t) return
    try {
      const [mine, others] = await Promise.all([
        fetch('/api/friendlies', { headers: { Authorization: `Bearer ${t}` } }).then((r) => r.json()),
        fetch('/api/friendlies?clubs=1', { headers: { Authorization: `Bearer ${t}` } }).then((r) => r.json()),
      ])
      if (mine.ok) {
        setList(mine.friendlies ?? [])
        setUntil(mine.until ?? null)
        setOpen(mine.open !== false)
        setOpensAt(typeof mine.opensAt === 'number' ? mine.opensAt : null)
        setWhy(mine.why ?? null)
      } else setError(mine.error ?? 'Could not load your friendlies.')
      if (others.ok) setClubs(others.clubs ?? [])
    } catch {
      setError('Could not reach the server.')
    } finally {
      setLoading(false)
    }
  }, [token])

  useEffect(() => {
    if (signedIn) void load()
  }, [signedIn, load])

  /**
   * The deadline arrives with the page, so the slots are built from it. Once
   * there is a list, the first one is selected for him -- a dropdown with
   * nothing chosen is a second thing to remember before he can press
   * Challenge, and the soonest slot is what he wants nine times in ten.
   */
  // shut means no slots at all, not a shorter list (chat 44)
  const slots = useMemo(() => (open ? kickoffSlots(until) : []), [until, open])

  useEffect(() => {
    if (slots.length > 0 && !slots.some((s) => s.value === when)) setWhen(slots[0].value)
  }, [slots, when])

  async function send(body: Record<string, unknown>, done: string) {
    if (busy) return
    setBusy(true)
    setError(null)
    setSaid(null)
    try {
      const t = await token()
      if (!t) return
      const res = await fetch('/api/friendlies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
        body: JSON.stringify(body),
      })
      const r = await res.json()
      if (!r.ok) setError(r.error ?? 'That did not work.')
      else {
        setSaid(done)
        await load()
      }
    } catch {
      setError('Could not reach the server.')
    } finally {
      setBusy(false)
    }
  }

  if (authLoading || !signedIn) return null

  const waiting = list.filter((f) => f.status === 'pending')
  const arranged = list.filter((f) => f.status === 'accepted')
  const over = list.filter((f) => ['played', 'rejected', 'withdrawn', 'expired'].includes(f.status))

  const score = (f: Friendly) =>
    f.result && f.result.status === 'completed'
      ? f.atHome
        ? `${f.result.home}–${f.result.away}`
        : `${f.result.away}–${f.result.home}`
      : null

  return (
    <main className="ce-page">
      <style>{css}</style>
      <div className="ce-frame">
        <p className="ce-top">
          <a href="/dashboard">&larr; Back</a>
        </p>
        <h1 className="ce-title">Friendlies</h1>
        <p className="ce-lede">
          Arrange a match against another manager. Nothing is at stake: no points, no coins,
          no goals on anybody&rsquo;s record, and nobody tires. Just a game.
        </p>

        {/*
          SHUT, AND WHY, AND WHEN IT COMES BACK (chat 44). A screen that
          simply offers nothing reads as broken. Ola saw the opposite
          problem -- it offered Monday morning slots an hour after the
          season had turned -- and the honest fix tells him both halves.
        */}
        {!open ? (
          <p className="ce-note">
            <b>Friendlies are closed.</b> {why}
            {opensAt ? (
              <>
                {' '}
                They open again at <b>{kickoffText(opensAt, zone, { withDay: true })}</b>.
              </>
            ) : null}
          </p>
        ) : until ? (
          <p className="ce-note">
            Last kick-off before the season turns: <b>{kickoffText(until, zone, { withDay: true })}</b>. A
            match takes about ten minutes, and it has to be finished before the new season is
            built.
          </p>
        ) : null}

        {said && <p className="ce-said">{said}</p>}
        {error && <p className="ce-err">{error}</p>}

        {/* the whole form goes when the window is shut: the notice above has
            already said why, and an empty dropdown explains nothing */}
        {open && <h2 className="ce-h2">Challenge somebody</h2>}
        {!open ? null : clubs.length === 0 ? (
          <p className="ce-lede">There is nobody else managing a club yet.</p>
        ) : slots.length === 0 ? (
          <p className="ce-lede">
            There is no time left to play one before the season turns.
          </p>
        ) : (
          <div className="ce-form">
            <select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Who to play">
              <option value="">Pick a club</option>
              {clubs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select value={when} onChange={(e) => setWhen(e.target.value)} aria-label="Kick-off">
              {slots.map((s) => (
                <option key={s.value} value={s.value}>
                  {kickoffText(s.value, zone, { withDay: true })}
                </option>
              ))}
            </select>
            <button
              className="ce-go"
              disabled={busy || !who || !when}
              onClick={() =>
                void send(
                  { clubId: who, kickoff: when },
                  'Challenge sent. They have to accept before it is a fixture.',
                )
              }
            >
              Challenge
            </button>
          </div>
        )}

        {waiting.length > 0 && (
          <>
            <h2 className="ce-h2">Waiting on an answer</h2>
            <ul className="ce-list">
              {waiting.map((f) => (
                <li key={f.id}>
                  <p className="ce-what">
                    {f.mine ? 'You challenged ' : 'Challenged by '}
                    <b>{f.them}</b>
                  </p>
                  <p className="ce-when">{kickoffText(f.kickoff, zone, { withDay: true })}</p>
                  <div className="ce-actions">
                    {f.mine ? (
                      <button
                        className="ce-pill"
                        disabled={busy}
                        onClick={() => void send({ friendlyId: f.id, action: 'withdraw' }, 'Withdrawn.')}
                      >
                        Withdraw
                      </button>
                    ) : (
                      <>
                        <button
                          className="ce-go"
                          disabled={busy}
                          onClick={() => void send({ friendlyId: f.id, action: 'accept' }, 'Fixture arranged.')}
                        >
                          Accept
                        </button>
                        <button
                          className="ce-pill"
                          disabled={busy}
                          onClick={() => void send({ friendlyId: f.id, action: 'reject' }, 'Turned down.')}
                        >
                          No thanks
                        </button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}

        {arranged.length > 0 && (
          <>
            <h2 className="ce-h2">Arranged</h2>
            <ul className="ce-list">
              {arranged.map((f) => (
                <li key={f.id}>
                  <p className="ce-what">
                    <b>{f.them}</b> {f.atHome ? 'at home' : 'away'}
                  </p>
                  <p className="ce-when">{kickoffText(f.kickoff, zone, { withDay: true })}</p>
                  {f.matchId && (
                    <div className="ce-actions">
                      <a className="ce-pill" href={`/match/${f.matchId}`}>
                        {new Date(f.kickoff).getTime() <= Date.now() ? 'Watch' : 'Go to the match'}
                      </a>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}

        {over.length > 0 && (
          <>
            <h2 className="ce-h2">Done with</h2>
            <ul className="ce-list">
              {over.map((f) => (
                <li key={f.id}>
                  <p className="ce-what">
                    <b>{f.them}</b>
                    {score(f) ? ` ${score(f)}` : ''}
                  </p>
                  <p className="ce-when">
                    {f.status === 'rejected'
                      ? 'Turned down'
                      : f.status === 'withdrawn'
                        ? 'Withdrawn'
                        : f.status === 'expired'
                          ? 'Never happened'
                          : 'Played'}
                    {' · '}
                    {kickoffText(f.kickoff, zone, { withDay: true })}
                  </p>
                  {f.matchId && score(f) && (
                    <div className="ce-actions">
                      <a className="ce-pill" href={`/match/${f.matchId}`}>
                        Watch it back
                      </a>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}

        {!loading && list.length === 0 && (
          <p className="ce-lede">Nothing arranged yet.</p>
        )}
      </div>
    </main>
  )
}

const css = `

.ce-page {
  --pitch:#0B1712; --raised:#132019; --rule:#26372D; --cream:#EDE7D9; --muted:#869A8D; --lamp:#E9A13B;
  min-height:100dvh; background:var(--pitch); color:var(--cream);
  font-family:'Barlow', system-ui, sans-serif; display:flex; justify-content:center;
  padding:2rem 1.25rem 3rem;
}
.ce-frame { width:100%; max-width:30rem; }
.ce-top { margin:0 0 1rem; font-size:0.9rem; }
.ce-top a { color:var(--muted); }
.ce-title { font-family:'Barlow Semi Condensed', system-ui, sans-serif; font-weight:700; font-size:2.4rem; margin:0 0 0.4rem; }
.ce-lede { font-size:0.92rem; color:var(--muted); margin:0 0 1.25rem; line-height:1.5; }
.ce-note {
  font-size:0.84rem; color:var(--muted); line-height:1.5; margin:0 0 1.1rem;
  padding:0.55rem 0.7rem; border:1px solid var(--rule); border-left:2px solid var(--lamp); border-radius:10px;
}
.ce-h2 {
  font-family:'Barlow Semi Condensed', system-ui, sans-serif; font-weight:700; font-size:1rem;
  color:var(--lamp); margin:1.5rem 0 0.6rem; padding-bottom:0.3rem; border-bottom:1px solid var(--rule);
}
.ce-said { margin:0 0 1rem; padding:0.6rem 0.75rem; background:var(--raised); border-left:2px solid var(--lamp); border-radius:10px; font-size:0.9rem; }
.ce-err { margin:0 0 1rem; padding:0.6rem 0.75rem; background:var(--raised); border-left:2px solid #ffb4a8; border-radius:10px; font-size:0.9rem; color:#ffb4a8; }
.ce-list { list-style:none; margin:0; padding:0; }
.ce-list li { background:var(--raised); border:1px solid var(--rule); border-radius:14px; padding:0.75rem 0.85rem; margin-bottom:0.7rem; }
.ce-what { margin:0 0 0.2rem; font-size:0.95rem; }
.ce-when { margin:0 0 0.6rem; font-size:0.8rem; color:var(--muted); }
.ce-actions, .ce-form { display:flex; gap:0.5rem; flex-wrap:wrap; align-items:center; }
.ce-form select, .ce-form input {
  flex:1; min-width:9rem; background:var(--pitch); color:var(--cream);
  border:1px solid var(--rule); border-radius:999px; padding:0.45rem 0.8rem;
  font-family:inherit; font-size:0.95rem;
}
.ce-go {
  background:var(--lamp); color:#14100A; border:0; border-radius:999px; padding:0.45rem 1.1rem;
  font-family:'Barlow Semi Condensed', system-ui, sans-serif; font-weight:700; font-size:0.95rem; cursor:pointer;
}
.ce-pill {
  background:transparent; color:var(--cream); border:1px solid var(--rule); border-radius:999px;
  padding:0.45rem 0.95rem; font-family:'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight:600; font-size:0.95rem; cursor:pointer; text-decoration:none; display:inline-block;
}
.ce-go:disabled, .ce-pill:disabled { opacity:0.5; }
`
