'use client'

/**
 * Tactix FM — the Loans screen, all of it  (110)
 *
 * PHONE FIRST: four lists and one sheet. Who is here on loan, who of mine is
 * away, what I have been asked, and every club in the game to ask. Tapping a
 * club shows its squad; tapping a man opens the sheet.
 *
 * ALL LEAGUES AND ALL TIERS, which is the approved requirement and the thing
 * the market screen cannot do -- that screen reads one league and one tier's
 * prices by design, and the free-agent rules are not touched by any of this.
 *
 * THE SHEET SAYS THREE THINGS BEFORE THE BUTTON: the fee and its ceiling, the
 * real date he comes back, and that there is no refund if he goes back early.
 * Not "until the season ends": the season ends at 22:00 WAT on its last
 * Sunday, so a loan agreed in Sunday morning's window lasts about twelve
 * hours and one agreed on Monday lasts nearly seven days. A manager who is
 * shown only the words cannot tell those apart.
 *
 * EVERY PROP COMES IN, nothing is fetched here, so /dev/loans can show the
 * real component with controlled data -- the shape OfferList already uses.
 */

import { useMemo, useState } from 'react'
import type { LoanClub, LoanPlayer, LoanRow } from '../lib/useLoans'

const fmt = (n: number) => n.toLocaleString('en-GB')

/**
 * WHEN HE COMES HOME: "Sunday 22 November at 22:00 WAT".
 *
 * WAT, AND IT SAYS SO, which is the same decision MarketScreen records for
 * the transfer window and for the same reason. The whole game speaks WAT --
 * kickoffs, the window rule, and this 22:00 rollover gate itself -- and a
 * manager in London shown "21:00" unlabelled beside a window bar saying
 * "22:00 WAT" has two unlabelled times that disagree. One labelled time beats
 * that.
 *
 * hourCycle 'h23' rather than hour12 false: some locales render midnight as
 * "24:00" under hour12 false, and h23 renders it "00:00" in all of them.
 */
export function whenBack(iso: string | null): string {
  if (!iso) return 'the end of the season'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'the end of the season'
  const when = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long',
    hour: '2-digit', minute: '2-digit',
    timeZone: 'Africa/Lagos', hourCycle: 'h23',
  }).format(d)
  // Intl joins the date and the time with a comma; the screen reads better
  // with "at", which is how the rest of the game says it.
  return `${when.replace(/,\s*(?=\d{2}:\d{2})/, ' at ')} WAT`
}

