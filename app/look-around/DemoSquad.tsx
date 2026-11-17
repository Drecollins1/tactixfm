'use client'

/**
 * Tactix FM — the eleven, and where they stand  (/look-around, Squad)
 *
 * THE REAL TACTICAL PITCH. TacticalPitch is the component the live match
 * mounts; arrange(), checkArrangement() and ordersFor() from lib/arrangeXi
 * are the functions the squad route calls; shapeFor() from lib/lineup is
 * what the ENGINE reads to decide what shape a side is actually playing.
 * All four are imported here, not copied, so a visitor moving a man about
 * is moving him the way a manager does -- including being told when the
 * shape he has picked is not the shape his men are standing in.
 *
 * WHAT IS MISSING is the round trip and nothing else: the eleven lives in
 * React state instead of in the database. There is no request to make.
 *
 * SUBSTITUTIONS ARE NOT HERE. The preview lends a visitor a club for five
 * minutes; a substitution needs a match in play, a stoppage and a bench
 * that can be sent on, and the live screen already does all three. Auto-pick
 * is therefore asked to stay inside the eleven -- it is given no
 * substitutions to spend -- so the bench below is there to be read.
 */

import { useState } from 'react'
import { css as matchCss } from '../match/[id]/matchCss'
import TacticalPitch, {
  type Placing, type Proposal, type ArrangeMode, type PitchMan,
} from '../match/[id]/TacticalPitch'
import {
  arrange, bestFit, checkArrangement, ordersFor, effectiveRating,
  type Man, type Candidate,
} from '../../lib/arrangeXi'
import { shapeFor } from '../../lib/lineup'
import { CLUB, XI, BENCH, type DemoMan } from './demo'

const SHAPES = ['4-4-2', '4-3-3', '4-2-3-1', '3-5-2', '5-3-2', '4-5-1']

const asPitchMan = (p: DemoMan): PitchMan => ({
  id: p.id,
  name: p.name,
  position: p.position,
  overall_rating: p.rating,
  plays: p.plays,
  freshness: p.freshness,
  injured_for: p.injured_for,
})

