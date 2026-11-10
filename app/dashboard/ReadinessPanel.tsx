/**
 * Tactix FM — the squad-readiness panel (chat 60)
 *
 * Who leaves when the season turns, when that is in the manager's own clock,
 * and how long he has to sign a replacement. Silent when there is nothing to
 * say; the warning colours only when a side cannot actually be fielded.
 *
 * ONE COPY OF THE MARKUP. /dev/readiness renders this same component so the
 * urgent states can be looked at without breaking anybody's real squad, and
 * a hand-built lookalike there would be worth nothing -- a copy of a panel
 * hid a paint-order bug once already. The CSS travels with it for the same
 * reason: the dashboard interpolates `readinessCss` into its own stylesheet,
 * so there is exactly one set of rules.
 *
 * The decision about WHAT to say lives in lib/readiness.ts, which is pure
 * and is asserted case by case in sim/readiness-note.ts.
 */

import Link from 'next/link'
import type { ReadinessNote } from '../../lib/readiness'

/**
 * WHAT IS INSIDE, ONCE IT IS OPEN -- or always, when it is urgent.
 *
 * Every line, every name, every date and every action that the panel showed
 * before. Nothing here is new and nothing has been dropped: the exact
 * rollover instant, the window shutting, the next window opening and their
 * zones all live in `note.lines`, worded by lib/readiness.ts exactly as they
 * were (Ola, 9 November: "Preserve the existing warning calculations,
 * accurate deadline wording and timezone information").
 */
