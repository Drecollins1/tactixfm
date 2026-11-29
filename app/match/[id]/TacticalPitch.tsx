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
import { CardMark } from './CardMark'
import { shortName } from '../../../lib/playerName'

/** The three bands the squad page uses, so a bar means the same thing. */
export function legsClass(freshness: number): string {
  if (freshness >= 75) return 'fresh'
  if (freshness >= 45) return 'tiring'
  return 'spent'
}

/** Which line of the pitch a position belongs to, for seating the men. */
export const BAND_OF: Record<string, 'GK' | 'DEF' | 'MID' | 'FWD'> = {
  GK: 'GK',
  CB: 'DEF', LB: 'DEF', RB: 'DEF', LWB: 'DEF', RWB: 'DEF',
  CDM: 'MID', CM: 'MID', CAM: 'MID', LM: 'MID', RM: 'MID',
  ST: 'FWD', CF: 'FWD', LW: 'FWD', RW: 'FWD',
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
  /**
   * WHAT IS ACTUALLY STANDING THERE (Ola, 18 November).
   *
   * playingNow is the shape of the eleven on the team sheet, and the header
   * printed it whatever had happened in the match: after G. Afolabi was sent
   * off in round 13 it still read "5-4-1", ten outfield men, while nine were
   * playing and the dots below had already dropped one. This is the same
   * shape with the dismissals taken out -- the one the pitch is drawing --
   * so the words and the dots agree. Absent, the header reads as before.
   */
  onPitchLabel?: string
  savedFormation: string | null
  formations: string[]
  proposal: Proposal | null
  adjust: string | null
  mode: ArrangeMode
  onMode: (mode: ArrangeMode) => void
  /** substitutions actually MADE -- the only count that has happened */
  subsMade: number
  /** the five */
  subsTotal: number
  /** waiting for a stoppage: never added to made, never taken from it */
  subsQueued: number
  pausesLeft: number
  onPitch: PitchMan[]
  onBench: PitchMan[]
  onPropose: (formation: string) => void
  onSwap: (id: string) => void
  /**
   * MANUAL REACHES THE BENCH (Ola, 10 November: "Manual must let me choose
   * the team I want").
   *
   * Tap a man in the proposed eleven, then tap a substitute: he takes that
   * place in the DRAFT. Tapping a substitute who is already coming on sends
   * him back again. Without this handler the bench stays what it was, a list
   * to read, which is what left a manager tapping a striker to no effect.
   */
  onBenchPick?: (id: string) => void
  onConfirm: () => void
  onCancel: () => void
  /**
   * WHERE CONFIRM MAY PIN ITSELF (Ola, 3 Nov: "I should never have to scroll
   * through the pitch and substitutes just to confirm").
   *
   * Three things already share the foot of the screen and must never be sat
   * on: the bottom menu at 4.6rem, "Done -- restart play" above it while a
   * stoppage is running, and the swap box above that while two players are
   * picked. So the caller says which slot is free rather than this component
   * guessing:
   *
   *   'low'   nothing else down there -- pin just above the menu
   *   'high'  a stoppage is running -- pin above the Done bar as well
   *   'none'  the swap box is out -- do not pin at all, sit in the flow
   *
   * 'none' is not a compromise: the swap box means the manager is in the
   * middle of a substitution, not a formation, and two pinned bars arguing
   * over the same inch of screen is exactly what this change is meant to stop.
   */
  stickyFoot?: 'low' | 'high' | 'none'
  /**
   * WHAT THIS MAN IS CARRYING IN THIS MATCH (chat 93).
   *
   * A function rather than a map, so the caller owns how bookings are read
   * and this component only asks. Absent, nothing is marked and the screen
   * behaves exactly as it did before.
   */
  bookingFor?: (id: string) => { yellows: number; sentOff: boolean }
}