export default function DemoSquad({
  formation, onFormation,
}: {
  formation: string
  onFormation: (f: string) => void
}) {
  const [xi, setXi] = useState<DemoMan[]>(XI)
  const [proposal, setProposal] = useState<Proposal | null>(null)
  const [adjust, setAdjust] = useState<string | null>(null)
  const [mode, setMode] = useState<ArrangeMode>('manual')
  const [open, setOpen] = useState(true)
  const [refused, setRefused] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)

  const men: Man[] = xi.map((p) => ({
    id: p.id, name: p.name, position: p.position, plays: p.plays,
  }))

  /** what the ENGINE would call this side, from the men as they stand */
  const playingNow = shapeFor(
    xi.map((p) => ({ position: p.position, plays: p.plays })),
    formation,
  )

  const rating = new Map([...xi, ...BENCH].map((p) => [p.id, p.rating]))
  const fresh = new Map([...xi, ...BENCH].map((p) => [p.id, p.freshness]))

  const asCandidate = (p: DemoMan, onBench: boolean): Candidate => ({
    id: p.id, name: p.name, position: p.position, plays: p.plays,
    rating: p.rating, freshness: p.freshness,
    injured: p.injured_for > 0, onBench,
  })

  /**
   * The two real ways in. MANUAL arranges the men already out there; AUTO
   * looks for the best arrangement of them -- with no substitutions to
   * spend, so it cannot reach the bench here.
   */
  function propose(want: string, how: ArrangeMode = mode) {
    setRefused(null)
    setAdjust(null)
    setSaid(null)

    if (how === 'manual') {
      const a = arrange(men, want)
      setProposal({
        formation: want,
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
      want,
      0, // no substitutions in the preview: it must stay inside the eleven
    )
    setProposal({
      formation: want,
      playingNow,
      mode: 'auto',
      subs: [],
      placings: fit.chosen.map((c): Placing => {
        const was = [...xi, ...BENCH].find((p) => p.id === c.id)!
        const from = (was.plays ?? was.position) as string
        return {
          id: c.id,
          name: c.name,
          position: c.position,
          from,
          to: c.slot,
          moved: from !== c.slot,
          lineGap: 0,
          fit: c.rating === 0 ? 1 : c.effective / c.rating,
          note: c.position === c.slot
            ? null
            : `A ${c.position} playing ${c.slot}.`
              + (c.effective !== c.rating
                ? ` He gives about ${Math.round((1 - c.effective / c.rating) * 100)}% less there.`
                : ''),
          rating: c.rating,
          effective: c.effective,
          freshness: fresh.get(c.id) ?? 100,
        }
      }),
    })
  }

  /** tap one man, tap another, and they trade places in the draft */
  function swap(id: string) {
    if (!proposal) return
    if (!adjust) { setAdjust(id); return }
    if (adjust === id) { setAdjust(null); return }
    const a = proposal.placings.find((p) => p.id === adjust)
    const b = proposal.placings.find((p) => p.id === id)
    if (!a || !b) { setAdjust(null); return }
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

  /** the real check, and then the real decision about what is stored */
  function confirm() {
    if (!proposal) return
    const assignment = Object.fromEntries(proposal.placings.map((p) => [p.id, p.to]))
    const verdict = checkArrangement(men, proposal.formation, assignment)
    if (!verdict.ok) { setRefused(verdict.why); return }

    const slots = ordersFor(assignment, men)
    const next = xi.map((p) => ({ ...p, plays: (slots[p.id] ?? null) as DemoMan['plays'] }))
    const played = shapeFor(
      next.map((p) => ({ position: p.position, plays: p.plays })),
      proposal.formation,
    )
    setXi(next)
    onFormation(proposal.formation)
    setRefused(null)
    setProposal(null)
    setAdjust(null)
    setSaid(
      played === proposal.formation
        ? `${proposal.formation} it is. Your eleven are standing in it, and the Live Match tab will play it.`
        : `You picked ${proposal.formation}; with these men on the pitch the engine counts it as ${played}. That is what it will play.`,
    )
  }

  const onPitch = xi.map(asPitchMan)
  const onBench = BENCH.map(asPitchMan)

  return (
    <section className="lk-area">
      <style>{matchCss}</style>
      <h2>Squad &amp; Tactics</h2>
      <p className="lk-say">
        This is <b>{CLUB}</b>&rsquo;s eleven. Pick a shape and the men walk
        into it; tap two of them to trade places. The pitch tells you when
        somebody is playing out of position and what it costs him — a left
        back at centre back is still a left back.
      </p>

      <TacticalPitch
        open={open}
        onToggle={() => setOpen((o) => !o)}
        working={false}
        playingNow={playingNow}
        savedFormation={formation}
        formations={SHAPES}
        proposal={proposal}
        adjust={adjust}
        mode={mode}
        onMode={(m) => { setMode(m); if (proposal) propose(proposal.formation, m) }}
        subsMade={0}
        subsTotal={0}
        subsQueued={0}
        pausesLeft={0}
        onPitch={onPitch}
        onBench={onBench}
        onPropose={(f) => propose(f)}
        onSwap={swap}
        onConfirm={confirm}
        onCancel={() => { setProposal(null); setAdjust(null); setRefused(null) }}
        stickyFoot="none"
      />

      {refused && <p className="lk-demo-said"><b>Refused:</b> {refused}</p>}
      {said && <p className="lk-demo-said"><b>Demo:</b> {said}</p>}

      <div className="lk-card" style={{ marginTop: '0.9rem' }}>
        <h3>The eleven</h3>
        <ul className="lk-men">
          {xi.map((p) => (
            <li key={p.id}>
              <b>{p.rating}</b>
              <span className="nm">{p.name}</span>
              <span className="pos">
                {p.plays ?? p.position}
                {p.plays && p.plays !== p.position && <i>a {p.position}</i>}
              </span>
              <span className="pr">{p.profile ?? '—'}</span>
            </li>
          ))}
        </ul>

        <h3 style={{ marginTop: '0.9rem' }}>Substitutes</h3>
        <ul className="lk-men">
          {BENCH.map((p) => (
            <li key={p.id}>
              <b>{p.rating}</b>
              <span className="nm">{p.name}</span>
              <span className="pos">{p.position}</span>
              <span className="pr">
                {p.injured_for > 0 ? `out for ${p.injured_for} matches` : p.profile ?? '—'}
              </span>
            </li>
          ))}
        </ul>
        <p className="lk-note">
          In your own club you would bring one of these on mid-match, at a
          stoppage, five times a game. The preview keeps the bench to be read.
        </p>
      </div>
    </section>
  )
}
