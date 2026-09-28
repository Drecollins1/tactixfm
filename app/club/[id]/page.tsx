'use client'

/**
 * Tactix FM — another club's squad  (/club/[id])
 *
 * WHY (chat 42, Ola): "managers should be able to approach another team to buy
 * players". Any club in the game can be opened from the league table, and
 * every man in it can be bid for.
 *
 * What he is worth is shown on purpose (Ola's decision): a manager should know
 * what a sensible bid looks like. What the club will actually take is another
 * matter -- a computer club wants 110% of it, and a human can ask whatever he
 * likes.
 *
 * The rules are the database's, not this page's: make_offer refuses a shut
 * window, a squad already down to 18, a second keeper, a club with a match in
 * play, and a second bid for the same man.
 */

import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { supabase } from '../../../lib/supabase'
import { useManager } from '../../../lib/useManager'

interface Man {
  id: string
  name: string
  age: number
  position: string
  overall_rating: number
  potential_rating: number | null
  profile: string | null
  squad_role: string | null
  injured_for: number | null
  no_fee: boolean | null
  worth: number | null
  offer: { fee: number; status: string; counter_fee: number | null } | null
}

const fmt = (n: number) => n.toLocaleString('en-GB')

export default function OtherClubPage() {
  const params = useParams<{ id: string }>()
  const clubId = String(params?.id ?? '')
  const { loading: authLoading, signedIn, manager } = useManager({ requireAuth: true })

  const [loading, setLoading] = useState(true)
  const [club, setClub] = useState<{ name: string; tier: string | null; human: boolean } | null>(null)
  const [players, setPlayers] = useState<Man[]>([])
  const [mineClub, setMineClub] = useState(false)
  const [picked, setPicked] = useState<Man | null>(null)
  const [fee, setFee] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) return
      const res = await fetch(`/api/offers?club=${clubId}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      const body = await res.json()
      if (!body.ok) {
        setNotice(body.error ?? 'Could not load that club.')
        return
      }
      setClub({ name: body.club.name, tier: body.club.tier, human: body.club.human })
      setMineClub(Boolean(body.mine))
      setPlayers((body.players ?? []) as Man[])
    } catch {
      setNotice('Could not reach the server.')
    } finally {
      setLoading(false)
    }
  }, [clubId])

  useEffect(() => {
    if (!authLoading && signedIn) void load()
  }, [authLoading, signedIn, load])

  async function offer() {
    if (!picked) return
    const amount = Math.round(Number(fee))
    if (!Number.isFinite(amount) || amount < 1) {
      setNotice('Offer a real amount.')
      return
    }
    setBusy(true)
    setNotice(null)
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) return
      const res = await fetch('/api/offers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ playerId: picked.id, fee: amount }),
      })
      const body = await res.json()
      if (!body.ok) {
        setNotice(body.error ?? 'That did not work.')
        return
      }
      const result = body.result ?? {}
      setNotice(
        result.status === 'accepted'
          ? `${picked.name} is yours for ${fmt(amount)}.`
          : result.status === 'countered'
            ? `They want ${fmt(Number(result.counter))}. It is on your offers list.`
            : result.status === 'rejected'
              ? 'They said no.'
              : `Offer sent to ${club?.name}. They have 24 hours.`,
      )
      setPicked(null)
      setFee('')
      await load()
    } catch {
      setNotice('Could not reach the server.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="ce-page">
      <style>{css}</style>
      <div className="ce-frame">
        <p className="ce-top">
          <a href="/table">&larr; Back to the table</a>
        </p>

        {loading ? (
          <p className="ce-lede">Loading.</p>
        ) : !club ? (
          <p className="ce-lede">{notice ?? 'No such club.'}</p>
        ) : (
          <>
            <p className="ce-league">{club.tier ?? ''}</p>
            <h1 className="ce-title">{club.name}</h1>
            <p className="ce-lede">
              {mineClub
                ? 'This is your own club.'
                : club.human
                  ? 'Managed by a real manager. An offer goes to him and he has 24 hours to answer.'
                  : 'A computer club. It answers an offer at once.'}
            </p>

            {notice && <p className="ce-said">{notice}</p>}

            <ul className="ce-squad">
              {players.map((p) => {
                const open = picked?.id === p.id
                return (
                  <li key={p.id} className={open ? 'open' : undefined}>
                    <div className="ce-row">
                      <span className="ce-pos">{p.position}</span>
                      <span className="ce-name">
                        {p.name}
                        <small>
                          {p.profile ? `${p.profile} · ` : ''}
                          {p.age} yrs · {p.squad_role ?? 'Reserve'}
                          {(p.injured_for ?? 0) > 0 ? ' · injured' : ''}
                        </small>
                      </span>
                      <span className="ce-rate">
                        {p.overall_rating}
                        <small>{p.potential_rating ?? ''}</small>
                      </span>
                    </div>

                    {!mineClub && (
                      <div className="ce-deal">
                        <span className="ce-worth">
                          {p.no_fee
                            ? 'Free agent'
                            : p.worth === null
                              ? ''
                              : `Worth ${fmt(p.worth)}`}
                        </span>
                        {p.offer ? (
                          <span className="ce-bid">
                            {p.offer.status === 'countered'
                              ? `They want ${fmt(Number(p.offer.counter_fee))}`
                              : `You bid ${fmt(p.offer.fee)}`}
                          </span>
                        ) : p.no_fee ? null : (
                          <button
                            className="ce-pill"
                            onClick={() => {
                              setPicked(open ? null : p)
                              setFee(p.worth ? String(Math.round(p.worth * 1.1)) : '')
                              setNotice(null)
                            }}
                          >
                            {open ? 'Cancel' : 'Make an offer'}
                          </button>
                        )}
                      </div>
                    )}

                    {open && (
                      <div className="ce-form">
                        <label htmlFor="fee">Your offer</label>
                        <input
                          id="fee"
                          inputMode="numeric"
                          value={fee}
                          onChange={(e) => setFee(e.target.value.replace(/[^0-9]/g, ''))}
                        />
                        <button className="ce-go" onClick={() => void offer()} disabled={busy}>
                          {busy ? 'Sending' : 'Send'}
                        </button>
                        <small>
                          You have {fmt(manager?.coins ?? 0)} coins.
                        </small>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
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
.ce-league {
  margin:0 0 0.15rem; font-family:'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight:700; font-size:0.8rem; letter-spacing:0.14em; text-transform:uppercase; color:var(--lamp);
}
.ce-title {
  font-family:'Barlow Semi Condensed', system-ui, sans-serif; font-weight:700;
  font-size:2.2rem; line-height:1; margin:0 0 0.5rem;
}
.ce-lede { font-size:0.92rem; color:var(--muted); margin:0 0 1.25rem; }
.ce-said {
  margin:0 0 1rem; padding:0.6rem 0.75rem; background:var(--raised);
  border-left:2px solid var(--lamp); border-radius:10px; font-size:0.9rem;
}
.ce-squad { list-style:none; margin:0; padding:0; }
.ce-squad li { border-bottom:1px solid #1C2A22; padding:0.6rem 0.25rem; border-radius:12px; }
.ce-squad li.open { background:var(--raised); }
.ce-row { display:flex; align-items:center; gap:0.6rem; }
.ce-pos {
  flex:none; min-width:2.6rem; text-align:center; font-size:0.72rem; padding:0.2rem 0.4rem;
  border-radius:999px; background:var(--raised); border:1px solid var(--rule);
  font-family:'Barlow Semi Condensed', system-ui, sans-serif; font-weight:700;
}
.ce-name {
  flex:1; min-width:0; font-family:'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight:700; font-size:1.05rem; display:flex; flex-direction:column;
}
.ce-name small { font-family:'Barlow', system-ui, sans-serif; font-weight:400; font-size:0.75rem; color:var(--muted); }
.ce-rate {
  flex:none; min-width:2.4rem; text-align:center;
  font-family:'Barlow Semi Condensed', system-ui, sans-serif; font-weight:700; font-size:1.15rem;
  background:var(--raised); border:1px solid var(--rule); border-radius:10px; padding:0.25rem 0.3rem;
}
.ce-rate small { display:block; font-size:0.65rem; color:var(--muted); }
.ce-deal { display:flex; align-items:center; gap:0.6rem; margin-top:0.4rem; padding-left:3.2rem; }
.ce-worth { flex:1; font-size:0.8rem; color:var(--muted); }
.ce-bid { font-size:0.8rem; color:var(--lamp); font-weight:600; }
.ce-pill {
  background:var(--raised); color:var(--cream); border:1px solid var(--rule); border-radius:999px;
  padding:0.35rem 0.8rem; font-family:'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight:600; font-size:0.85rem; cursor:pointer;
}
.ce-form { display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap; margin:0.6rem 0 0.2rem; padding-left:3.2rem; }
.ce-form label { font-size:0.8rem; color:var(--muted); }
.ce-form input {
  flex:1; min-width:6rem; background:var(--pitch); color:var(--cream);
  border:1px solid var(--rule); border-radius:999px; padding:0.4rem 0.7rem;
  font-family:inherit; font-size:1rem;
}
.ce-form small { flex-basis:100%; font-size:0.75rem; color:var(--muted); }
.ce-go {
  background:var(--lamp); color:#14100A; border:0; border-radius:999px; padding:0.4rem 1rem;
  font-family:'Barlow Semi Condensed', system-ui, sans-serif; font-weight:700; font-size:0.95rem; cursor:pointer;
}
.ce-go:disabled { opacity:0.5; }
`
