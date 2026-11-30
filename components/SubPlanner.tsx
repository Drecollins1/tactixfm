/**
 * Tactix FM — the substitution plan, and the two lists it is picked from
 *
 * Chat 81. Everything a manager touches to change his side during a match
 * lives here, so the break and the planning use ONE set of lists. They were
 * the same markup written twice for about an hour, which is how a planner
 * starts offering a man the break already knows is off.
 *
 * It holds no state and fetches nothing: the match page owns the plan, and
 * this draws it. That is also what lets /dev/match show the whole thing
 * filled with invented players, with no match and nobody signed in.
 */

'use client'

import type { ReactNode } from 'react'
import { describe, summarise, type Planned, type Outcome } from '../lib/subQueue'
import { shortName } from '../lib/playerName'

export interface Man {
  id: string
  name: string
  position: string
  overall_rating: number
  squad_role: string
  freshness?: number | null
  injured_for?: number | null
}

/** The lines of a side, in the order they stand (chat 41). */
export const LINES: { label: string; positions: string[] }[] = [
  { label: 'Goalkeeper', positions: ['GK'] },
  { label: 'Defence', positions: ['CB', 'LB', 'RB', 'LWB', 'RWB'] },
  { label: 'Midfield', positions: ['CDM', 'CM', 'CAM', 'LM', 'RM'] },
  { label: 'Attack', positions: ['ST', 'CF', 'LW', 'RW'] },
]

interface PickerProps {
  squad: Man[]
  pickedOff: string | null
  pickedOn: string | null
  setPickedOff: (id: string | null) => void
  setPickedOn: (id: string | null) => void
  disabled: boolean
  /** hide men the plan has already spoken for */
  hideOff?: Set<string>
  hideOn?: Set<string>
  legs: (p: Man) => ReactNode
  /**
   * WHO HAS BEEN SENT OFF IN THIS MATCH (Ola, 18 November).
   *
   * This sheet listed the eleven and knew nothing about dismissals, so a man
   * who had walked in the 29th minute sat in it at 90+3 with nothing beside
   * his name, and could be tapped as the man to take off. make_sub refuses
   * that -- migration 089 raises SENT_OFF for the man going off and the man
   * coming on -- so the tap could only ever end in an error. Absent, nothing
   * is marked, which is what the planner on the squad page wants.
   */
  sentOff?: (id: string) => boolean
}

/**
 * The eleven and the bench, grouped by line with every man's legs under his
 * name (chat 41, from Dare's test): at a stoppage the two questions are who
 * is where and who is spent.
 */