function Detail({ note, lines, squadLink }: {
  note: ReadinessNote
  lines: string[]
  squadLink: boolean
}) {
  return (
    <>
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
      {note.leaving.length > 0 ? (
        <ul className="tx-leaving">
          {note.leaving.map((p) => (
            <li key={p.id}>
              <em>{p.position}</em>
              {p.name}
              <i>{p.age}</i>
              <u>{p.rating}</u>
              {p.inXi ? <s>in your eleven</s> : null}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="tx-readyacts">
        {note.canSign ? <Link href="/market">Sign a replacement</Link> : null}
        {squadLink ? <Link href="/squad">Open the squad</Link> : null}
      </div>
    </>
  )
}

/**
 * A SUMMARY THAT OPENS (Ola, 9 November: "The retirement panel currently
 * dominates the page. Start with a concise summary such as '2 players
 * retiring this Sunday · View details'").
 *
 * It measured 272px of a 2,825px page on a 375px screen, in the loudest
 * colour on it, for news about a Sunday a week away -- and it sat directly
 * above the next match.
 *
 * THE SPLIT IS BY URGENCY, NOT BY LENGTH. A side that cannot be fielded --
 * no goalkeeper, an eleven that is short -- is not a detail to go looking
 * for, so it renders exactly as it always did, open, loud, and with no
 * control to shut it ("Keep genuinely urgent problems... visible without
 * expansion"). Everything else is a man retiring a week on Sunday, which is
 * a summary with the detail a tap away.
 *
 * AND THEY ARE TWO SECTIONS, NOT ONE (Ola, 10 November: "In the urgent
 * example, 'Your eleven has only 10 players' is followed by the entire
 * retirement and transfer-window panel. That recreates the oversized
 * warning and leaves 'They leave...' without an introduction").
 *
 * So the urgent block says what is wrong with the side TODAY and offers the
 * one thing to do about it, and the rollover keeps its own labelled fold
 * underneath -- the same fold a manager with no urgent problem sees, with
 * the same contents. Nothing is hidden and nothing is dropped: every line
 * is still rendered, each under a heading that introduces it.
 */
export function ReadinessPanel({ note }: { note: ReadinessNote | null }) {
  if (!note) return null

  /**
   * The rollover section shows whenever there is rollover to talk about --
   * and always when the note is not urgent, because then it IS the note.
   */
  const rollover = note.leaving.length > 0 || note.laterLines.length > 0
  const label = note.urgent
    ? (note.retiringSummary ?? 'The transfer window')
    : note.summary

  return (
    <>
      {note.urgent ? (
        <section className="tx-ready isurgent">
          <b>{note.headline}</b>
          {note.urgentLines.map((line) => (
            <span key={line}>{line}</span>
          ))}
          {/* The fix for THIS problem, and only it. A short eleven is picked
              on the squad page; a keeper the rollover is taking has to be
              bought. The other actions stay with the detail below. */}
          <div className="tx-readyacts">
            <Link href="/squad">Open the squad</Link>
            {!note.urgentNow && note.canSign ? (
              <Link href="/market">Sign a replacement</Link>
            ) : null}
          </div>
        </section>
      ) : null}

      {!note.urgent || rollover ? (
        <details className="tx-ready isfold">
          <summary>
            <b>{label}</b>
            <em>View details</em>
            <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden>
              <path d="M7 10l5 5 5-5" fill="none" stroke="currentColor"
                strokeWidth="2" strokeLinecap="round" />
            </svg>
          </summary>
          <div className="tx-readybody">
            <Detail
              note={note}
              lines={note.urgent ? note.laterLines : note.lines}
              squadLink={!note.urgent}
            />
          </div>
        </details>
      ) : null}
    </>
  )
}

/** Interpolated into the dashboard's own stylesheet, and into /dev/readiness. */
export const readinessCss = `
.tx-ready{display:flex;flex-direction:column;gap:7px;margin:0;padding:13px 15px;
  border-radius:14px;font-size:13px;line-height:1.45;
  background:rgba(224,168,74,.1);border:1px solid rgba(224,168,74,.28);color:#E3BE86}
.tx-ready.isurgent{background:rgba(214,88,70,.12);border-color:rgba(214,88,70,.3);color:#E79585}
.tx-ready b{color:#fff;font-size:13.5px}

/* ---- the summary that opens -------------------------------------------
   A <details> cannot be display:flex and still fold, so the foldable one
   drops the flex and lets the body carry the column instead. Padding moves
   onto the summary and the body so the whole closed row is the hit target:
   48px of it, which is the touch size the rest of the page uses. */
.tx-ready.isfold{display:block;padding:0}
.tx-ready.isfold>summary{display:flex;align-items:center;gap:10px;
  padding:14px 15px;min-height:48px;box-sizing:border-box;cursor:pointer;
  list-style:none}
.tx-ready.isfold>summary::-webkit-details-marker{display:none}
.tx-ready.isfold>summary b{flex:1;min-width:0;font-size:13.5px;line-height:1.35}
.tx-ready.isfold>summary em{font-style:normal;font-weight:600;color:var(--bright);
  font-size:13px;white-space:nowrap}
.tx-ready.isfold>summary svg{flex:0 0 auto;color:var(--bright);
  transition:transform .18s ease}
.tx-ready.isfold[open]>summary svg{transform:rotate(180deg)}
.tx-ready.isfold[open]>summary{padding-bottom:4px}
.tx-readybody{display:flex;flex-direction:column;gap:7px;padding:4px 15px 14px}
@media (prefers-reduced-motion: reduce){
  .tx-ready.isfold>summary svg{transition:none}
}
.tx-leaving{list-style:none;margin:2px 0 0;padding:0;display:flex;
  flex-direction:column;gap:5px}
.tx-leaving li{display:flex;align-items:center;gap:8px;font-size:12.5px;
  padding:6px 9px;border-radius:10px;background:rgba(0,0,0,.18);color:#fff}
.tx-leaving em{font-style:normal;font-weight:700;font-size:10.5px;letter-spacing:.04em;
  min-width:34px;opacity:.72}
.tx-leaving i{font-style:normal;margin-left:auto;opacity:.6;font-size:11.5px}
.tx-leaving i::after{content:' yrs'}
.tx-leaving u{text-decoration:none;font-weight:700;font-variant-numeric:tabular-nums}
.tx-leaving s{text-decoration:none;font-size:10.5px;opacity:.72;white-space:nowrap}
/* the two things to DO about it, so each gets a 44px row (Ola, 9 November) */
.tx-readyacts{display:flex;gap:18px;margin-top:0;flex-wrap:wrap}
.tx-readyacts a{color:var(--bright);font-weight:600;display:inline-flex;
  align-items:center;min-height:44px;padding:0 2px}
`
