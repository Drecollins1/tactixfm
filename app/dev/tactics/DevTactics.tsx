'use client'

/**
 * Tactix FM — the tactical pitch, driven by hand  (/dev/tactics)
 *
 * Ola, chat 92: "give me a safe interactive Preview where I can personally
 * test formation changes, rearrange players and confirm without touching
 * production data. Use the actual tactical components and confirmation
 * logic, not fictional controls."
 *
 * So there is nothing fictional here but the players.
 *
 *   the screen      app/match/[id]/TacticalPitch.tsx -- THE component the
 *                   live match mounts, imported, not copied
 *   the arranger    lib/arrangeXi arrange(), the one the route calls
 *   the check       lib/arrangeXi checkArrangement(), the one that decides
 *                   whether a confirmation is allowed
 *   the orders      lib/arrangeXi ordersFor(), which decides what is stored
 *   the shape       lib/lineup shapeFor(), which is what the ENGINE reads
 *
 * What is missing is the round trip: this keeps the squad in React state
 * instead of in `matches.home_orders`. Everything else a manager touches is
 * the real thing, and the real thing is what is being judged.
 *
 * The eleven is invented, and deliberately awkward in the two ways real
 * squads are: a man out of position already, and -- behind a switch -- a
 * second goalkeeper, which is what put a keeper at centre forward before
 * the arranger learned to send him to the nearest line instead.
 */

import { useState } from 'react'
import { css } from '../../match/[id]/matchCss'
import TacticalPitch, {
  type Placing, type Proposal, type SubOffOn, type ArrangeMode,
} from '../../match/[id]/TacticalPitch'
import {
  arrange, bestFit, checkArrangement, ordersFor, effectiveRating,
  type Man, type Candidate,
} from '../../../lib/arrangeXi'
import { shapeFor } from '../../../lib/lineup'

interface Player {
  id: string
  name: string
  position: string
  overall_rating: number
  freshness: number
  injured_for: number
  /** where he is standing in this match, if not his own position */
  plays: string | null
}

/** Eleven invented men, in a 4-3-3, with one already out of position. */
const XI: Player[] = [
  { id: 'p1', name: 'M. Okonkwo', position: 'GK', overall_rating: 82, freshness: 88, injured_for: 0, plays: null },
  { id: 'p2', name: 'G. Afolabi', position: 'LB', overall_rating: 78, freshness: 91, injured_for: 0, plays: null },
  { id: 'p3', name: 'O. Mensah', position: 'CB', overall_rating: 84, freshness: 93, injured_for: 0, plays: null },
  // a left back already standing at centre back: the thing real squads do
  { id: 'p4', name: 'T. Diallo', position: 'LB', overall_rating: 75, freshness: 86, injured_for: 0, plays: 'CB' },
  { id: 'p5', name: 'F. Okafor', position: 'RB', overall_rating: 80, freshness: 90, injured_for: 0, plays: null },
  { id: 'p6', name: 'S. Adjei', position: 'LM', overall_rating: 86, freshness: 74, injured_for: 0, plays: null },
  { id: 'p7', name: 'S. Chukwu', position: 'CM', overall_rating: 83, freshness: 81, injured_for: 0, plays: null },
  { id: 'p8', name: 'S. Diallo', position: 'CAM', overall_rating: 88, freshness: 62, injured_for: 0, plays: null },
  { id: 'p9', name: 'A. Babatunde', position: 'LW', overall_rating: 85, freshness: 79, injured_for: 0, plays: null },
  { id: 'p10', name: 'G. Keita', position: 'ST', overall_rating: 87, freshness: 84, injured_for: 0, plays: null },
  { id: 'p11', name: 'K. Toure', position: 'ST', overall_rating: 72, freshness: 95, injured_for: 0, plays: null },
]

/** The man who makes the keeper question real: swap him in for K. Toure. */
const SECOND_KEEPER: Player = {
  id: 'p12', name: 'S. Owusu', position: 'GK', overall_rating: 70, freshness: 100, injured_for: 0, plays: null,
}

const BENCH: Player[] = [
  { id: 'b1', name: 'U. Diallo', position: 'CAM', overall_rating: 84, freshness: 100, injured_for: 0, plays: null },
  { id: 'b2', name: 'K. Okonkwo', position: 'CM', overall_rating: 79, freshness: 100, injured_for: 0, plays: null },
  { id: 'b3', name: 'K. Okafor', position: 'CB', overall_rating: 76, freshness: 100, injured_for: 0, plays: null },
  { id: 'b4', name: 'C. Keita', position: 'RM', overall_rating: 73, freshness: 100, injured_for: 0, plays: null },
  { id: 'b5', name: 'Y. Dlamini', position: 'ST', overall_rating: 71, freshness: 100, injured_for: 0, plays: null },
  { id: 'b6', name: 'P. Nwachukwu', position: 'ST', overall_rating: 77, freshness: 100, injured_for: 12, plays: null },
  { id: 'b7', name: 'A. Keita', position: 'GK', overall_rating: 68, freshness: 100, injured_for: 0, plays: null },
]

