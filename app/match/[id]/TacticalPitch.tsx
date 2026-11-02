'use client'

/**
 * Tactix FM — the tactical pitch  (app/match/[id]/TacticalPitch.tsx)
 *
 * THE SIDE, not the football. It sits under the animated pitch on the Live
 * Match screen, which is untouched: that one shows what is happening, this
 * one shows who is where and lets a manager change it.
 *
 * WHY IT IS ITS OWN FILE. Ola, chat 92: "give me a safe interactive Preview
 * where I can personally test formation changes... Use the actual tactical
 * components and confirmation logic, not fictional controls." A copy of
 * this markup in a harness would be a different thing that looked the same,
 * and this project has been bitten by exactly that before -- a hand-built
 * copy of Club Home hid a paint-order bug for a whole review. So the
 * component is lifted out whole and BOTH screens mount this same file:
 *
 *   app/match/[id]/page.tsx   the real match, talking to the real route
 *   app/dev/tactics           invented players, the real arranger, no server
 *
 * It holds no state and fetches nothing. Everything it shows is a prop and
 * everything it does is a callback, which is what lets the dev route drive
 * it with lib/arrangeXi directly while the match page goes through the API.
 */

/** The three bands the squad page uses, so a bar means the same thing. */
export function legsClass(freshness: number): string {
  if (freshness >= 75) return 'fresh'
  if (freshness >= 45) return 'tiring'
  return 'spent'
}

/** Which band a slot belongs to, for drawing the pitch top to bottom. */
export const BAND_OF: Record<string, 'GK' | 'DEF' | 'MID' | 'FWD'> = {
  GK: 'GK',
  CB: 'DEF', LB: 'DEF', RB: 'DEF', LWB: 'DEF', RWB: 'DEF',
  CDM: 'MID', CM: 'MID', CAM: 'MID', LM: 'MID', RM: 'MID',
  ST: 'FWD', CF: 'FWD', LW: 'FWD', RW: 'FWD',
}

/**
 * AND WHERE ACROSS THE BAND (chat 92).
 *
 * A line that is in one row still reads as nonsense if the men are in the
 * order the arranger happened to place them: Ola's 3-5-2 put the converted
 * right back on the far left, and 4-2-3-1 split its two holding midfielders
 * either side of the attacking one. Left-sided men go left, right-sided men
 * go right, everyone else keeps the middle in the order they came.
 *
 * This is the drawing only. Nothing here reaches the engine, which counts
 * the line and does not care who stands where in it.
 */
const ACROSS: Record<string, number> = {
  LWB: 0, LB: 0, LM: 0, LW: 0,
  CB: 1, CDM: 1, CM: 1, CAM: 1, ST: 1, CF: 1, GK: 1,
  RWB: 2, RB: 2, RM: 2, RW: 2,
}

const leftToRight = <T extends { to: string }>(men: T[]): T[] =>
  men
    .map((m, i) => ({ m, i }))
    .sort((a, b) => (ACROSS[a.m.to] ?? 1) - (ACROSS[b.m.to] ?? 1) || a.i - b.i)
    .map((x) => x.m)

/**
 * WHERE EVERYONE WOULD STAND IN A SHAPE.
 *
 * What the `arrange` action answers, before anything is written. One entry
 * per man: where he is now, where the shape would put him, and what that
 * costs. The screen shows this as a PROPOSAL -- a manager may swap two of
 * them or back out entirely, and nothing has changed until he confirms.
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
  /** the slot the man coming on is wanted in */
  slot: string
}

/** The two ways a side can be arranged (chat 92). */
export type ArrangeMode = 'auto' | 'manual'

export interface Proposal {
  formation: string
  /** the shape the side is counted as RIGHT NOW, which is what is being played */
  playingNow: string
  placings: Placing[]
  /** how it was arrived at */
  mode: ArrangeMode
  /** the changes it wants, if any. Auto-pick may want some; manual never does. */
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
  /** the shape the engine is actually playing, derived from the men */
  playingNow: string
  /** the club's standing choice, which a mid-match shape never changes */
  savedFormation: string | null
  /** the seven a manager may pick */
  formations: string[]
  /** the one being considered, if any */
  proposal: Proposal | null
  /** the first man of a swap, while the proposal is being adjusted */
  adjust: string | null
  /** which way the next proposal is arrived at */
  mode: ArrangeMode
  onMode: (mode: ArrangeMode) => void
  /** of the five, how many are left */
  subsLeft: number
  /** of the three, how many are left */
  pausesLeft: number
  /** how many changes are already waiting in the queue */
  queued: number
  onPitch: PitchMan[]
  onBench: PitchMan[]
  onPropose: (formation: string) => void
  onSwap: (id: string) => void
  onConfirm: () => void
  onCancel: () => void
}

