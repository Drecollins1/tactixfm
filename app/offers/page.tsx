'use client'

/**
 * Tactix FM — offers  (/offers)
 *
 * Bids you have made, and bids you have received (chat 42). A manager gets 24
 * hours to answer; after that the offer dies on its own.
 *
 * The rules are the database's: respond_offer refuses an expired offer, one
 * that is not yours, and one already answered. Nothing on this page decides
 * anything -- it sends the same six actions it always did and shows what came
 * back.
 *
 * WHAT CHANGED (chat 68). Everything you can see moved into
 * components/OfferList, so the same markup can be shown with controlled test
 * data at /dev/offers rather than by making a real offer to a real manager.
 * This file is now the session, the fetching and the actions.
 *
 * The screen itself was wrong in three ways before that, and all three were
 * the same omission: GET /api/offers never sent swap_player_id. A swap
 * therefore read as a plain cash bid, the fee was shown without saying which
 * way it travelled, and Accept committed a deal it had only described a third
 * of. lib/offerDeal.ts now works out who leaves, who arrives, how much and
 * which way, and Accept shows that sentence before it does anything.
 */

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useManager } from '../../lib/useManager'
import OfferList from '../../components/OfferList'
import type { OfferRow } from '../../lib/offerDeal'

const fmt = (n: number) => n.toLocaleString('en-GB')

export default function OffersPage() {
  const { loading: authLoading, signedIn, manager } = useManager({ requireAuth: true })
  const [made, setMade] = useState<OfferRow[]>([])
  const [received, setReceived] = useState<OfferRow[]>([])
  const [clubId, setClubId] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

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
      setClubId(String(body.clubId ?? ''))
      setMade((body.made ?? []) as OfferRow[])
      setReceived((body.received ?? []) as OfferRow[])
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
      // say what happened, rather than leaving the same buttons on screen
      const r = (body.result ?? {}) as { status?: string; fee?: number }
      setNotice(
        r.status === 'accepted'
          ? `Done${r.fee ? ` at ${fmt(Math.abs(Number(r.fee)))}` : ''}.`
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
          <OfferList
            clubId={clubId}
            received={received}
            made={made}
            coins={Number(manager?.coins ?? 0)}
            busy={busy}
            onAct={(id, action, amount) => void act(id, action, amount)}
          />
        )}
      </div>
    </main>
  )
}

const css = `
.ce-page {
  --pitch:  #050A08;
  --raised: #0B1411;
  --rule:   #26372D;
  --cream:  #EAF2EC;
  --muted:  #A7BCB0;
  --lamp:   #E9A13B;

  min-height: 100dvh;
  background: var(--pitch);
  color: var(--cream);
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  display: flex;
  justify-content: center;
  padding: 1.5rem 1rem 2.5rem;
  letter-spacing: .1px;
}

/* was 30rem, which on a desktop was a phone column adrift in the middle of
   the window (chat 68) */
.ce-frame { width: 100%; max-width: 78rem; }

.ce-top { margin: 0 0 1rem; font-size: 0.95rem; }
.ce-top a { color: var(--muted); text-decoration: none; }
.ce-top a:hover { color: var(--cream); }

.ce-title {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: clamp(2rem, 8vw, 2.6rem);
  line-height: 1;
  margin: 0 0 0.5rem;
}

.ce-lede { font-size: 0.95rem; color: var(--muted); margin: 0 0 1.5rem; }

.ce-said {
  margin: 0 0 1.25rem;
  padding: 0.7rem 0.85rem;
  border: 1px solid rgba(233, 161, 59, 0.4);
  border-radius: 0.75rem;
  background: rgba(233, 161, 59, 0.08);
  font-size: 0.92rem;
}
`