export const loanCss = `
.ln-page { padding: 0 16px 48px; max-width: 48rem; margin: 0 auto; }
.ln-back { margin: 12px 0 0; font-size: 0.85rem; }
.ln-title { margin: 8px 0 2px; font-size: 1.5rem; }
.ln-lede { margin: 0 0 14px; opacity: 0.75; font-size: 0.9rem; line-height: 1.45; }
.ln-said { margin: 0 0 12px; padding: 9px 11px; border-radius: 8px;
  background: rgba(255,255,255,0.1); font-size: 0.88rem; }
.ln-h2 { margin: 22px 0 8px; font-size: 0.8rem; letter-spacing: 0.06em;
  text-transform: uppercase; opacity: 0.6; }
.ln-card { display: block; width: 100%; padding: 11px 12px; margin-bottom: 8px;
  border-radius: 10px; border: 0; background: rgba(255,255,255,0.06);
  color: inherit; text-align: left; font: inherit; }
button.ln-card { cursor: pointer; }
button.ln-card:disabled { cursor: default; opacity: 0.5; }
.ln-top { display: flex; gap: 10px; align-items: center; }
.ln-top .who { flex: 1 1 auto; min-width: 0; }
.ln-nm { display: block; font-weight: 600; }
.ln-sub { display: block; font-size: 0.8rem; opacity: 0.72; margin-top: 2px;
  line-height: 1.35; }
.ln-badge { flex: 0 0 auto; padding: 2px 8px; border-radius: 999px;
  font-size: 0.72rem; background: rgba(255,255,255,0.14); white-space: nowrap; }
.ln-rating { flex: 0 0 auto; font-variant-numeric: tabular-nums; font-weight: 700;
  font-size: 1.05rem; }
.ln-row { display: flex; gap: 8px; margin-top: 10px; }
.ln-btn { flex: 1 1 auto; min-height: 44px; padding: 10px 12px; border-radius: 9px;
  border: 0; background: rgba(255,255,255,0.16); color: inherit; font: inherit;
  font-weight: 600; cursor: pointer; }
.ln-btn.go { background: #1f7a3f; color: #fff; }
.ln-btn:disabled { opacity: 0.5; cursor: default; }
/* thin is narrower and lighter, NOT shorter: it stays 44px tall, because one
   of these sends a borrowed player home and a 38px target on a phone is a
   mis-tap waiting to happen. (No backticks in here: this whole block is a
   template literal, and one would end it.) */
.ln-btn.thin { flex: 0 0 auto; padding: 7px 14px; font-weight: 500; }
.ln-sheet { position: fixed; inset: 0; display: flex; align-items: flex-end;
  justify-content: center; background: rgba(0,0,0,0.55); z-index: 40; }
.ln-sheet .box { width: 100%; max-width: 30rem; padding: 16px 16px 24px;
  border-radius: 14px 14px 0 0; background: #15181d;
  max-height: 88vh; overflow-y: auto; }
.ln-sheet h3 { margin: 0 0 2px; font-size: 1.15rem; }
.ln-facts { margin: 10px 0 0; padding: 0; list-style: none;
  font-size: 0.9rem; line-height: 1.7; }
.ln-fee { display: flex; gap: 8px; align-items: center; margin: 14px 0 2px; }
.ln-fee input { flex: 1 1 auto; min-height: 44px; padding: 10px;
  border-radius: 8px; border: 1px solid rgba(255,255,255,0.22);
  background: rgba(0,0,0,0.3); color: inherit; font: inherit;
  font-variant-numeric: tabular-nums; }
.ln-warn { margin: 10px 0 0; font-size: 0.82rem; opacity: 0.8; line-height: 1.45; }
.ln-none { margin: 0 0 10px; font-size: 0.88rem; opacity: 0.55; }
/* only /dev/loans uses this, to separate its two boards */
.ln-rule { border: 0; border-top: 1px solid rgba(255,255,255,0.14); margin: 26px 0 14px; }
@media (prefers-color-scheme: light) {
  .ln-card, .ln-badge, .ln-btn, .ln-said { background: rgba(0,0,0,0.06); }
  .ln-btn.go { background: #1f7a3f; color: #fff; }
  .ln-sheet .box { background: #fff; }
  .ln-fee input { background: #fff; border-color: rgba(0,0,0,0.2); }
}
`

export interface LoanBoardProps {
  coins: number
  returnsAt: string | null
  clubs: LoanClub[]
  here: LoanRow[]
  away: LoanRow[]
  made: LoanRow[]
  received: LoanRow[]
  /** 111: the last few that were answered, so the answer outlives the screen */
  past?: LoanRow[]
  notice?: string | null
  busy?: boolean
  /** null while a club's squad is loading; omitted when no club is open */
  openClub?: LoanClub | null
  squad?: LoanPlayer[] | null
  onOpenClub?: (club: LoanClub | null) => void
  onAsk?: (player: LoanPlayer, fee: number) => void | Promise<unknown>
  onAct?: (loanId: string, action: 'accept' | 'refuse' | 'withdraw' | 'return') => void
}

