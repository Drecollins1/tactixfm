'use client'

/**
 * Tactix FM — the tactical pitch  (app/match/[id]/TacticalPitch.tsx)
 *
 * THE SIDE, not the football. It sits under the animated pitch on the Live
 * Match screen, which is untouched: that one shows what is happening, this
 * one shows who is where and lets a manager change it.
 *
 * IT IS THE SQUAD PITCH (chat 92). Ola: "it resembles a grid of rectangular
 * cards, not a professional football tactics screen. Redesign it using the
 * existing Squad pitch as a visual reference." So it is the same picture: a
 * marked pitch with stripes, a circle and two boxes, and men standing on it
 * as discs with their names under them -- and it stands them with
 * `slotsFor()` from lib/squadShape, which is the geometry the squad page
 * itself uses. Not a copy of those coordinates: the function.
 *
 * That also settled a question. lib/lineup's TEMPLATES, written for this
 * work, turn out to hold exactly the positions slotsFor lays out, for all
 * seven shapes -- sim/slot-geometry.ts asserts it so the two cannot drift.
 * The engine's idea of a formation and the picture of one are the same
 * eleven places.
 *
 * WHY IT IS ITS OWN FILE. A copy of this markup in a harness would be a
 * different thing that looked the same, and this project has been bitten by
 * exactly that. So BOTH screens mount this file:
 *
 *   app/match/[id]/page.tsx   the real match, talking to the real route
 *   app/dev/tactics           invented players, the real arranger, no server
 *
 * It holds no state and fetches nothing: everything it shows is a prop and
 * everything it does is a callback.
 */

import { slotsFor, type Slot } from '../../../lib/squadShape'
import { FORMATIONS } from '../../../lib/engine/match-engine'

/** The three bands the squad page uses, so a bar means the same thing. */
export function legsClass(freshness: number): string {
  if (freshness >= 75) return 'fresh'
  if (freshness >= 45) return 'tiring'
  return 'spent'
}

/** The disc colour follows what he is WORTH there, as on the squad page. */
function band(worth: number): string {
  if (worth >= 80) return 'w1'
  if (worth >= 65) return 'w2'
  return 'w3'
}

/**
 * WHERE EVERYONE WOULD STAND IN A SHAPE.
 *
 * One entry per man: where he is now, where the shape would put him, and
 * what that costs. The screen shows this as a PROPOSAL -- a manager may
 * swap two of them or back out entirely, and nothing has changed until he
 * confirms.
 */
export interface Placing {
  id: string
  name: string
  position: string
  from: string
  to: string
  moved: boolean
  lineGap: number
  fit: number
  note: string | null
  rating: number
  effective: number
  freshness: number
}

/**
 * A change the proposal needs. It is QUEUED on confirmation and made at
 * the break by the machinery that already exists -- never here, and never
 * without the manager saying so.
 */
export interface SubOffOn {
  offId: string
  offName: string
  offRating: number
  onId: string
  onName: string
  onRating: number
  slot: string
}

/** The two ways a side can be arranged. */
export type ArrangeMode = 'auto' | 'manual'

export interface Proposal {
  formation: string
  /** the shape the side is counted as RIGHT NOW, which is what is being played */
  playingNow: string
  placings: Placing[]
  mode: ArrangeMode
  /** the changes it wants. Auto-pick may want some; manual never does. */
  subs: SubOffOn[]
}

/** As much of a player as this screen needs; `Squad` satisfies it. */
export interface PitchMan {
  id: string
  name: string
  position: string
  overall_rating: number
  plays?: string | null
  freshness?: number | null
  injured_for?: number | null
}

export interface TacticalPitchProps {
  open: boolean
  onToggle: () => void
  working: boolean
  playingNow: string
  savedFormation: string | null
  formations: string[]
  proposal: Proposal | null
  adjust: string | null
  mode: ArrangeMode
  onMode: (mode: ArrangeMode) => void
  subsLeft: number
  pausesLeft: number
  queued: number
  onPitch: PitchMan[]
  onBench: PitchMan[]
  onPropose: (formation: string) => void
  onSwap: (id: string) => void
  onConfirm: () => void
  onCancel: () => void
}

/** A man as he stands now, in the same shape a Placing has. */
const asPlacing = (p: PitchMan): Placing => ({
  id: p.id,
  name: p.name,
  position: p.position,
  from: p.plays ?? p.position,
  to: p.plays ?? p.position,
  moved: false,
  lineGap: 0,
  fit: 1,
  note: null,
  rating: p.overall_rating,
  effective: p.overall_rating,
  freshness: typeof p.freshness === 'number' ? p.freshness : 100,
})

