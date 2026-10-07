'use client'

/**
 * Tactix FM — the numbers (chat 43)
 *
 * Ola showed a game's admin panel -- players online, visits today, revenue --
 * and asked for one. This is that, with one difference worth stating plainly:
 * every figure here is something the game already records, and the ones it
 * does not record are absent rather than guessed. There is no page-view
 * tracking, so there are no "visits" and no "unique visitors".
 *
 * The number that matters is not on the panel he showed. STUCK AFTER A WEEK
 * -- of the managers who have been here long enough to drift away, how many
 * still come back -- is the one an investor asks about and the one that says
 * whether the game is worth opening up. So it is the big figure, and the
 * headcount is beside it rather than above it.
 *
 * Refreshes itself every half minute. Owner only: /api/admin answers 404 to
 * everybody else, including when ALERT_MANAGER_ID is unset.
 */

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'

type Numbers = {
  at: string
  people: {
    managers: number
    playingNow: number
    activeToday: number
    active7: number
    active30: number
    newToday: number
    new7: number
    retention: number | null
    settled: number
  }
  room: { clubs: number; claimed: number; freeSlots: number; tier: string }
  game: {
    liveNow: number
    playedToday: number
    archived: number
    season: number | null
    seasonEnds: string | null
  }
  doing: { talksToday: number; offersToday: number; transfersToday: number; pushOn: number }
  money: { revenue: number; note: string }
  roll: { username: string; joined: string; lastSeen: string | null }[]
}

const WHEN = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

function ago(iso: string | null): string {
  if (!iso) return 'never'
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000)
  if (mins < 2) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

function Tile({
  label,
  value,
  note,
  big,
}: {
  label: string
  value: string | number
  note?: string
  big?: boolean
}) {
  return (
    <div className={big ? 'ce-tile big' : 'ce-tile'}>
      <span className="ce-tilelabel">{label}</span>
      <strong className="ce-tileval">{value}</strong>
      {note && <span className="ce-tilenote">{note}</span>}
    </div>
  )
}

export default function Admin() {
  const [n, setN] = useState<Numbers | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) {
        // a dead end is no good: say where to go (chat 43, Ola hit this)
        setError('signin')
        return
      }
      const res = await fetch('/api/admin', { headers: { Authorization: `Bearer ${token}` } })
      if (res.status === 404) {
        setError('Not for this account.')
        return
      }
      const body = await res.json()
      if (!body.ok) {
        setError(body.error ?? 'Could not read the numbers.')
        return
      }
      setError(null)
      setN(body as Numbers)
    } catch {
      setError('Could not reach the server.')
    }
  }, [])

  useEffect(() => {
    const first = setTimeout(load, 0)
    const again = setInterval(load, 30000)
    return () => {
      clearTimeout(first)
      clearInterval(again)
    }
  }, [load])

  return (
    <main className="ce-admin">
      <style>{css}</style>
      <div className="ce-wrap">
        <h1>Tactix FM</h1>
        <p className="ce-sub">
          {n
            ? `Live · read ${WHEN.format(new Date(n.at))} · refreshes every 30s`
            : error
              ? ''
              : 'Loading.'}
        </p>

        {error === 'signin' ? (
          <p className="ce-err">
            You are not signed in on this browser.{' '}
            <a href="/login?next=/admin">Sign in</a>, then come back here.
          </p>
        ) : (
          error && <p className="ce-err">{error}</p>
        )}

        {n && (
          <>
            <div className="ce-grid">
              <Tile
                big
                label="Stuck after a week"
                value={n.people.retention === null ? '—' : `${n.people.retention}%`}
                note={`${n.people.settled} managers old enough to have drifted off`}
              />
              <Tile
                label="Managers"
                value={n.people.managers}
                note={`+${n.people.newToday} today · +${n.people.new7} this week`}
              />
              <Tile
                label="Playing now"
                value={n.people.playingNow}
                note="seen in the last 15 minutes"
              />
              <Tile
                label="Active today"
                value={n.people.activeToday}
                note={`${n.people.active7} this week · ${n.people.active30} this month`}
              />
              <Tile
                label="Room for more"
                value={n.room.freeSlots}
                note={`free ${n.room.tier} clubs · ${n.room.claimed} of ${n.room.clubs} taken`}
              />
              <Tile
                label="Reminders on"
                value={`${n.doing.pushOn} of ${n.people.managers}`}
                note="devices that can be told about kick-off"
              />
              <Tile
                label="Matches today"
                value={n.game.playedToday}
                note={`${n.game.liveNow} being played now`}
              />
              <Tile
                label="Done today"
                value={`${n.doing.talksToday} / ${n.doing.offersToday} / ${n.doing.transfersToday}`}
                note="team talks / offers / transfers"
              />
              <Tile
                label="Revenue"
                value={`$${n.money.revenue}`}
                note={n.money.note}
              />
            </div>

            <h2>Every manager</h2>
            <p className="ce-sub">Most recently seen first.</p>
            <ul className="ce-roll">
              {n.roll.map((m) => {
                const mins = m.lastSeen
                  ? (Date.now() - new Date(m.lastSeen).getTime()) / 60000
                  : Infinity
                const how = mins < 60 * 24 ? 'warm' : mins < 60 * 24 * 7 ? 'cool' : 'cold'
                return (
                  <li key={m.username} className={how}>
                    <b>{m.username}</b>
                    <span>{ago(m.lastSeen)}</span>
                    <small>joined {WHEN.format(new Date(m.joined))}</small>
                  </li>
                )
              })}
            </ul>

            <p className="ce-foot">
              No visits or unique visitors: the game records no page views, and a number
              that cannot be defended is worse than none. Everything above comes from
              something it already writes down.
            </p>
          </>
        )}
      </div>
    </main>
  )
}

