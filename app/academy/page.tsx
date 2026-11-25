'use client'

/**
 * Tactix FM — Academy  (/academy)
 *
 * The session, the reading and the three POSTs: the only things here that can
 * reach the database. Everything visible is in components/AcademyScreen, so
 * the same markup can be shown filled with invented boys at /dev/academy --
 * which is where it is tested, because Preview and local both talk to the
 * PRODUCTION Supabase and real managers' squads are in it.
 *
 *   GET  /api/academy                                      -> the prospects
 *   POST /api/academy { action:'promote', playerId }        -> promote_prospect
 *   POST /api/academy { action:'release', playerId }        -> release_prospect
 *   POST /api/academy { action:'focus', playerId, on }      -> set_training_focus
 *
 * AFTER EVERY WRITE THE WHOLE LIST IS READ AGAIN, rather than patched here.
 * Three of the numbers on this screen -- the places used, the focus places
 * used and the size of the senior squad -- all move when one of these calls
 * succeeds, and two of them are counts the database owns. Re-reading is one
 * round trip and cannot drift; guessing all three would be three chances to
 * be wrong about something the manager is about to act on.
 *
 * ONE WRITE AT A TIME, GUARDED BY A REF. The same lesson as the training
 * screen: state set inside an async handler is not visible to a second tap
 * landing in the same tick, so a ref is what actually stops it. Promote and
 * release are not idempotent -- one deletes a row -- so a dropped second tap
 * is the correct outcome.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useManager } from '../../lib/useManager'
import AcademyScreen from '../../components/AcademyScreen'
import type { Prospect } from '../../components/AcademyScreen'

interface Outgoing {
  id: string
  name: string
  position: string
  overall_rating: number
}

interface Data {
  clubName: string
  slots: number
  focusUsed: number
  squad: number
  squadCap: number
  nextIntakeAt: string | null
  prospects: Prospect[]
  /** who could make way for a prospect, for the atomic swap (113) */
  outgoing: Outgoing[]
}

const EMPTY: Data = {
  clubName: '',
  slots: 1,
  focusUsed: 0,
  squad: 0,
  squadCap: 28,
  nextIntakeAt: null,
  prospects: [],
  outgoing: [],
}

type Loaded =
  | { kind: 'ok'; data: Data }
  | { kind: 'error'; message: string }
  | { kind: 'no-session' }

export default function AcademyPage() {
  const { loading: authLoading, signedIn } = useManager({
    requireAuth: true,
    requireSetup: true,
    requireSquad: true,
  })

  const [data, setData] = useState<Data>(EMPTY)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const inFlight = useRef(false)

  const token = useCallback(async () => {
    const { data: session } = await supabase.auth.getSession()
    return session.session?.access_token ?? null
  }, [])

  const readAcademy = useCallback(async (): Promise<Loaded> => {
    const t = await token()
    if (!t) return { kind: 'no-session' }
    try {
      const res = await fetch('/api/academy', { headers: { Authorization: `Bearer ${t}` } })
      const body = await res.json()
      if (!body.ok) {
        return { kind: 'error', message: body.error ?? 'Could not load your academy.' }
      }
      return {
        kind: 'ok',
        data: {
          clubName: String(body.clubName ?? ''),
          slots: Number(body.slots ?? 1),
          focusUsed: Number(body.focusUsed ?? 0),
          squad: Number(body.squad ?? 0),
          squadCap: Number(body.squadCap ?? 28),
          nextIntakeAt: (body.nextIntakeAt as string | null) ?? null,
          prospects: (body.prospects ?? []) as Prospect[],
          outgoing: (body.outgoing ?? []) as Outgoing[],
        },
      }
    } catch {
      return { kind: 'error', message: 'Could not reach the server.' }
    }
  }, [token])

  const apply = useCallback((r: Loaded) => {
    if (r.kind === 'no-session') return
    if (r.kind === 'error') {
      setError(r.message)
    } else {
      setData(r.data)
      setError(null)
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    if (authLoading || !signedIn) return
    let alive = true
    readAcademy().then((r) => {
      if (alive) apply(r)
    })
    return () => {
      alive = false
    }
  }, [authLoading, signedIn, readAcademy, apply])

  const post = useCallback(
    async (id: string, body: Record<string, unknown>, said: string) => {
      if (inFlight.current) return
      inFlight.current = true
      setBusyId(id)
      setFlash(null)
      try {
        const t = await token()
        if (!t) return
        const res = await fetch('/api/academy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
          body: JSON.stringify({ ...body, playerId: id }),
        })
        const answer = await res.json()
        if (!answer.ok) {
          setError(answer.error ?? 'That did not work.')
        } else {
          setError(null)
          setFlash(said)
        }
      } catch {
        setError('Could not reach the server.')
      } finally {
        inFlight.current = false
        setBusyId(null)
        // the database owns all three counts on this screen: read them back
        apply(await readAcademy())
      }
    },
    [token, apply, readAcademy],
  )

  const nameOf = (id: string) => data.prospects.find((p) => p.id === id)?.name ?? 'He'

  return (
    <AcademyScreen
      clubName={data.clubName}
      slots={data.slots}
      focusUsed={data.focusUsed}
      squad={data.squad}
      squadCap={data.squadCap}
      nextIntakeAt={data.nextIntakeAt}
      prospects={data.prospects}
      outgoing={data.outgoing}
      loading={loading || authLoading}
      error={error}
      flash={flash}
      busyId={busyId}
      onPromote={(id) => {
        const who = nameOf(id)
        void post(id, { action: 'promote' }, `${who} has joined your senior squad as a reserve.`)
      }}
      onReplace={(prospectId, outgoingId) => {
        const who = nameOf(prospectId)
        const gone = data.outgoing.find((o) => o.id === outgoingId)?.name ?? 'He'
        void post(
          prospectId,
          { action: 'replace', outgoingId },
          `${gone} has gone to the market and ${who} has taken his place.`,
        )
      }}
      onRelease={(id) => {
        const who = nameOf(id)
        void post(id, { action: 'release' }, `${who} has left your academy.`)
      }}
      onFocus={(id, on) => {
        const who = nameOf(id)
        void post(
          id,
          { action: 'focus', on },
          on ? `${who} is on training focus.` : `${who} is off training focus.`,
        )
      }}
    />
  )
}