/**
 * Stand the men on the pitch.
 *
 * `slotsFor` gives eleven places with the position each one wants. The
 * arrangement gives eleven men with the position each one is taking. They
 * hold the same positions -- that is what the templates guarantee -- so
 * this pairs them off, left to right where a shape wants two of the same,
 * which is what keeps a left back on the left.
 */
function placeOnPitch(men: Placing[], slots: Slot[]): { man: Placing; slot: Slot }[] {
  const left = [...men]
  const out: { man: Placing; slot: Slot }[] = []
  const byX = [...slots].sort((a, b) => a.x - b.x)
  for (const slot of byX) {
    const at = left.findIndex((m) => m.to === slot.pos)
    if (at < 0) continue
    out.push({ man: left.splice(at, 1)[0], slot })
  }
  // anyone the shape could not seat (it should not happen) goes on the bench row
  for (const m of left) out.push({ man: m, slot: { pos: m.to, x: 50, y: 95 } })
  return out
}

export default function TacticalPitch(props: TacticalPitchProps) {
  const {
    open, onToggle, working, playingNow, savedFormation, formations,
    proposal, adjust, mode, onMode, subsLeft, pausesLeft, queued,
    onPitch, onBench, onPropose, onSwap, onConfirm, onCancel,
  } = props

  const shown = proposal ? proposal.formation : playingNow
  const shape = FORMATIONS[shown]?.shape ?? FORMATIONS['4-4-2'].shape
  const slots = slotsFor(shown, shape)
  const men = proposal ? proposal.placings : onPitch.map(asPlacing)
  const placed = placeOnPitch(men, slots)
  /** 4-2-3-1 stands in five rows and needs the extra height, as on the squad page. */
  const rows = new Set(slots.map((s) => Math.round(s.y))).size
  const comingOn = new Set((proposal?.subs ?? []).map((s) => s.onId))
  const goingOff = new Set((proposal?.subs ?? []).map((s) => s.offId))

  const hurtOf = (id: string) =>
    ((onPitch.find((m) => m.id === id)?.injured_for ?? 0) > 0)

  return (
    <div className="ce-tacticpitch">
      <button className="ce-pill wide" disabled={working} onClick={onToggle}>
        {open ? 'Hide tactical pitch' : 'Tactical pitch'}
      </button>

      {open && (
        <div className="ce-tp">
          {/* CURRENT against PROPOSED, never one word for both */}
          <div className="ce-tphead">
            <div>
              <span className="ce-tplabel">On the pitch now</span>
              <strong>{proposal?.playingNow ?? playingNow}</strong>
            </div>
            {proposal ? (
              <div className="ce-tpprop">
                <span className="ce-tplabel">Proposed</span>
                <strong>{proposal.formation}</strong>
              </div>
            ) : (
              <div className="ce-tpsaved">
                <span className="ce-tplabel">Saved in squad</span>
                <strong>{savedFormation ?? '—'}</strong>
              </div>
            )}
          </div>

          {/* THE TWO WAYS TO ARRANGE, above the pitch where they are seen */}
          <div className="ce-tpmode">
            <button
              type="button"
              className={mode === 'auto' ? 'ce-pill on' : 'ce-pill'}
              disabled={working}
              onClick={() => onMode('auto')}
            >
              Auto-pick best fit
            </button>
            <button
              type="button"
              className={mode === 'manual' ? 'ce-pill on' : 'ce-pill'}
              disabled={working}
              onClick={() => onMode('manual')}
            >
              Manual
            </button>
          </div>

          <div className="ce-tpcount">
            <span>
              <b>{subsLeft}</b> of 5 substitutions
              {queued > 0 ? <em> · {queued} waiting</em> : null}
            </span>
            <span><b>{pausesLeft}</b> of 3 stoppages</span>
          </div>

          {/* THE PITCH */}
          <div
            className="ce-tpitch"
            style={{ ['--tph' as string]: rows >= 5 ? '27rem' : '23rem' }}
          >
            <div className="stripes" aria-hidden />
            <div className="circle" aria-hidden />
            <div className="halfway" aria-hidden />
            <div className="boxt" aria-hidden />
            <div className="boxb" aria-hidden />

            {placed.map(({ man: p, slot }) => {
              const hurt = hurtOf(p.id)
              const off = p.effective !== p.rating
              return (
                <button
                  key={p.id}
                  type="button"
                  className={
                    'ce-tpman'
                    + (adjust === p.id ? ' picked' : '')
                    + (comingOn.has(p.id) ? ' arriving' : '')
                  }
                  style={{ left: `${slot.x}%`, top: `${slot.y}%` }}
                  disabled={!proposal || working}
                  aria-pressed={adjust === p.id}
                  aria-label={
                    `${p.name}, ${p.position}, playing ${p.to}`
                    + (off ? `, worth ${p.effective} here of his own ${p.rating}` : `, rated ${p.rating}`)
                    + (comingOn.has(p.id) ? ', coming on' : '')
                  }
                  onClick={() => onSwap(p.id)}
                >
                  <span className="ce-tpdiscwrap">
                    <span className={`ce-tpdisc ${band(p.effective)}`}>{p.effective}</span>
                    {off ? <span className="ce-tpwas" aria-hidden>{p.rating}</span> : null}
                    {comingOn.has(p.id) ? <span className="ce-tpin" aria-hidden>IN</span> : null}
                    {hurt ? <span className="ce-tphurt" aria-hidden>+</span> : null}
                  </span>
                  <span className="ce-tpunder">
                    <span className="ce-tpslot">
                      {p.position === p.to ? p.to : `${p.position}→${p.to}`}
                    </span>
                    <span className="ce-tpname">{p.name}</span>
                    <span className={`ce-legs ${hurt ? 'hurtbar' : legsClass(p.freshness)}`}>
                      <i style={{ width: `${hurt ? 100 : p.freshness}%` }} />
                    </span>
                  </span>
                </button>
              )
            })}
          </div>

          {proposal && (
            <p className="ce-tphint">
              {adjust
                ? 'Now tap the man he should change places with.'
                : 'Tap two men to swap their places.'}
            </p>
          )}

          {/*
            THE CHANGES IT WANTS. Auto-pick may reach the bench; manual
            never does. Either way these are QUEUED on confirmation and
            made at the break -- never silently spent.
          */}
          {proposal && proposal.subs.length > 0 && (
            <div className="ce-tpsubs">
              <span className="ce-tplabel">
                {proposal.subs.length === 1 ? 'One change' : `${proposal.subs.length} changes`}
                {' '}· queued, not made
              </span>
              {proposal.subs.map((s) => (
                <div className="ce-tpswap" key={s.onId}>
                  <span className="off">↓ {s.offName} <i>{s.offRating}</i></span>
                  <span className="on">↑ {s.onName} <i>{s.onRating}</i> at {s.slot}</span>
                </div>
              ))}
              <p className="ce-tpfoot">
                These go into your plan for the next break. The shape itself
                takes effect from the next minute.
              </p>
            </div>
          )}

          {/* what each man out of position costs, before he says yes */}
          {proposal && proposal.placings.some((p) => p.note) && (
            <ul className="ce-tpnotes">
              {proposal.placings.filter((p) => p.note).map((p) => (
                <li key={p.id} className={p.lineGap > 0 ? 'hard' : ''}>
                  <strong>{p.name}</strong> {p.note}
                </li>
              ))}
            </ul>
          )}

          {/* THE BENCH, read only: making a change is the queue's job */}
          {onBench.length > 0 && (
            <div className="ce-tpbench">
              <span className="ce-tplabel">Bench · {onBench.length}</span>
              <div className="ce-tpbenchrow">
                {onBench.map((p) => {
                  const hurt = (p.injured_for ?? 0) > 0
                  const left = typeof p.freshness === 'number' ? p.freshness : 100
                  const used = comingOn.has(p.id)
                  return (
                    <div className={`ce-tpsub${used ? ' arriving' : ''}`} key={p.id}>
                      <span className="ce-tpslot">{p.plays ?? p.position}</span>
                      <span className="ce-tpname">{p.name}</span>
                      <span className="ce-tpnums">{p.overall_rating}</span>
                      <span className={`ce-legs ${hurt ? 'hurtbar' : legsClass(left)}`}>
                        <i style={{ width: `${hurt ? 100 : left}%` }} />
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* and who is making way */}
          {proposal && goingOff.size > 0 && (
            <p className="ce-tpfoot">
              Making way: {proposal.subs.map((s) => s.offName).join(', ')}.
            </p>
          )}

          <div className="ce-tpshapes">
            {formations.map((f) => (
              <button
                key={f}
                type="button"
                className={
                  'ce-pill'
                  + (proposal?.formation === f ? ' on' : '')
                  + (!proposal && f === playingNow ? ' now' : '')
                }
                disabled={working}
                onClick={() => onPropose(f)}
              >
                {f}
              </button>
            ))}
          </div>

          {proposal && (
            <div className="ce-tpdo">
              <button className="ce-pill" disabled={working} onClick={onCancel}>
                Cancel
              </button>
              <button className="ce-pill go" disabled={working} onClick={onConfirm}>
                Confirm {proposal.formation}
              </button>
            </div>
          )}

          {proposal && (
            <p className="ce-tpfoot">
              Takes effect from the next minute. Your saved squad formation
              does not change.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