export function SubPicker({
  squad, pickedOff, pickedOn, setPickedOff, setPickedOn, disabled, hideOff, hideOn, legs,
  sentOff,
}: PickerProps) {
  const gone = (id: string) => Boolean(sentOff?.(id))
  const pitch = squad.filter((p) => p.squad_role === 'Starting XI' && !hideOff?.has(p.id))
  const bench = squad.filter((p) => p.squad_role === 'Bench' && !hideOn?.has(p.id))

  return (
    <>
      <h3 className="ce-sub">On the pitch</h3>
      {LINES.map((line) => {
        const men = pitch.filter((p) => line.positions.includes(p.position))
        if (men.length === 0) return null
        return (
          <div key={line.label}>
            <p className="ce-line">{line.label}</p>
            <ul className="ce-players">
              {men.map((p) => (
                <li key={p.id} className={gone(p.id) ? 'ce-gone' : undefined}>
                  <button
                    className={pickedOff === p.id ? 'ce-p on' : 'ce-p'}
                    /* a man who has been sent off is not a man to take off:
                       he has already left the pitch (089) */
                    disabled={disabled || gone(p.id)}
                    onClick={() => setPickedOff(pickedOff === p.id ? null : p.id)}
                  >
                    <span className="ce-p-pos">{p.position}</span>
                    <span className="ce-p-name" title={p.name}>
                      <span>{shortName(p.name)}</span>
                      {gone(p.id)
                        ? <small className="ce-sentoff">sent off</small>
                        : legs(p)}
                    </span>
                    <span className="ce-p-rate">{p.overall_rating}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )
      })}

      <h3 className="ce-sub">Substitutes</h3>
      <ul className="ce-players">
        {bench.map((p) => {
          const hurt = Number(p.injured_for ?? 0) > 0
          return (
            <li key={p.id}>
              <button
                className={pickedOn === p.id ? 'ce-p on' : 'ce-p'}
                disabled={disabled || hurt}
                onClick={() => setPickedOn(pickedOn === p.id ? null : p.id)}
              >
                <span className="ce-p-pos">{p.position}</span>
                <span className="ce-p-name" title={p.name}>
                  <span>{shortName(p.name)}</span>
                  {hurt ? <small className="ce-hurt">injured</small> : legs(p)}
                </span>
                <span className="ce-p-rate">{p.overall_rating}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </>
  )
}

/** The chosen pair, with whatever this moment lets him do about it. */
export function SwapBox({
  off, on, label, onConfirm, onCancel, disabled, className,
}: {
  off: Man | null
  on: Man | null
  label: string
  onConfirm: () => void
  onCancel: () => void
  disabled: boolean
  className?: string
}) {
  if (!off || !on) return null
  return (
    <div className={className ? `ce-swapbox ${className}` : 'ce-swapbox'}>
      <div className="ce-swaprow">
        <span className="ce-arrow off">&darr;</span>
        <span className="ce-p-pos">{off.position}</span>
        <span className="ce-p-name" title={off.name}>{shortName(off.name)}</span>
        <span className="ce-p-rate">{off.overall_rating}</span>
      </div>
      <div className="ce-swaprow">
        <span className="ce-arrow on">&uarr;</span>
        <span className="ce-p-pos">{on.position}</span>
        <span className="ce-p-name" title={on.name}>{shortName(on.name)}</span>
        <span className="ce-p-rate">{on.overall_rating}</span>
      </div>
      <div className="ce-swapactions">
        {/* both buttons wait while a change is in flight, as they always did */}
        <button className="ce-pill" disabled={disabled} onClick={onCancel}>
          Cancel
        </button>
        <button className="ce-pill on" disabled={disabled} onClick={onConfirm}>
          {label}
        </button>
      </div>
    </div>
  )
}

/** What became of the plan once the whistle went. */
export function PlanOutcome({ results, firing }: { results: Outcome[] | null; firing: boolean }) {
  if (firing) return <p className="ce-note">Making your changes&hellip;</p>
  if (!results || results.length === 0) return null
  return (
    <div className="ce-planout">
      <p className="ce-planhead">{summarise(results)}</p>
      <ul className="ce-planlist">
        {results.map((r, i) => (
          <li key={`${r.offId}-${r.onId}-${i}`} className={r.ok ? 'ok' : 'no'}>
            <span className="ce-planmark">{r.ok ? '✓' : '✗'}</span>
            <span>
              {r.on} for {r.off}
              {!r.ok && r.why ? ` — ${r.why}` : ''}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

interface PlannerProps {
  squad: Man[]
  plan: Planned[]
  /** how many he may still make in this match, from the server */
  subsLeft: number
  note: string | null
  working: boolean
  pickedOff: string | null
  pickedOn: string | null
  setPickedOff: (id: string | null) => void
  setPickedOn: (id: string | null) => void
  onAdd: () => void
  onRemove: (index: number) => void
  legs: (p: Man) => ReactNode
  /** who has been sent off in this match, passed through to the sheet */
  sentOff?: (id: string) => boolean
}

/**
 * Planning, while there is time to think.
 *
 * Reads as a team sheet rather than a form: a numbered list he can take in at
 * a glance, because he is watching the football, not this.
 */
export function SubPlanner({
  squad, plan, subsLeft, note, working,
  pickedOff, pickedOn, setPickedOff, setPickedOn, onAdd, onRemove, legs, sentOff,
}: PlannerProps) {
  const left = Math.max(0, subsLeft - plan.length)
  const off = squad.find((p) => p.id === pickedOff) ?? null
  const on = squad.find((p) => p.id === pickedOn) ?? null

  return (
    <div className="ce-plan">
      <h2 className="ce-h2">
        At half time <span>{left} of {subsLeft} left</span>
      </h2>

      {plan.length === 0 ? (
        <p className="ce-note">
          Decide your changes now and they go on at the whistle. Tap a player,
          then a substitute, then Add.
        </p>
      ) : (
        <ul className="ce-planlist">
          {plan.map((q, i) => {
            const n = describe(squad, q)
            return (
              <li key={`${q.offId}-${q.onId}`} className="ok">
                <span className="ce-planmark">{i + 1}</span>
                <span>
                  {n.on} for {n.off}
                </span>
                <button className="ce-ghost ce-planx" onClick={() => onRemove(i)}>
                  Remove
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {note && (
        <p className="ce-error" role="alert">
          {note}
        </p>
      )}

      {left > 0 && (
        <>
          <SwapBox
            off={off}
            on={on}
            label="Add"
            disabled={working}
            onConfirm={onAdd}
            onCancel={() => {
              setPickedOff(null)
              setPickedOn(null)
            }}
            className="planning"
          />
          <SubPicker
            squad={squad}
            pickedOff={pickedOff}
            pickedOn={pickedOn}
            setPickedOff={setPickedOff}
            setPickedOn={setPickedOn}
            disabled={working}
            hideOff={new Set(plan.map((q) => q.offId))}
            hideOn={new Set(plan.map((q) => q.onId))}
            legs={legs}
            sentOff={sentOff}
          />
        </>
      )}

      {/*
        Said plainly rather than in a tooltip, and careful not to promise
        (Ola, chat 82). The plan lives in this page: it is not held anywhere
        on the server, nothing happens if the page is shut, and a change is
        attempted at the whistle rather than guaranteed -- the match is the
        only thing entitled to decide, and it may have moved on.
      */}
      <p className="ce-note ce-planwarn">
        Kept on this page only. Close it, refresh it or lose your connection
        and the plan goes with it. At the whistle each change is attempted in
        turn; any the match no longer allows are reported, not forced.
      </p>
    </div>
  )
}
