'use client'

/**
 * Tactix FM — loading and answering loans  (110)
 *
 * The session half of the Loans screen, kept apart from the markup for the
 * same reason lib/useOffers.ts is: components/LoanBoard.tsx can then be shown
 * with controlled fixtures at /dev/loans rather than by agreeing a real loan
 * with a real manager, and there is one copy of each.
 *
 * It decides nothing. propose_loan and answer_loan hold the window, the caps,
 * the fee ceiling, the squad arithmetic, the keeper minimums, the
 * one-agreement-per-pair and whether a match is in play; this reports what
 * they say.
 */

import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'

export interface LoanRow {
  id: string
  player_id: string | null
  owner_club_id: string | null
  borrow_club_id: string | null
  fee: number
  status: string
  player_name: string | null
  owner_club_name: string | null
  borrow_club_name: string | null
  expires_at: string | null
  returned_at: string | null
}

export interface LoanClub {
  id: string
  name: string
  tier: string | null
  badge: string | null
  league: string | null
}

export interface LoanPlayer {
  id: string
  name: string
  age: number
  position: string
  overall_rating: number
  squad_role: string | null
  injured_for: number | null
  no_fee: boolean | null
  not_for_sale: boolean | null
  owner_club_id: string | null
  /** the most this manager may offer for him, from loan_fee_cap */
  cap: number
  /** already somebody else's borrowed man */
  away: boolean
  asked: { id: string; fee: number } | null
}

async function token(): Promise<string | undefined> {
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token
}

export function useLoans(ready: boolean) {
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [returnsAt, setReturnsAt] = useState<string | null>(null)
  const [clubId, setClubId] = useState<string | null>(null)
  const [clubs, setClubs] = useState<LoanClub[]>([])
  const [here, setHere] = useState<LoanRow[]>([])
  const [away, setAway] = useState<LoanRow[]>([])
  const [made, setMade] = useState<LoanRow[]>([])
  const [received, setReceived] = useState<LoanRow[]>([])

  const load = useCallback(async () => {
    const t = await token()
    if (!t) { setLoading(false); return }
    const r = await fetch('/api/loans', { headers: { authorization: `Bearer ${t}` } })
    const j = await r.json()
    setLoading(false)
    if (!j.ok) { setNotice(j.error); return }
    setNotice(null)
    setReturnsAt(j.returnsAt ?? null)
    setClubId(j.clubId ?? null)
    setClubs(j.clubs ?? [])
    setHere(j.in ?? [])
    setAway(j.out ?? [])
    setMade(j.made ?? [])
    setReceived(j.received ?? [])
  }, [])

  useEffect(() => { if (ready) void load() }, [ready, load])

  /** one club's squad, with each man's ceiling. Loaded only when opened. */
  const squadOf = useCallback(async (club: string): Promise<LoanPlayer[]> => {
    const t = await token()
    const r = await fetch(`/api/loans?club=${club}`, {
      headers: { authorization: `Bearer ${t}` },
    })
    const j = await r.json()
    if (!j.ok) { setNotice(j.error); return [] }
    return (j.players ?? []) as LoanPlayer[]
  }, [])

  const send = useCallback(async (body: Record<string, unknown>): Promise<boolean> => {
    setBusy(true)
    try {
      const t = await token()
      const r = await fetch('/api/loans', {
        method: 'POST',
        headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const j = await r.json()
      setNotice(j.ok ? null : j.error)
      await load()
      return Boolean(j.ok)
    } finally {
      setBusy(false)
    }
  }, [load])

  return {
    loading, notice, busy, returnsAt, clubId, clubs,
    here, away, made, received,
    reload: load, squadOf, send,
    ask: (playerId: string, fee: number) => send({ playerId, fee }),
    act: (loanId: string, action: 'accept' | 'refuse' | 'withdraw' | 'return') =>
      send({ loanId, action }),
  }
}
