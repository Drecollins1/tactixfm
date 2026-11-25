'use client'
/**
 * Tactix FM — the match finance statement  (113)
 *
 * THE POP-UP, as approved: it appears by itself when a league match of yours
 * has settled and you have not seen the figures yet, and it closes with a
 * single x. No decision to take, nothing to agree to -- it is a statement.
 *
 * THE APPROVED FIELDS, in the approved order, and every one of them comes
 * from the statement row rather than being worked out here:
 *
 *   the match            who, where, which round
 *   opening balance      what was in the purse before the match
 *   match income         what the result earned
 *   the wage bill        the squad's wages for that match, and the men
 *   paid / relieved      what was taken, and what hardship covered
 *   arrears              what could not be paid, and what the club owes now
 *   closing balance      what is in the purse now
 *
 * A PREVIEW IS LABELLED A PREVIEW, LOUDLY. During the approved display-only
 * season every figure above is real except one: nothing was taken. The row
 * says so in a column, and this says so in a sentence, in a banner, and by
 * showing the bill as "would have been" rather than as a deduction. A manager
 * must never close this dialog thinking he has been charged when he has not,
 * nor the other way round.
 *
 * THE BALANCES ARE LABELLED AS OF THE SETTLEMENT, not as "now". They were
 * true when the match finished; by the time somebody reopens the statement
 * from his history a sale or another match may have moved the purse twice.
 * "Coins now" was wrong on a historical row and is the kind of wrong a
 * manager would reasonably act on.
 *
 * IT DISMISSES ONLY WHAT IT SHOWED. The ids are frozen when the dialog opens
 * and sent back on close, so a match that settles while it is open is still
 * waiting next time. The route refuses any id that is not this manager's,
 * and the caller is told how many were actually marked so it can put them
 * back in the queue if the write did not land.
 *
 * SEVERAL AT ONCE READ AS SEVERAL, forwards and back. Two matches can settle
 * between visits -- a catch-up pass, or simply not opening the game all day
 * -- so the dialog pages through them with the count in the heading, and
 * Previous is there because somebody who taps Next too fast has no other way
 * back to the figures he was reading.
 *
 * AND IT IS A REAL DIALOG. Focus moves into it when it opens, Tab is kept
 * inside it while it is there, Escape closes it, and focus goes back to
 * whatever had it before. Without that, a keyboard or screen-reader user is
 * left tabbing around a page that is behind a modal they cannot reach.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

export interface FinanceStatement {
  id: string
  mode: 'preview' | 'charge'
  opponent: string
  home: boolean
  round: number | null
  league: string
  kickedOffAt: string
  result: 'win' | 'draw' | 'loss' | 'forfeit' | null
  squadCount: number
  bill: number
  balanceBefore: number | null
  income: number | null
  wagesPaid: number | null
  reliefApplied: number
  debtRepaid: number
  unpaidAdded: number
  debtAfter: number | null
  balanceAfter: number | null
}

interface Props {
  statements: FinanceStatement[]
  /** called once, with the ids that were shown, when the manager closes it */
  onClose: (shown: string[]) => void
  /**
   * true when the manager opened this himself from his history rather than
   * being shown it. Nothing is dismissed and the footer says so.
   */
  historical?: boolean
}

const coins = (v: number | null | undefined) =>
  v === null || v === undefined ? '—' : v.toLocaleString('en-GB')

const RESULT: Record<string, string> = {
  win: 'Won', draw: 'Drew', loss: 'Lost', forfeit: 'Forfeited',
}