const NO_CARDS = { yellows: 0, sentOff: false }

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
  /**
   * BY LINE FIRST, THEN BY POSITION.
   *
   * This paired a man to a slot of exactly his position and dropped anyone
   * it could not match onto a heap at the bottom of the pitch. With a
   * proposal that was fine -- every man holds a template position. With NO
   * proposal it was not: a side standing LM, CAM, ST reads as a 4-3-3, and
   * a 4-3-3 has no LM, no CAM and only one ST, so three men were left over
   * and drawn on top of the goalkeeper. Ola saw it before a formation was
   * picked, which is the first thing the screen ever shows.
   *
   * The lines always agree -- the shape being drawn is the one derived
   * from these very men -- so the line is what seats them, and the exact
   * position only decides who gets which place within it. Left-sided men
   * go to left-sided slots, and nobody is left over.
   */
  const lineOf = (pos: string) => BAND_OF[pos] ?? 'MID'
  const side = (pos: string) =>
    pos.startsWith('L') ? 0 : pos.startsWith('R') ? 2 : 1

  const out: { man: Placing; slot: Slot }[] = []
  const spare: Slot[] = []

  for (const band of ['GK', 'DEF', 'MID', 'FWD'] as const) {
    const here = slots.filter((s) => lineOf(s.pos) === band).sort((a, b) => a.x - b.x)
    const theirs = men.filter((m) => lineOf(m.to) === band)

    // exact position first, so a left back takes the left-back place
    const free = [...here]
    const unplaced: Placing[] = []
    for (const m of theirs) {
      const at = free.findIndex((s) => s.pos === m.to)
      if (at >= 0) out.push({ man: m, slot: free.splice(at, 1)[0] })
      else unplaced.push(m)
    }
    // then by which side of the pitch he belongs on, left to right
    unplaced.sort((a, b) => side(a.to) - side(b.to))
    for (const m of unplaced) {
      if (free.length === 0) break
      let best = 0
      for (let i = 1; i < free.length; i++) {
        if (Math.abs(side(free[i].pos) - side(m.to)) < Math.abs(side(free[best].pos) - side(m.to))) best = i
      }
      out.push({ man: m, slot: free.splice(best, 1)[0] })
    }
    spare.push(...free)
  }

  /**
   * Only reachable if the lines genuinely disagree with the shape, which
   * the templates rule out -- but a man drawn in the wrong place is better
   * than a man drawn on top of the keeper, so leftovers take leftover
   * slots rather than a heap.
   */
  const seated = new Set(out.map((x) => x.man.id))
  for (const m of men) {
    if (seated.has(m.id)) continue
    const slot = spare.shift()
    if (slot) out.push({ man: m, slot })
  }
  return out
}

