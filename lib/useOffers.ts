'use client'

/**
 * Tactix FM — the offers, loaded and answered.
 *
 * Pulled out of app/offers/page.tsx so the Market screen can carry Offers as
 * a tab without a second copy of the fetching and the six actions (Ola, chat
 * 66: "I like ... the integrated Offers tab"). One implementation, used in
 * two places; the standalone /offers page stays, because the inbox links
 * straight to it.
 *
 * Nothing here decides anything. respond_offer still refuses an expired
 * offer, one that is not yours and one already answered; this sends the
 * action and shows what came back.
 */

import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import type { OfferRow } from './offerDeal'

const fmt = (n: number) => n.toLocaleString('en-GB')

export interface Offers {
  clubId: string
  made: OfferRow[]
  received: OfferRow[]
  /** bids waiting on an answer from me */
  waiting: number
  loading: boolean
  busy: boolean
  notice: string | null
  clearNotice: () => void
  act: (offerId: string, action: string, amount?: number) => Promise<void>
  reload: () => Promise<void>
}

export function useOffers(ready: boolean): Offers {
  const [clubId, setClubId] = useState('')
  const [made, setMade] = useState<OfferRow[]>([])
  const [received, setReceived] = useState<OfferRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const reload = useCallback(async () => {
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
    if (ready) void reload()
  }, [ready, reload])

  const act = useCallback(async (offerId: string, action: string, amount?: number) => {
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
      await reload()
    } catch {
      setNotice('Could not reach the server.')
    } finally {
      setBusy(false)
    }
  }, [reload])

  return {
    clubId,
    made,
    received,
    // only the ones he can actually answer count as waiting on him
    waiting: received.filter((o) => o.status === 'pending').length,
    loading,
    busy,
    notice,
    clearNotice: () => setNotice(null),
    act,
    reload,
  }
}