export default function TacticalPitch(props: TacticalPitchProps) {
  const {
    open, onToggle, working, playingNow, savedFormation, formations,
    proposal, adjust, mode, onMode, subsLeft, pausesLeft, queued,
    onPitch, onBench, onPropose, onSwap, onConfirm, onCancel,
  } = props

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

          {/*
            WHAT IS LEFT, where a manager can see it while he decides.
            He had to hold both of these in his head before.
          */}
          <div className="ce-tpcount">
            <span>
              <b>{subsLeft}</b> of 5 substitutions
              {queued > 0 ? <em> · {queued} waiting</em> : null}
            </span>
            <span><b>{pausesLeft}</b> of 3 stoppages</span>
          </div>

          {/* the eleven, in the lines they stand in */}
          <div className="ce-tpgrass">
            {(['FWD', 'MID', 'DEF', 'GK'] as const).map((band) => {
              const men = leftToRight(
                (proposal ? proposal.placings : onPitch.map(asPlacing))
                  .filter((p) => BAND_OF[p.to] === band),
              )
              if (men.length === 0) return null
              /**
               * ONE ROW PER LINE, HOWEVER MANY ARE IN IT (chat 92).
               *
               * This was a flex row and every band of five wrapped to four
               * and one -- Ola saw it on 3-5-2 and it was true of 5-3-2,
               * 4-5-1, 4-2-3-1 and 5-4-1 as well. A line of football is a
               * line; it does not fold. So the band is a grid of exactly as
               * many columns as it has men, and they share the width.
               *
               * `crowd` tightens the type for the fives, which get about
               * 62px each at 360px.
               */
              return (
                <div
                  className={`ce-tpband${men.length >= 5 ? ' crowd' : ''}`}
                  key={band}
                  style={{ gridTemplateColumns: `repeat(${men.length}, minmax(0, 1fr))` }}
                >
                  {men.map((p) => {
                    const hurt = hurtOf(p.id)
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className={
                          'ce-tpman'
                          + (adjust === p.id ? ' picked' : '')
                          + (p.moved ? ' moved' : '')
                          + (p.position !== p.to ? ' outpos' : '')
                        }
                        disabled={!proposal || working}
                        aria-label={`${p.name}, ${p.to}`}
                        onClick={() => onSwap(p.id)}
                      >
                        <span className="ce-tpslot">
                          {p.position === p.to ? p.to : `${p.position}→${p.to}`}
                        </span>
                        <span className="ce-tpname">{p.name}</span>
                        <span className="ce-tpnums">
                          {p.effective !== p.rating
                            ? <>{p.rating}<em>→{p.effective}</em></>
                            : p.rating}
                        </span>
                        <span className={`ce-legs ${hurt ? 'hurtbar' : legsClass(p.freshness)}`}>
                          <i style={{ width: `${hurt ? 100 : p.freshness}%` }} />
                        </span>
                      </button>
                    )
                  })}
                </div>
              )
            })}
          </div>

          {/*
            THE BENCH, so a manager can tell who is there without opening the
            substitution panel. Reading only: making the change is phase 5,
            and nothing here pretends otherwise.
          */}
          {onBench.length > 0 && (
            <div className="ce-tpbench">
              <span className="ce-tplabel">Bench · {onBench.length}</span>
              <div className="ce-tpbenchrow">
                {onBench.map((p) => {
                  const hurt = (p.injured_for ?? 0) > 0
                  const left = typeof p.freshness === 'number' ? p.freshness : 100
                  return (
                    <div className="ce-tpsub" key={p.id}>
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

          {proposal && (
            <p className="ce-tphint">
              {adjust
                ? 'Now tap the man he should change places with.'
                : 'Tap two men to swap their places.'}
            </p>
          )}

          {/* what it costs, before he says yes */}
          {proposal && proposal.placings.some((p) => p.note) && (
            <ul className="ce-tpnotes">
              {proposal.placings.filter((p) => p.note).map((p) => (
                <li key={p.id} className={p.lineGap > 0 ? 'hard' : ''}>
                  <strong>{p.name}</strong> {p.note}
                </li>
              ))}
            </ul>
          )}

          {/*
            THE CHANGES IT WANTS (chat 92). Auto-pick may reach the bench;
            manual never does. Either way these are QUEUED on confirmation
            and made at the break by the machinery that already exists --
            Ola: "Never silently use a substitution."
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
              <p className="ce-tpwhen" style={{ textAlign: 'left', marginTop: '0.35rem' }}>
                These go into your plan for the next break. The shape itself
                takes effect from the next minute.
              </p>
            </div>
          )}

          {/* THE TWO WAYS TO ARRANGE (chat 92) */}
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
          <p className="ce-tpwhen" style={{ margin: '0 0 0.5rem' }}>
            {mode === 'auto'
              ? 'Picks the strongest side it can, bench included, and may ask for changes.'
              : 'Arranges the eleven already on the pitch. No substitutions.'}
          </p>

          {/* the seven shapes */}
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
            <p className="ce-tpwhen">
              Takes effect from the next minute. Your saved squad formation
              does not change.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