const SHAPES = ['4-4-2', '4-3-3', '3-5-2', '5-3-2', '4-2-3-1', '4-5-1', '5-4-1']
const SAVED = '4-3-3'

export default function DevTactics() {
  const [twoKeepers, setTwoKeepers] = useState(false)
  const [xi, setXi] = useState<Player[]>(XI)
  const [proposal, setProposal] = useState<Proposal | null>(null)
  const [adjust, setAdjust] = useState<string | null>(null)
  const [confirmed, setConfirmed] = useState<string | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const [log, setLog] = useState<string[]>([])
  const [mode, setMode] = useState<ArrangeMode>('auto')
  /** the five, less those already queued here */
  const [queue, setQueue] = useState<SubOffOn[]>([])

  const men: Man[] = xi.map((p) => ({
    id: p.id, name: p.name, position: p.position, plays: p.plays,
  }))

  const asCandidate = (p: Player, onBench: boolean): Candidate => ({
    id: p.id, name: p.name, position: p.position, plays: p.plays,
    rating: p.overall_rating, freshness: p.freshness,
    injured: p.injured_for > 0, onBench,
  })

  const SUBS_TOTAL = 5
  const subsLeft = SUBS_TOTAL - queue.length

  /** What the ENGINE would play, from the men as they stand. */
  const playingNow = shapeFor(
    xi.map((p) => ({ position: p.position, plays: p.plays })),
    confirmed ?? SAVED,
  )

  function reset(withKeeper: boolean) {
    const base = withKeeper
      ? [...XI.filter((p) => p.id !== 'p11'), SECOND_KEEPER]
      : XI
    setXi(base)
    setTwoKeepers(withKeeper)
    setProposal(null)
    setAdjust(null)
    setConfirmed(null)
    setRefused(null)
    setLog([])
    setQueue([])
  }

  /**
   * The two ways, both real.
   *
   * MANUAL arranges the eleven already out there -- lib/arrangeXi arrange().
   * AUTO-PICK reaches the bench as well -- bestFit() -- and may come back
   * wanting changes, which are shown and then QUEUED, never made.
   */
  function propose(formation: string, how: ArrangeMode = mode) {
    setRefused(null)
    setAdjust(null)
    const rating = new Map([...xi, ...BENCH].map((p) => [p.id, p.overall_rating]))
    const fresh = new Map([...xi, ...BENCH].map((p) => [p.id, p.freshness]))
    const named = new Map([...xi, ...BENCH].map((p) => [p.id, p]))

    if (how === 'manual') {
      const a = arrange(men, formation)
      setProposal({
        formation,
        playingNow,
        mode: 'manual',
        subs: [],
        placings: a.placings.map((p): Placing => ({
          ...p,
          rating: rating.get(p.id) ?? 0,
          effective: effectiveRating(rating.get(p.id) ?? 0, p.position, p.to),
          freshness: fresh.get(p.id) ?? 100,
        })),
      })
      return
    }

    const fit = bestFit(
      xi.map((p) => asCandidate(p, false)),
      BENCH.map((p) => asCandidate(p, true)),
      formation,
      subsLeft,
    )
    const placings: Placing[] = fit.chosen.map((c) => {
      const was = named.get(c.id)!
      const from = c.onBench ? 'bench' : (was.plays ?? was.position)
      return {
        id: c.id,
        name: c.name,
        position: c.position,
        from,
        to: c.slot,
        moved: from !== c.slot,
        lineGap: 0,
        fit: c.rating === 0 ? 1 : c.effective / c.rating,
        note: c.position === c.slot ? null
          : `A ${c.position} playing ${c.slot}.`
            + (c.effective !== c.rating ? ` He gives about ${Math.round((1 - c.effective / c.rating) * 100)}% less there.` : ''),
        rating: c.rating,
        effective: c.effective,
        freshness: fresh.get(c.id) ?? 100,
      }
    })
    setProposal({
      formation,
      playingNow,
      mode: 'auto',
      placings,
      subs: fit.subs.map((s): SubOffOn => ({
        offId: s.offId, offName: s.offName, offRating: rating.get(s.offId) ?? 0,
        onId: s.onId, onName: s.onName, onRating: rating.get(s.onId) ?? 0,
        slot: s.slot,
      })),
    })
  }

  function swap(id: string) {
    if (!proposal) return
    if (!adjust) { setAdjust(id); return }
    if (adjust === id) { setAdjust(null); return }
    const a = proposal.placings.find((p) => p.id === adjust)
    const b = proposal.placings.find((p) => p.id === id)
    if (!a || !b) { setAdjust(null); return }
    const rating = new Map([...xi, ...BENCH].map((p) => [p.id, p.overall_rating]))
    const redo = (p: Placing, to: string): Placing => ({
      ...p,
      to,
      moved: p.from !== to,
      effective: effectiveRating(rating.get(p.id) ?? 0, p.position, to),
    })
    setProposal({
      ...proposal,
      placings: proposal.placings.map((p) =>
        p.id === a.id ? redo(p, b.to) : p.id === b.id ? redo(p, a.to) : p),
    })
    setAdjust(null)
  }

  /**
   * The real check, and then the real decision about what gets stored.
   *
   * A proposal that wants changes is TWO things, and they happen at
   * different times. The shape goes on now, for the men who are out there;
   * the substitutions go into the queue for the next break. So the
   * arrangement confirmed here is always one the CURRENT eleven can stand
   * in -- the side is never left counting to a shape it has not got.
   */
  function confirm() {
    if (!proposal) return

    if (proposal.subs.length > 0) {
      const assignNow = Object.fromEntries(
        arrange(men, proposal.formation).placings.map((p) => [p.id, p.to]),
      )
      const verdictNow = checkArrangement(men, proposal.formation, assignNow)
      if (!verdictNow.ok) { setRefused(verdictNow.why); return }
      const slotsNow = ordersFor(assignNow, men)
      setXi(xi.map((p) => ({ ...p, plays: slotsNow[p.id] ?? null })))
      setQueue([...queue, ...proposal.subs])
      setConfirmed(proposal.formation)
      setRefused(null)
      setLog((l) => [
        `${proposal.formation} confirmed · ${proposal.subs.length} change(s) queued, `
        + `${SUBS_TOTAL - queue.length - proposal.subs.length} substitutions left`,
        ...l,
      ].slice(0, 6))
      setProposal(null)
      setAdjust(null)
      return
    }

    const assignment = Object.fromEntries(proposal.placings.map((p) => [p.id, p.to]))
    const verdict = checkArrangement(men, proposal.formation, assignment)
    if (!verdict.ok) {
      setRefused(verdict.why)
      return
    }
    const slots = ordersFor(assignment, men)
    const next = xi.map((p) => ({ ...p, plays: slots[p.id] ?? null }))
    const played = shapeFor(
      next.map((p) => ({ position: p.position, plays: p.plays })),
      proposal.formation,
    )
    setXi(next)
    setConfirmed(proposal.formation)
    setRefused(null)
    setLog((l) => [
      `${proposal.formation} confirmed — the engine would play ${played}`
      + (played === proposal.formation ? '' : '  ← MISMATCH'),
      ...l,
    ].slice(0, 6))
    setProposal(null)
    setAdjust(null)
  }

  return (
    <main className="ce-page">
      <style>{css}</style>
      <div className="ce-wrap" style={{ maxWidth: '26rem', width: '100%' }}>
        <h1 style={{ fontSize: '1.1rem', margin: '0 0 0.2rem' }}>Tactical pitch</h1>
        <p style={{ fontSize: '0.8rem', color: 'var(--muted)', margin: '0 0 0.75rem', lineHeight: 1.4 }}>
          Development fixture · invented players · nothing is saved anywhere.
          The pitch, the arranger and the confirmation check are the ones the
          live match uses.
        </p>

        <div className="ce-tpshapes" style={{ marginBottom: '0.75rem' }}>
          <button
            type="button"
            className={twoKeepers ? 'ce-pill' : 'ce-pill on'}
            onClick={() => reset(false)}
          >
            One keeper
          </button>
          <button
            type="button"
            className={twoKeepers ? 'ce-pill on' : 'ce-pill'}
            onClick={() => reset(true)}
          >
            Two keepers
          </button>
        </div>

        <TacticalPitch
          open
          onToggle={() => { setProposal(null); setAdjust(null) }}
          working={false}
          playingNow={playingNow}
          savedFormation={SAVED}
          formations={SHAPES}
          proposal={proposal}
          adjust={adjust}
          mode={mode}
          onMode={(m) => {
            setMode(m)
            if (proposal) propose(proposal.formation, m)
          }}
          subsLeft={subsLeft}
          pausesLeft={3}
          queued={queue.length}
          onPitch={xi}
          onBench={BENCH}
          onPropose={(f) => propose(f)}
          onSwap={swap}
          onConfirm={confirm}
          onCancel={() => { setProposal(null); setAdjust(null); setRefused(null) }}
        />

        {refused && (
          <p className="ce-warn" style={{ marginTop: '0.6rem' }}>
            Refused: {refused}
          </p>
        )}

        {log.length > 0 && (
          <ul className="ce-tpnotes" style={{ marginTop: '0.75rem' }}>
            {log.map((line, i) => (
              <li key={i} className={line.includes('MISMATCH') ? 'hard' : ''}>{line}</li>
            ))}
          </ul>
        )}

        <p style={{ fontSize: '0.74rem', color: 'var(--muted)', marginTop: '1rem', lineHeight: 1.4 }}>
          Saved squad formation stays {SAVED} whatever you do here, exactly as
          it would in a real match.
        </p>
      </div>
    </main>
  )
}
