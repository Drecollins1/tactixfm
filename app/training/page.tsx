'use client'

/**
 * Tactix FM — Training  (/training)
 *
 * The session, the fetching and the two POSTs: the only things here that can
 * reach the database. Everything visible is in components/TrainingScreen, so
 * the same markup can be shown filled with invented players at /dev/training
 * — which is where this was tested, because Preview and local both talk to
 * the PRODUCTION Supabase and fifteen real managers' squads are in it.
 *
 * THE TWO CALLS, both of which already existed:
 *
 *   POST /api/squad  { action: 'focus', playerId, on }  -> set_training_focus()
 *   POST /api/training (no body)                        -> upgrade_training()
 *
 * No migration, and no new endpoint. /api/squad gained two additive read-only
 * fields, `coins` and `hubNextCost`, because it returned neither and the hub
 * card needs both.
 *
 * SAVING, AND PUTTING IT BACK (Ola, point 5: "save immediately. Show a saving
 * indicator, confirm success and restore the previous state if the API
 * rejects a change").
 *
 * The switch flips at once, because a switch that waits for a round trip
 * feels broken on a phone. If the server says no, the flip is undone and the
 * reason is shown. The flip is undone from the row's value as it was BEFORE
 * the tap, captured in the closure, rather than by flipping again -- flipping
 * again would be wrong if anything else had moved in between.
 *
 * And the server's own answer wins. set_training_focus() returns
 * { ok, focus, used, slots } from inside the club lock, so when two taps race
 * each other the count shown is the database's, not a guess made here.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useManager } from '../../lib/useManager'
import TrainingScreen from '../../components/TrainingScreen'
import type { TrainingPlayer } from '../../components/TrainingScreen'

interface Data {
  clubName: string
  hubLevel: number
  slots: number
  coins: number
  hubNextCost: number | null
  players: TrainingPlayer[]
}

const EMPTY: Data = {
  clubName: '',
  hubLevel: 1,
  slots: 1,
  coins: 0,
  hubNextCost: null,
  players: [],
}

export default function TrainingPage() {
  const { loading: authLoading, signedIn } = useManager({
    requireAuth: true,
    requireSetup: true,
    requireSquad: true,
  })

  const [data, setData] = useState<Data>(EMPTY)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [upgrading, setUpgrading] = useState(false)

  /**
   * THE GUARD HAS TO BE A REF, NOT THE STATE BESIDE IT.
   *
   * This read `if (savingId) return`, and rapid switching broke it: several
   * taps landing before React commits the first setSavingId all read the
   * same stale null, all pass, and all flip. Five taps in one tick put five
   * men on focus and the hub card read "5 of 3 slots used".
   *
   * The database was never in danger -- set_training_focus() locks the club
   * and raises FOCUS_FULL, so the extra calls were refused and the rows
   * stayed correct. But the screen showed an impossible number and then
   * four rollbacks fought over it, which is its own kind of lie.
   *
   * A ref is written and read in the same tick, so the second tap sees the
   * first. savingId stays as well, because that is what the screen renders.
   */
  const inFlight = useRef(false)

  const token = useCallback(async () => {
    const { data: session } = await supabase.auth.getSession()
    return session.session?.access_token ?? null
  }, [])

  const load = useCallback(async () => {
    const t = await token()
    if (!t) return
    try {
      const res = await fetch('/api/squad', { headers: { Authorization: `Bearer ${t}` } })
      const body = await res.json()
      if (!body.ok) {
        setError(body.error ?? 'Could not load your squad.')
        return
      }
      setData({
        clubName: String(body.club?.name ?? ''),
        // trainingSlots IS the level: one slot per level, 1 to 5 (033).
        hubLevel: Number(body.club?.trainingSlots ?? 1),
        slots: Number(body.club?.trainingSlots ?? 1),
        coins: Number(body.coins ?? 0),
        hubNextCost:
          body.hubNextCost === null || body.hubNextCost === undefined
            ? null
            : Number(body.hubNextCost),
        players: (body.players ?? []) as TrainingPlayer[],
      })
      setError(null)
    } catch {
      setError('Could not reach the server.')
    } finally {
      setLoading(false)
    }
  }, [token])

  useEffect(() => {
    if (!authLoading && signedIn) void load()
  }, [authLoading, signedIn, load])

  async function onFocus(id: string, on: boolean) {
    if (inFlight.current) return
    const before = data.players.find((p) => p.id === id)
    if (!before) return
    inFlight.current = true
    const was = Boolean(before.training_focus)
    const name = before.name

    // flip now; put it back exactly as it was if the server refuses
    setData((d) => ({
      ...d,
      players: d.players.map((p) => (p.id === id ? { ...p, training_focus: on } : p)),
    }))
    setSavingId(id)
    setError(null)
    setFlash(null)

    const undo = () =>
      setData((d) => ({
        ...d,
        players: d.players.map((p) => (p.id === id ? { ...p, training_focus: was } : p)),
      }))

    try {
      const t = await token()
      if (!t) {
        undo()
        setError('Your session has expired. Sign in again.')
        return
      }
      const res = await fetch('/api/squad', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
        body: JSON.stringify({ action: 'focus', playerId: id, on }),
      })
      const body = await res.json()
      if (!body.ok) {
        undo()
        setError(body.error ?? 'Could not change training focus.')
        return
      }
      /**
       * The function answers with the count it saw inside the lock. Trust
       * that over anything worked out here: it is the only number that
       * cannot be stale.
       */
      const used = Number(body.result?.used)
      const slots = Number(body.result?.slots)
      if (Number.isFinite(slots) && slots > 0) {
        setData((d) => ({ ...d, slots, hubLevel: slots }))
      }
      setFlash(
        on
          ? `${name} is on training focus.${Number.isFinite(used) && Number.isFinite(slots) ? ` ${used} of ${slots} slots used.` : ''}`
          : `${name} is off training focus.`,
      )
    } catch {
      undo()
      setError('Could not reach the server. Check your connection.')
    } finally {
      inFlight.current = false
      setSavingId(null)
    }
  }

  /**
   * Buying a hub level moves coins, so nothing is assumed here: the whole
   * squad is read back afterwards and the card redrawn from it.
   */
  async function onUpgrade() {
    if (upgrading) return
    setUpgrading(true)
    setError(null)
    setFlash(null)
    try {
      const t = await token()
      if (!t) {
        setError('Your session has expired. Sign in again.')
        return
      }
      const res = await fetch('/api/training', {
        method: 'POST',
        headers: { Authorization: `Bearer ${t}` },
      })
      const body = await res.json()
      if (!body.ok) {
        setError(body.error ?? 'Could not build your training hub.')
        return
      }
      await load()
      setFlash(`Training hub is now level ${body.result?.level ?? ''}.`.replace(' .', '.'))
    } catch {
      setError('Could not reach the server. Check your connection.')
    } finally {
      setUpgrading(false)
    }
  }

  return (
    <TrainingScreen
      {...data}
      loading={authLoading || loading}
      error={error}
      flash={flash}
      savingId={savingId}
      upgrading={upgrading}
      onFocus={(id, on) => void onFocus(id, on)}
      onUpgrade={() => void onUpgrade()}
    />
  )
}