const css = `
@import url('https://fonts.googleapis.com/css2?family=Barlow:wght@400;500&family=Barlow+Semi+Condensed:wght@600;700&display=swap');

.ce-admin {
  --pitch:#0B1712; --raised:#132019; --rule:#26372D;
  --cream:#EDE7D9; --muted:#869A8D; --lamp:#E9A13B;
  min-height:100dvh; background:var(--pitch); color:var(--cream);
  font-family:'Barlow', system-ui, sans-serif; padding:1.75rem 1rem 3rem;
}
.ce-wrap { max-width:44rem; margin:0 auto; }
.ce-admin h1 {
  font-family:'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight:700; font-size:2rem; margin:0;
}
.ce-admin h2 {
  font-family:'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight:700; font-size:1.1rem; margin:2rem 0 0.1rem;
}
.ce-sub { color:var(--muted); font-size:0.82rem; margin:0.2rem 0 1.2rem; }
.ce-err { color:#ffb4a8; font-size:0.9rem; }

.ce-grid { display:grid; grid-template-columns:repeat(2, minmax(0,1fr)); gap:0.7rem; }
@media (min-width: 40rem) { .ce-grid { grid-template-columns:repeat(3, minmax(0,1fr)); } }

.ce-tile {
  background:var(--raised); border:1px solid var(--rule); border-radius:0.7rem;
  padding:0.8rem 0.85rem; display:flex; flex-direction:column; gap:0.15rem; min-width:0;
}
.ce-tile.big { grid-column:1 / -1; border-color:rgba(233,161,59,0.5); background:rgba(233,161,59,0.08); }
.ce-tilelabel {
  font-family:'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight:600; font-size:0.72rem; letter-spacing:0.09em;
  text-transform:uppercase; color:var(--muted);
}
.ce-tileval {
  font-family:'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight:700; font-size:1.7rem; line-height:1.1; overflow-wrap:anywhere;
}
.ce-tile.big .ce-tileval { font-size:2.9rem; color:var(--lamp); }
.ce-tilenote { font-size:0.72rem; color:var(--muted); line-height:1.35; }

.ce-roll { list-style:none; margin:0.8rem 0 0; padding:0; }
.ce-roll li {
  display:grid; grid-template-columns:1fr auto; gap:0 0.6rem; align-items:baseline;
  padding:0.55rem 0.7rem; border:1px solid var(--rule); border-radius:0.5rem;
  margin-bottom:0.4rem; border-left-width:3px;
}
.ce-roll li.warm { border-left-color:#7CF2A8; }
.ce-roll li.cool { border-left-color:var(--lamp); }
.ce-roll li.cold { border-left-color:#8A4A4A; }
.ce-roll b { font-weight:600; font-size:0.95rem; }
.ce-roll span { font-size:0.8rem; color:var(--muted); }
.ce-roll small { grid-column:1 / -1; font-size:0.7rem; color:var(--muted); opacity:0.75; }

.ce-foot { color:var(--muted); font-size:0.75rem; line-height:1.5; margin-top:1.5rem; }
`
