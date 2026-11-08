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

export function ReadinessPanel({ note }: { note: ReadinessNote | null }) {
  if (!note) return null
  return (
    <section className={`tx-ready${note.urgent ? ' isurgent' : ''}`}>
      <b>{note.headline}</b>
      {note.lines.map((line) => (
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
        <Link href="/squad">Open the squad</Link>
      </div>
    </section>
  )
}

/** Interpolated into the dashboard's own stylesheet, and into /dev/readiness. */
export const readinessCss = `
.tx-ready{display:flex;flex-direction:column;gap:7px;margin:0;padding:13px 15px;
  border-radius:14px;font-size:13px;line-height:1.45;
  background:rgba(224,168,74,.1);border:1px solid rgba(224,168,74,.28);color:#E3BE86}
.tx-ready.isurgent{background:rgba(214,88,70,.12);border-color:rgba(214,88,70,.3);color:#E79585}
.tx-ready b{color:#fff;font-size:13.5px}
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
.tx-readyacts{display:flex;gap:14px;margin-top:3px}
.tx-readyacts a{color:var(--bright);font-weight:600}
`