export default function TacticalPitch(props: TacticalPitchProps) {
  const {
    open, onToggle, working, playingNow, onPitchLabel, savedFormation, formations,
    proposal, adjust, mode, onMode, subsMade, subsTotal, subsQueued, pausesLeft,
    onPitch, onBench, onPropose, onSwap, onBenchPick, onConfirm, onCancel,
    stickyFoot = 'low',
    bookingFor,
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
      {/*
        TEAM MANAGEMENT, not "tactical pitch" (Ola, 3 Nov). The section does
        formations, where everyone stands, and substitutions; the pitch is how
        it shows them, not what it is.
      */}
      <button className="ce-pill wide" disabled={working} onClick={onToggle}>
        {open ? 'Hide Team Management' : 'Team Management'}
      </button>

      {open && (
        <div className="ce-tp">
          {/* CURRENT against PROPOSED, never one word for both */}
          <div className="ce-tphead">
            <div>
              <span className="ce-tplabel">On the pitch now</span>
              <strong>{proposal?.playingNow ?? onPitchLabel ?? playingNow}</strong>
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
            <span><b>{subsMade}</b> made</span>
            <span><b>{subsQueued}</b> waiting</span>
            <span><b>{Math.max(0, subsTotal - subsMade - subsQueued)}</b> left of {subsTotal}</span>
            <span><b>{pausesLeft}</b> stoppages</span>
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
              const cards = bookingFor?.(p.id) ?? NO_CARDS
              return (
                <button
                  key={p.id}
                  type="button"
                  className={
                    'ce-tpman'
                    + (adjust === p.id ? ' picked' : '')
                    + (comingOn.has(p.id) ? ' arriving' : '')
                    + (cards.sentOff ? ' ce-off' : '')
                  }
                  style={{ left: `${slot.x}%`, top: `${slot.y}%` }}
                  /* A man who has been sent off cannot be moved, swapped or
                     replaced -- he is not on the pitch to be rearranged. */
                  disabled={!proposal || working || cards.sentOff}
                  aria-pressed={adjust === p.id}
                  aria-label={
                    `${p.name}, ${p.position}, playing ${p.to}`
                    + (off ? `, worth ${p.effective} here of his own ${p.rating}` : `, rated ${p.rating}`)
                    + (comingOn.has(p.id) ? ', coming on' : '')
                    + (cards.sentOff
                      ? ', sent off, he cannot be brought back or replaced'
                      : cards.yellows === 1 ? ', booked, one yellow card'
                      : cards.yellows > 1 ? `, booked, ${cards.yellows} yellow cards` : '')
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
                    <span className="ce-tpname">
                      {/* the shirt label: the tightest slot on the screen.
                          The aria-label above keeps his full name. */}
                      {shortName(p.name)}
                      {/* the words as well as the colour: "Sent off" is the
                          one marker a manager must not have to infer */}
                      <CardMark
                        yellows={cards.yellows}
                        sentOff={cards.sentOff}
                        withWords={cards.sentOff}
                      />
                    </span>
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
                ? (onBenchPick
                  ? 'Now tap the man he should change places with, or a substitute to bring on in his place.'
                  : 'Now tap the man he should change places with.')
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
                {/*
                  NOT SENT YET, NOT QUEUED (chat 96, from the 5 November
                  review). This block renders inside `proposal &&`, and a
                  proposal is a draft: nothing has been sent anywhere until
                  Confirm is tapped, and confirming clears the proposal, so
                  this label is only ever read BEFORE the queue exists. It
                  said "queued, not made", which was false at the one moment
                  it was visible. The foot below already says where they go.
                */}
                {' '}· not sent yet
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
                  <strong>{shortName(p.name)}</strong> {p.note}
                </li>
              ))}
            </ul>
          )}

          {/*
            THE BENCH. It used to say of itself "read only: making a change is
            the queue's job" -- and it was, a row of plain <div>s with no
            handler, which is why tapping the striker you want did nothing at
            all (Ola, 10 November).

            It is still not where a substitution is MADE. Tapping a man here
            edits the draft, exactly as swapping two men on the pitch does, and
            the change goes to the same queue on Confirm and waits for the same
            stoppage. What has changed is only that a manager can now say which
            man, instead of auto-pick being the only thing allowed to reach
            this row.
          */}
          {onBench.length > 0 && (
            <div className="ce-tpbench">
              <span className="ce-tplabel">
                Bench · {onBench.length}
                {proposal && onBenchPick && adjust ? ' · tap one to bring him on' : ''}
              </span>
              <div className="ce-tpbenchrow">
                {onBench.map((p) => {
                  const hurt = (p.injured_for ?? 0) > 0
                  const left = typeof p.freshness === 'number' ? p.freshness : 100
                  const used = comingOn.has(p.id)
                  const cards = bookingFor?.(p.id) ?? NO_CARDS
                  /** he can be tapped to come on for the picked man, or (if he
                      is already coming on) to be sent back to the bench.
                      A man sent off in this match is none of those: he cannot
                      be brought back on (chat 93). */
                  const live = Boolean(
                    proposal && onBenchPick && !working && !hurt && !cards.sentOff && (adjust || used),
                  )
                  const cls = 'ce-tpsub'
                    + (used ? ' arriving' : '')
                    + (live ? ' pickable' : '')
                    + (cards.sentOff ? ' ce-off' : '')
                  const inside = (
                    <>
                      <span className="ce-tpslot">{p.plays ?? p.position}</span>
                      <span className="ce-tpname">
                        {shortName(p.name)}
                        <CardMark yellows={cards.yellows} sentOff={cards.sentOff} withWords={cards.sentOff} />
                      </span>
                      <span className="ce-tpnums">{p.overall_rating}</span>
                      <span className={`ce-legs ${hurt ? 'hurtbar' : legsClass(left)}`}>
                        <i style={{ width: `${hurt ? 100 : left}%` }} />
                      </span>
                    </>
                  )
                  return live ? (
                    <button
                      type="button"
                      className={cls}
                      key={p.id}
                      aria-label={
                        used
                          ? `${p.name}, ${p.position}, coming on. Send him back to the bench.`
                          : `Bring on ${p.name}, ${p.position}, rated ${p.overall_rating}`
                      }
                      onClick={() => onBenchPick?.(p.id)}
                    >
                      {inside}
                    </button>
                  ) : (
                    <div className={cls} key={p.id}>{inside}</div>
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

          {/*
            SEVEN BUTTONS BECAME ONE DROPDOWN (Ola, 3 Nov). The row of chips
            wrapped onto three lines on a phone and pushed everything below it
            down the screen. The dropdown says the same seven things in one
            line, and picking one still only PROPOSES: the arrangement appears
            on the pitch above and nothing moves until Confirm.

            It reads the proposal first so the box shows what is being
            considered, and falls back to what the side is actually playing.
          */}
          <label className="ce-shapepick">
            <span>Formation</span>
            <select
              value={proposal?.formation ?? playingNow}
              disabled={working}
              onChange={(e) => onPropose(e.target.value)}
            >
              {formations.map((f) => (
                <option key={f} value={f}>
                  {f}{f === playingNow ? ' — on the pitch now' : ''}
                </option>
              ))}
            </select>
          </label>

          {proposal && (
            <div
              className={'ce-tpdo'
                + (stickyFoot === 'low' ? ' pinned' : '')
                + (stickyFoot === 'high' ? ' pinned above-done' : '')}
            >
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