export default function LoanBoard(p: LoanBoardProps) {
  const [asking, setAsking] = useState<LoanPlayer | null>(null)
  const [fee, setFee] = useState('0')
  const back = useMemo(() => whenBack(p.returnsAt), [p.returnsAt])
  const busy = Boolean(p.busy)

  return (
    <>
      {p.notice && <p className="ln-said">{p.notice}</p>}

      {p.received.length > 0 && (
        <>
          <h2 className="ln-h2">Asked of you</h2>
          {p.received.map((l) => (
            <div key={l.id} className="ln-card">
              <span className="ln-nm">{l.player_name}</span>
              <span className="ln-sub">
                {l.borrow_club_name} want him until {back}
                {' · '}{l.fee > 0 ? `${fmt(l.fee)} coins` : 'no fee'}
              </span>
              <div className="ln-row">
                <button type="button" className="ln-btn go" disabled={busy}
                  onClick={() => p.onAct?.(l.id, 'accept')}>Let him go</button>
                <button type="button" className="ln-btn" disabled={busy}
                  onClick={() => p.onAct?.(l.id, 'refuse')}>Keep him</button>
              </div>
            </div>
          ))}
        </>
      )}

      <h2 className="ln-h2">Here on loan</h2>
      {p.here.length === 0 && <p className="ln-none">Nobody.</p>}
      {p.here.map((l) => (
        <div key={l.id} className="ln-card">
          <span className="ln-nm">{l.player_name}</span>
          <span className="ln-sub">
            from {l.owner_club_name} · back on {back}
            {l.fee > 0 ? ` · you paid ${fmt(l.fee)}` : ' · no fee'}
          </span>
          <div className="ln-row">
            <button type="button" className="ln-btn thin" disabled={busy}
              onClick={() => p.onAct?.(l.id, 'return')}>Send him back now</button>
          </div>
          <p className="ln-warn">Sending him back early does not refund the fee.</p>
        </div>
      ))}

      <h2 className="ln-h2">Out on loan</h2>
      {p.away.length === 0 && <p className="ln-none">Nobody.</p>}
      {p.away.map((l) => (
        <div key={l.id} className="ln-card">
          <span className="ln-nm">{l.player_name}</span>
          <span className="ln-sub">
            at {l.borrow_club_name} · home on {back}
            {l.fee > 0 ? ` · they paid ${fmt(l.fee)}` : ''}
          </span>
        </div>
      ))}

      {p.made.length > 0 && (
        <>
          <h2 className="ln-h2">You have asked for</h2>
          {p.made.map((l) => (
            <div key={l.id} className="ln-card">
              <span className="ln-nm">{l.player_name}</span>
              <span className="ln-sub">
                {l.owner_club_name} have not answered
                {l.fee > 0 ? ` · you offered ${fmt(l.fee)}` : ' · no fee'}
              </span>
              <div className="ln-row">
                <button type="button" className="ln-btn thin" disabled={busy}
                  onClick={() => p.onAct?.(l.id, 'withdraw')}>Take it back</button>
              </div>
            </div>
          ))}
        </>
      )}

      {/**
        * 111: WHAT CAME OF THE LAST FEW, so an answer outlives the screen.
        * A computer club answers while you wait: before this, closing the
        * tab lost the reply and the row simply vanished from "you have
        * asked for". decision_note is the club's own words, kept on the row
        * by decide_loan_ai.
        */}
      {!p.openClub && (p.past ?? []).length > 0 && (
        <>
          <h2 className="ln-h2">Recently answered</h2>
          {(p.past ?? []).slice(0, 5).map((l) => (
            <div key={l.id} className="ln-card">
              <span className="ln-nm">{l.player_name ?? 'A player'}</span>
              <span className="ln-sub">
                {l.owner_club_name ?? 'They'} ·{' '}
                {l.status === 'refused' ? 'said no'
                  : l.status === 'returned' ? 'came home'
                  : l.status === 'withdrawn' ? 'you took it back'
                  : 'expired'}
                {l.decision_note ? ` — ${l.decision_note}` : ''}
              </span>
            </div>
          ))}
        </>
      )}

      <h2 className="ln-h2">{p.openClub ? p.openClub.name : 'Every club, every league'}</h2>

      {!p.openClub && p.clubs.length === 0 && (
        <p className="ln-none">No other clubs to ask.</p>
      )}

      {/**
        * 111: EVERY CLUB, WHICH IS WHAT THE LEDE ALWAYS PROMISED. The two
        * kinds are a different thing to do -- a manager has 24 hours, a
        * computer club answers while you wait -- so each card says which,
        * and that is the only difference between them here.
        */}
      {!p.openClub && p.clubs.map((c) => (
        <button key={c.id} type="button" className="ln-card"
          onClick={() => p.onOpenClub?.(c)}>
          <span className="ln-top">
            <span className="who">
              <span className="ln-nm">{c.name}</span>
              <span className="ln-sub">
                {c.league ?? 'no league'}
                {c.human ? ' · a manager answers' : ' · answers at once'}
              </span>
            </span>
            <span className="ln-badge">{c.tier}</span>
          </span>
        </button>
      ))}

      {p.openClub && (
        <>
          <div className="ln-row" style={{ marginTop: 0, marginBottom: 10 }}>
            <button type="button" className="ln-btn thin"
              onClick={() => p.onOpenClub?.(null)}>&larr; All clubs</button>
          </div>
          {p.squad === null && <p className="ln-none">Loading.</p>}
          {p.squad?.length === 0 && <p className="ln-none">Nobody to borrow here.</p>}
          {(p.squad ?? []).map((man) => {
            /* why he cannot be asked for, in the order the database decides */
            const why = man.away ? 'already on loan'
              : man.not_for_sale ? 'not for sale'
              : man.squad_role === 'Starting XI' ? 'in their eleven'
              : man.asked ? 'you have asked for him'
              : null
            return (
              <button key={man.id} type="button" className="ln-card"
                disabled={Boolean(why) || busy}
                /* a computer club's floor is known, so start there rather
                   than at a nothing it is certain to refuse (111) */
                onClick={() => {
                  setAsking(man)
                  setFee(String(p.openClub && !p.openClub.human && !man.no_fee
                    ? man.min : 0))
                }}>
                <span className="ln-top">
                  <span className="who">
                    <span className="ln-nm">{man.name}</span>
                    <span className="ln-sub">
                      {man.position} · {man.age}
                      {why ? ` · ${why}`
                        : man.no_fee ? ' · free only, his resale hold is still on'
                        : ` · up to ${fmt(man.cap)} coins`}
                    </span>
                  </span>
                  <span className="ln-rating">{man.overall_rating}</span>
                </span>
              </button>
            )
          })}
        </>
      )}

      {asking && (
        <div className="ln-sheet" role="dialog" aria-modal="true"
          aria-label={`Borrow ${asking.name}`} onClick={() => setAsking(null)}>
          <div className="box" onClick={(e) => e.stopPropagation()}>
            <h3>Borrow {asking.name}?</h3>
            <ul className="ln-facts">
              <li>{asking.position}, {asking.age}, rated {asking.overall_rating}</li>
              {p.openClub && <li>From <b>{p.openClub.name}</b></li>}
              <li>He goes back on <b>{back}</b></li>
              <li>
                {asking.no_fee
                  ? <>No fee can be charged for him yet, so this is <b>free</b>.</>
                  : <>Most you may offer: <b>{fmt(asking.cap)}</b> coins</>}
              </li>
              {/**
                * 111: A COMPUTER CLUB'S PRICE, SAID BEFORE IT IS ASKED.
                * It answers at once and will not haggle, so a manager who
                * cannot see the floor would simply be refused and left to
                * guess. loan_min_fee is the same function decide_loan_ai
                * measures the offer against.
                */}
              {p.openClub && !p.openClub.human && !asking.no_fee && (
                <li>They will not take less than <b>{fmt(asking.min)}</b> coins,
                  and they answer at once.</li>
              )}
              {p.openClub && !p.openClub.human && asking.no_fee && (
                <li>They will let him go for <b>nothing</b>, and answer at once.</li>
              )}
              <li>You have {fmt(p.coins)} coins</li>
            </ul>
            {!asking.no_fee && (
              <div className="ln-fee">
                <input type="number" min={0} max={asking.cap} step={500} value={fee}
                  aria-label="Fee in coins" inputMode="numeric"
                  onChange={(e) => setFee(e.target.value)} />
                <span className="ln-badge">coins</span>
              </div>
            )}
            <p className="ln-warn">
              If you send him back before then, <b>the fee is not refunded</b>.
            </p>
            <div className="ln-row">
              <button type="button" className="ln-btn go" disabled={busy}
                onClick={async () => {
                  await p.onAsk?.(asking, asking.no_fee ? 0
                    : Math.max(0, Math.round(Number(fee) || 0)))
                  setAsking(null)
                }}>Ask for him</button>
              <button type="button" className="ln-btn"
                onClick={() => setAsking(null)}>Not now</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