export default function MatchFinances({ statements, onClose, historical }: Props) {
  /**
   * FROZEN AT THE MOMENT IT OPENS. Not `statements` as it arrives on every
   * poll: the batch is what the manager is being shown, and a statement that
   * settles while he is reading must not be marked seen when he closes it.
   * The caller gives this component a new key when a later batch should be
   * offered, which is what makes the next one reachable.
   */
  const [batch] = useState(() => statements.slice(0, 6))
  const [at, setAt] = useState(0)
  const ids = useMemo(() => batch.map(s => s.id), [batch])
  const close = useCallback(() => onClose(ids), [ids, onClose])

  const box = useRef<HTMLDivElement | null>(null)
  const returnTo = useRef<Element | null>(null)

  useEffect(() => {
    returnTo.current = document.activeElement
    const el = box.current
    el?.querySelector<HTMLElement>('.mf-x')?.focus()

    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); return }
      if (e.key !== 'Tab' || !el) return
      const focusable = Array.from(
        el.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], select, input, [tabindex]:not([tabindex="-1"])'),
      ).filter(n => n.offsetParent !== null)
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault(); last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); first.focus()
      }
    }
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('keydown', key)
      const back = returnTo.current
      if (back instanceof HTMLElement && document.contains(back)) back.focus()
    }
  }, [close])

  if (batch.length === 0) return null
  const s = batch[Math.min(at, batch.length - 1)]
  const preview = s.mode === 'preview'
  const when = new Date(s.kickedOffAt)
  const day = when.toLocaleDateString('en-GB',
    { weekday: 'short', day: 'numeric', month: 'short' })

  return (
    <div className="mf-sheet" role="dialog" aria-modal="true"
      aria-label="Match finances" onClick={close}>
      <div className="box" ref={box} onClick={(e) => e.stopPropagation()}>
        <button type="button" className="mf-x" onClick={close} aria-label="Close">
          ×
        </button>

        <h3>
          {RESULT[s.result ?? ''] ?? 'Played'} {s.home ? 'at home to' : 'away at'}{' '}
          {s.opponent}
        </h3>
        <p className="mf-when">
          {day}
          {s.round !== null ? ` · round ${s.round}` : ''}
          {batch.length > 1 ? ` · ${at + 1} of ${batch.length}` : ''}
        </p>

        {preview && (
          <p className="mf-banner">
            Wages are not being taken yet. This is what this match would have
            cost you — your coins are untouched.
          </p>
        )}

        <dl className="mf-rows">
          <div>
            <dt>Coins before the match</dt>
            <dd>{coins(s.balanceBefore)}</dd>
          </div>
          <div>
            <dt>Match income</dt>
            <dd className={Number(s.income) > 0 ? 'up' : ''}>
              {Number(s.income) > 0 ? '+' : ''}{coins(s.income)}
            </dd>
          </div>
          <div>
            <dt>
              Wages, {s.squadCount} player{s.squadCount === 1 ? '' : 's'}
              {preview ? ' (not taken)' : ''}
            </dt>
            <dd className={preview ? 'mf-faint' : 'down'}>
              {preview ? coins(s.bill) : `−${coins(s.bill)}`}
            </dd>
          </div>
          {!preview && s.reliefApplied > 0 && (
            <div>
              <dt>Covered while your club is struggling</dt>
              <dd className="up">+{coins(s.reliefApplied)}</dd>
            </div>
          )}
          {!preview && Number(s.wagesPaid) > 0
            && Number(s.wagesPaid) !== s.bill && (
            <div>
              <dt>Wages actually paid</dt>
              <dd className="down">−{coins(s.wagesPaid)}</dd>
            </div>
          )}
          {!preview && s.debtRepaid > 0 && (
            <div>
              <dt>Towards what you owed</dt>
              <dd className="down">−{coins(s.debtRepaid)}</dd>
            </div>
          )}
          {!preview && s.unpaidAdded > 0 && (
            <div>
              <dt>Could not be paid</dt>
              <dd className="down">{coins(s.unpaidAdded)}</dd>
            </div>
          )}
          <div className="mf-total">
            <dt>Coins after settlement</dt>
            <dd>{coins(s.balanceAfter)}</dd>
          </div>
          {!preview && Number(s.debtAfter) > 0 && (
            <div className="mf-owed">
              <dt>Wages owed after settlement</dt>
              <dd>{coins(s.debtAfter)}</dd>
            </div>
          )}
        </dl>

        {preview && (
          <p className="mf-note">
            Every league match will show you this. When wages start, the bill
            comes out of your coins on the day of the match.
          </p>
        )}
        {historical && (
          <p className="mf-note">
            These are the figures as they stood when the match finished. Your
            coins have moved since.
          </p>
        )}

        <div className="mf-foot">
          <div className="mf-page">
            {batch.length > 1 && (
              <button type="button" className="mf-btn thin" disabled={at === 0}
                onClick={() => setAt(at - 1)}>
                Previous
              </button>
            )}
            {batch.length > 1 && at < batch.length - 1 ? (
              <button type="button" className="mf-btn go"
                onClick={() => setAt(at + 1)}>
                Next match
              </button>
            ) : (
              <button type="button" className="mf-btn go" onClick={close}>
                {historical ? 'Close' : 'Done'}
              </button>
            )}
          </div>
          <a className="mf-link" href="/guide#wages">How wages work</a>
        </div>
      </div>

      <style>{`
.mf-sheet { position: fixed; inset: 0; display: flex; align-items: flex-end;
  justify-content: center; background: rgba(8,10,16,.62); z-index: 90;
  padding: 0; }
.mf-sheet .box { position: relative; width: 100%; max-width: 30rem;
  padding: 18px 16px 20px; border-radius: 16px 16px 0 0; background: #11151f;
  color: #eef1f6; box-shadow: 0 -8px 30px rgba(0,0,0,.45);
  max-height: 92vh; overflow-y: auto; }
.mf-x { position: absolute; top: 6px; right: 8px; width: 40px; height: 40px;
  border: 0; background: transparent; color: #9aa4b6; font-size: 1.7rem;
  line-height: 1; cursor: pointer; }
.mf-x:hover { color: #eef1f6; }
.mf-sheet h3 { margin: 0 34px 2px 0; font-size: 1.12rem; }
.mf-when { margin: 0 0 12px; font-size: .82rem; color: #93a0b4; }
.mf-banner { margin: 0 0 12px; padding: 9px 11px; border-radius: 10px;
  background: #1d2a3d; color: #cfe0f7; font-size: .86rem; line-height: 1.35; }
.mf-rows { margin: 0; display: grid; gap: 1px; }
.mf-rows > div { display: flex; justify-content: space-between; gap: 10px;
  padding: 8px 0; border-bottom: 1px solid #1e2533; }
.mf-rows dt { margin: 0; font-size: .88rem; color: #b8c2d2; }
.mf-rows dd { margin: 0; font-variant-numeric: tabular-nums;
  font-weight: 600; white-space: nowrap; }
.mf-rows dd.up { color: #6ee7a8; }
.mf-rows dd.down { color: #ff9b9b; }
.mf-rows dd.mf-faint { color: #8b95a7; }
.mf-rows .mf-total { border-bottom: 0; padding-top: 11px; }
.mf-rows .mf-total dt, .mf-rows .mf-total dd { font-size: 1.02rem;
  color: #eef1f6; font-weight: 700; }
.mf-rows .mf-owed dt, .mf-rows .mf-owed dd { color: #ffb4b4; }
.mf-note { margin: 11px 0 0; font-size: .8rem; color: #8b95a7;
  line-height: 1.35; }
.mf-foot { margin-top: 14px; display: flex; align-items: center;
  justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.mf-page { display: flex; gap: 8px; }
.mf-btn { min-height: 44px; padding: 0 18px; border: 0; border-radius: 10px;
  background: #27354a; color: #eef1f6; font-size: .95rem; font-weight: 600;
  cursor: pointer; }
.mf-btn.go { background: #2f6df6; }
.mf-btn.thin { background: transparent; border: 1px solid #2b374d; }
.mf-btn:disabled { opacity: .45; cursor: default; }
.mf-btn:focus-visible, .mf-x:focus-visible, .mf-link:focus-visible {
  outline: 2px solid #7aa7ff; outline-offset: 2px; }
.mf-link { font-size: .84rem; color: #9ab6ef; }
@media (min-width: 640px) {
  .mf-sheet { align-items: center; }
  .mf-sheet .box { border-radius: 16px; }
}
@media (prefers-color-scheme: light) {
  .mf-sheet .box { background: #fff; color: #10141c; }
  .mf-rows > div { border-bottom-color: #e6e9ef; }
  .mf-rows dt { color: #4b5566; }
  .mf-banner { background: #e8f0ff; color: #1b3a6b; }
  .mf-rows dd.up { color: #0b7a44; }
  .mf-rows dd.down { color: #b4232a; }
  .mf-rows dd.mf-faint { color: #6b7485; }
  .mf-rows .mf-total dt, .mf-rows .mf-total dd { color: #10141c; }
  .mf-rows .mf-owed dt, .mf-rows .mf-owed dd { color: #a01d24; }
  .mf-x { color: #6b7485; }
  .mf-btn { background: #e6e9ef; color: #10141c; }
  .mf-btn.go { background: #2f6df6; color: #fff; }
  .mf-btn.thin { border-color: #d2d7e0; }
}
      `}</style>
    </div>
  )
}
