'use client'

/**
 * Tactix FM — offers  (/offers)
 *
 * Bids you have made, and bids you have received (chat 42). A manager gets 24
 * hours to answer; after that the offer dies on its own.
 *
 * The rules are the database's: respond_offer refuses an expired offer, one
 * that is not yours, and one already answered.
 */

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useManager } from '../../lib/useManager'

interface Offer {
  id: string
  fee: number
  counter_fee: number | null
  rounds?: number
  status: string
  message: string | null
  expires_at: string
  fromClub: string
  toClub: string
  player: { name: string; position: string; overall_rating: number; age: number; profile: string | null } | null
}

const fmt = (n: number) => n.toLocaleString('en-GB')

function hoursLeft(at: string) {
  const ms = new Date(at).getTime() - Date.now()
  if (ms <= 0) return 'gone'
  const hours = Math.floor(ms / 3600000)
  return hours >= 1 ? `${hours}h left` : `${Math.max(1, Math.round(ms / 60000))}m left`
}

export default function OffersPage() {
  const { loading: authLoading, signedIn, manager } = useManager({ requireAuth: true })
  const [made, setMade] = useState<Offer[]>([])
  const [received, setReceived] = useState<Offer[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [countering, setCountering] = useState<string | null>(null)
  const [counter, setCounter] = useState('')

  const load = useCallback(async () => {
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) return
      const res = await fetch('/api/offers', { headers: { Authorization: `Bearer ${token}` } })
      const body = await res.json()
      if (!body.ok) {
        setNotice(body.error ?? 'Could not load your offers.')
        return
      }
      setMade((body.made ?? []) as Offer[])
      setReceived((body.received ?? []) as Offer[])
    } catch {
      setNotice('Could not reach the server.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!authLoading && signedIn) void load()
  }, [authLoading, signedIn, load])

  async function act(offerId: string, action: string, amount?: number) {
    setBusy(true)
    setNotice(null)
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) return
      const res = await fetch('/api/offers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ offerId, action, counter: amount }),
      })
      const body = await res.json()
      if (!body.ok) {
        setNotice(body.error ?? 'That did not work.')
        return
      }
      setCountering(null)
      setCounter('')
      // say what happened, rather than leaving the same buttons on screen
      const r = (body.result ?? {}) as { status?: string; fee?: number }
      setNotice(
        r.status === 'accepted'
          ? `Done${r.fee ? ` at ${fmt(Number(r.fee))}` : ''}.`
          : r.status === 'rejected'
            ? 'They said no.'
            : r.status === 'countered'
              ? 'Sent. It is with them now.'
              : r.status === 'withdrawn'
                ? 'Withdrawn.'
                : 'Sent.',
      )
      await load()
    } catch {
      setNotice('Could not reach the server.')
    } finally {
      setBusy(false)
    }
  }

  const line = (o: Offer) =>
    o.player
      ? `${o.player.name} · ${o.player.position} · ${o.player.overall_rating}`
      : 'A player'

  return (
    <main className="ce-page">
      <style>{css}</style>
      <div className="ce-frame">
        <p className="ce-top">
          <a href="/dashboard">&larr; Back to your club</a>
        </p>
        <h1 className="ce-title">Offers</h1>
        <p className="ce-lede">
          You have {fmt(manager?.coins ?? 0)} coins. An offer nobody answers dies after a day.
        </p>

        {notice && <p className="ce-said">{notice}</p>}

        {loading ? (
          <p className="ce-lede">Loading.</p>
        ) : (
          <>
            <h2 className="ce-h2">For your players</h2>
            {received.length === 0 ? (
              <p className="ce-lede">Nobody has bid for your men.</p>
            ) : (
              <ul className="ce-list">
                {received.map((o) => (
                  <li key={o.id}>
                    <p className="ce-what">
                      <b>{o.fromClub}</b> offer <b>{fmt(o.fee)}</b> for {line(o)}
                    </p>
                    <p className="ce-when">
                      {o.status === 'countered'
                        ? `You asked for ${fmt(Number(o.counter_fee))} · waiting for them`
                        : hoursLeft(o.expires_at)}
                    </p>
                    {/* An offer already answered is theirs to move, not his
                        (chat 42, Ola: "I asked for more but the page remains
                        like this, so I am not sure if it went through"). */}
                    {o.status === 'countered' ? null : countering === o.id ? (
                      <div className="ce-form">
                        <input
                          inputMode="numeric"
                          value={counter}
                          onChange={(e) => setCounter(e.target.value.replace(/[^0-9]/g, ''))}
                        />
                        <button
                          className="ce-go"
                          disabled={busy}
                          onClick={() => void act(o.id, 'counter', Number(counter))}
                        >
                          Ask for it
                        </button>
                        <button className="ce-pill" onClick={() => setCountering(null)}>
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div className="ce-actions">
                        <button className="ce-go" disabled={busy} onClick={() => void act(o.id, 'accept')}>
                          Accept
                        </button>
                        {(o.rounds ?? 0) < 3 && (
                          <button
                            className="ce-pill"
                            disabled={busy}
                            onClick={() => {
                              setCountering(o.id)
                              setCounter(String(Math.round(o.fee * 1.3)))
                            }}
                          >
                            Ask for more
                          </button>
                        )}
                        <button className="ce-pill" disabled={busy} onClick={() => void act(o.id, 'reject')}>
                          Reject
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}

            <h2 className="ce-h2">Your offers</h2>
            {made.length === 0 ? (
              <p className="ce-lede">You have no offers out.</p>
            ) : (
              <ul className="ce-list">
                {made.map((o) => (
                  <li key={o.id}>
                    <p className="ce-what">
                      {fmt(o.fee)} to <b>{o.toClub}</b> for {line(o)}
                    </p>
                    <p className="ce-when">
                      {o.status === 'countered'
                        ? `They want ${fmt(Number(o.counter_fee))}`
                        : 'Waiting for an answer'}
                      {' · '}
                      {hoursLeft(o.expires_at)}
                      {(o.rounds ?? 0) >= 3 ? ' · no more haggling' : ''}
                    </p>
                    {/* A BUYER CAN COME BACK (chat 42, Ola: "there should be
                        room for me to either increase or decrease the offer
                        from this page, then maybe after 2 bargains, only pay
                        and withdraw would remain"). Three rounds each, then
                        the haggling is over. */}
                    {countering === o.id ? (
                      <div className="ce-form">
                        <input
                          inputMode="numeric"
                          value={counter}
                          onChange={(e) => setCounter(e.target.value.replace(/[^0-9]/g, ''))}
                        />
                        <button
                          className="ce-go"
                          disabled={busy}
                          onClick={() => void act(o.id, 'raise', Number(counter))}
                        >
                          Offer it
                        </button>
                        <button className="ce-pill" onClick={() => setCountering(null)}>
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div className="ce-actions">
                        {o.status === 'countered' && (
                          <button className="ce-go" disabled={busy} onClick={() => void act(o.id, 'pay')}>
                            Pay {fmt(Number(o.counter_fee))}
                          </button>
                        )}
                        {o.status === 'countered' && (o.rounds ?? 0) < 3 && (
                          <button
                            className="ce-pill"
                            disabled={busy}
                            onClick={() => {
                              setCountering(o.id)
                              setCounter(String(o.fee))
                            }}
                          >
                            New offer
                          </button>
                        )}
                        <button className="ce-pill" disabled={busy} onClick={() => void act(o.id, 'withdraw')}>
                          Withdraw
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </main>
  )
}

const css = `
@import url('https://fonts.googleapis.com/css2?family=Barlow:wght@400;500&family=Barlow+Semi+Condensed:wght@500;600;700&display=swap');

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
.ce-lede { font-size:0.92rem; color:var(--muted); margin:0 0 1.25rem; }
.ce-h2 {
  font-family:'Barlow Semi Condensed', system-ui, sans-serif; font-weight:700; font-size:1rem;
  color:var(--lamp); margin:1.5rem 0 0.6rem; padding-bottom:0.3rem; border-bottom:1px solid var(--rule);
}
.ce-said { margin:0 0 1rem; padding:0.6rem 0.75rem; background:var(--raised); border-left:2px solid var(--lamp); border-radius:10px; font-size:0.9rem; }
.ce-list { list-style:none; margin:0; padding:0; }
.ce-list li { background:var(--raised); border:1px solid var(--rule); border-radius:14px; padding:0.75rem 0.85rem; margin-bottom:0.7rem; }
.ce-what { margin:0 0 0.2rem; font-size:0.95rem; }
.ce-when { margin:0 0 0.6rem; font-size:0.8rem; color:var(--muted); }
.ce-actions, .ce-form { display:flex; gap:0.5rem; flex-wrap:wrap; align-items:center; }
.ce-form input {
  flex:1; min-width:6rem; background:var(--pitch); color:var(--cream);
  border:1px solid var(--rule); border-radius:999px; padding:0.4rem 0.7rem; font-family:inherit; font-size:1rem;
}
.ce-go { background:var(--lamp); color:#14100A; border:0; border-radius:999px; padding:0.4rem 1rem; font-family:'Barlow Semi Condensed', system-ui, sans-serif; font-weight:700; cursor:pointer; }
.ce-pill { background:transparent; color:var(--cream); border:1px solid var(--rule); border-radius:999px; padding:0.4rem 0.9rem; font-family:'Barlow Semi Condensed', system-ui, sans-serif; font-weight:600; cursor:pointer; }
.ce-go:disabled, .ce-pill:disabled { opacity:0.5; }
`
