'use client'

/**
 * Tactix FM — what is waiting to happen  (PendingChanges.tsx)
 *
 * Phase 4. Ola: "Show a clear summary of proposed formations, positional
 * changes and substitutions. Allow managers to Edit, Cancel or Confirm
 * changes. Clearly distinguish players currently on the pitch from
 * substitutes waiting to come on. Never show a queued substitution as
 * already completed or deduct it from the completed-substitution count."
 *
 * THE THREE NUMBERS. A substitution is in one of three states and the
 * screen used to show two of them added together: it said "2 of 5
 * substitutions" with three queued, which is the remaining count after
 * deducting changes that had not happened. A manager reading that cannot
 * tell what he has actually spent. So all three are shown, separately and
 * in plain words -- MADE, WAITING, LEFT -- and only MADE counts against
 * the five as a thing that has occurred.
 *
 * Like TacticalPitch it holds no state and fetches nothing: the live match
 * and the /dev/tactics fixture both mount this same file.
 */

export interface PendingSub {
  offId: string
  offName: string
  offRating: number
  onId: string
  onName: string
  onRating: number
  slot: string
  /** why it cannot be made, if something has changed since it was queued */
  problem?: string | null
}

export interface PendingChangesProps {
  /** what the engine is playing right now */
  playingNow: string
  /** the club's standing choice, which a live change never touches */
  savedFormation: string | null
  /** substitutions actually made in this match */
  made: number
  /** the five */
  total: number
  /** stoppages left of the three */
  pausesLeft: number
  /** changes waiting for the next stoppage */
  queue: PendingSub[]
  working: boolean
  /** go back to the tactical pitch with this shape loaded */
  onEditShape: () => void
  /** put the side back in the shape the squad page holds */
  onRevertShape: (() => void) | null
  /** drop one waiting change */
  onCancelSub: (onId: string) => void
  /** drop them all */
  onClear: () => void
  /**
   * Shut, after a formation was confirmed (chat 93). Collapsing is a thing
   * the SCREEN does and nothing else: no request is sent, so a change that is
   * waiting on the match row stays waiting and the engine will still make it.
   * Ola: "Never lose or cancel genuinely queued substitutions simply because
   * the panel closes."
   */
  collapsed?: boolean
  /** open it again from the one-line summary */
  onExpand?: () => void
}

export default function PendingChanges(props: PendingChangesProps) {
  const {
    playingNow, savedFormation, made, total, pausesLeft, queue, working,
    onEditShape, onRevertShape, onCancelSub, onClear,
    collapsed = false, onExpand,
  } = props

  const waiting = queue.length
  const left = Math.max(0, total - made - waiting)
  const shapeChanged = Boolean(savedFormation && savedFormation !== playingNow)
  const nothing = !shapeChanged && waiting === 0

  /*
    SHUT AFTER A CONFIRMATION (chat 93). The shape has gone on; saying so
    again, in a panel the manager has to scroll past, is noise. With changes
    still waiting it becomes one line that opens again on a tap; with nothing
    waiting it goes away entirely.
  */
  if (collapsed) {
    if (waiting === 0) return null
    return (
      <div className="ce-pendchip">
        <strong>
          {waiting} substitution{waiting === 1 ? '' : 's'} waiting
        </strong>
        <button type="button" className="ce-link" disabled={working} onClick={onExpand}>
          Edit or cancel
        </button>
      </div>
    )
  }

  return (
    <div className="ce-pend">
      <span className="ce-tplabel">Pending changes</span>

      {nothing && (
        <p className="ce-tpfoot">
          Nothing is waiting. Your side is playing {playingNow} and your saved
          squad formation is {savedFormation ?? '—'}.
        </p>
      )}

      {/*
        THE SHAPE. It is already on -- a formation change takes effect from
        the next minute -- so this is not "proposed", it is "live", and the
        way back is to put the side in the saved shape again.
      */}
      {shapeChanged && (
        <div className="ce-pendrow">
          <div className="ce-pendwhat">
            <span className="ce-pendkind">Shape</span>
            <strong>{savedFormation} &rarr; {playingNow}</strong>
            <span className="ce-pendwhen">live now &middot; saved squad still {savedFormation}</span>
          </div>
          <div className="ce-pendacts">
            <button type="button" className="ce-link" disabled={working} onClick={onEditShape}>
              Edit
            </button>
            {onRevertShape ? (
              <button type="button" className="ce-link warn" disabled={working} onClick={onRevertShape}>
                Revert
              </button>
            ) : null}
          </div>
        </div>
      )}

      {/* THE CHANGES, each one still cancellable because none has happened */}
      {queue.map((q) => (
        <div className={`ce-pendrow${q.problem ? ' broken' : ''}`} key={q.onId}>
          <div className="ce-pendwhat">
            <span className="ce-pendkind">Substitution</span>
            <span className="ce-pendoff">
              <b>On the pitch</b> {q.offName} <i>{q.offRating}</i>
            </span>
            <span className="ce-pendon">
              <b>Waiting to come on</b> {q.onName} <i>{q.onRating}</i> at {q.slot}
            </span>
            <span className="ce-pendwhen">
              {q.problem
                ? q.problem
                : 'goes on at the next stoppage · no stoppage spent'}
            </span>
          </div>
          <div className="ce-pendacts">
            <button
              type="button"
              className="ce-link warn"
              disabled={working}
              onClick={() => onCancelSub(q.onId)}
            >
              Cancel
            </button>
          </div>
        </div>
      ))}

      {/*
        THREE NUMBERS, NEVER TWO. Waiting is not made, and neither is
        subtracted from the other.
      */}
      <div className="ce-pendsums">
        <span><b>{made}</b> made</span>
        <span><b>{waiting}</b> waiting</span>
        <span><b>{left}</b> left of {total}</span>
        <span><b>{pausesLeft}</b> stoppages left</span>
      </div>

      {waiting > 0 && (
        <div className="ce-tpdo">
          <button type="button" className="ce-pill" disabled={working} onClick={onClear}>
            Cancel all {waiting}
          </button>
        </div>
      )}
    </div>
  )
}
