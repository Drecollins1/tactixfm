'use client'

/**
 * Tactix FM — every state of the squad-readiness panel, side by side.
 *
 * The REAL component and the REAL stylesheet, not a lookalike: a hand-built
 * copy of a panel hid a paint-order bug once already. Only the payloads are
 * invented, and they are the same shapes sim/readiness-note.ts asserts.
 *
 * The clock is the point of several of these, so the zone selector is here
 * too -- the panel is supposed to show the manager his own time beside
 * Nigeria's, and that is easier to believe when you can switch it.
 */

import { useState } from 'react'
import { ReadinessPanel, readinessCss } from '../../dashboard/ReadinessPanel'
import { readinessNote, type Readiness } from '../../../lib/readiness'
import { useDeviceZone } from '../../../lib/useDeviceZone'

const base: Readiness = {
  squadSize: 25, xi: 11, bench: 7, benchWanted: 7, keepers: 3,
  afterRetirements: 25, keepersAfter: 3, retiring: [],
  retiresAt: '2026-11-15T21:00:00.000Z',
  windowClosesAt: '2026-11-09T23:00:00.000Z',
  windowOpensAt: '2026-11-12T17:00:00.000Z',
  windowOpen: true,
  now: Date.parse('2026-11-08T21:00:00.000Z'),
}
const p = (
  id: string, name: string, position: string, age: number, rating: number, inXi = false,
) => ({ id, name, position, age, rating, inXi })

const CASES: { title: string; note: string; r: Readiness }[] = [
  {
    title: 'In good order',
    note: 'Full side, full bench, nobody leaving. The panel must not appear at all.',
    r: base,
  },
  {
    title: 'A short bench',
    note: 'Information, not an emergency. No red.',
    r: { ...base, bench: 4 },
  },
  {
    title: 'Two retiring',
    note: 'The common case: who, when, and the deadline to replace them.',
    r: {
      ...base, afterRetirements: 23,
      retiring: [
        p('a', 'B. Adeyemi', 'ST', 35, 61, true),
        p('b', 'K. Chukwu', 'LB', 34, 54),
      ],
    },
  },
  {
    title: 'One retiring, window shut',
    note: 'No market link, and it says when the window comes back.',
    r: {
      ...base, afterRetirements: 24, windowOpen: false,
      retiring: [p('c', 'A. Okafor', 'CB', 36, 58)],
    },
  },
  {
    title: 'Losing the last goalkeeper',
    note: 'Urgent. Without a keeper the match cannot be played at all.',
    r: {
      ...base, keepers: 1, keepersAfter: 0, afterRetirements: 24,
      retiring: [p('d', 'C. Bello', 'GK', 37, 63, true)],
    },
  },
  {
    title: 'Falling below eleven',
    note: 'Urgent. Under the proposed rule this side would forfeit.',
    r: {
      ...base, squadSize: 12, afterRetirements: 9, keepersAfter: 2, bench: 1,
      retiring: [
        p('e', 'S. Musa', 'CM', 35, 52, true),
        p('f', 'T. Eze', 'RB', 36, 49, true),
        p('g', 'L. Diallo', 'LW', 38, 47),
      ],
    },
  },
  {
    title: 'An eleven that is already short',
    note: 'Urgent, and about today rather than the rollover.',
    r: { ...base, xi: 9, bench: 5 },
  },
  {
    title: 'No goalkeeper now',
    note: 'The worst case. The fixture cannot run.',
    r: { ...base, keepers: 0, keepersAfter: 0 },
  },
]

const ZONES = ['(this device)', 'Africa/Lagos', 'Europe/London', 'America/New_York', 'Pacific/Auckland']

export default function DevReadiness() {
  const device = useDeviceZone()
  const [zone, setZone] = useState(ZONES[0])
  const using = zone === ZONES[0] ? device : zone

  return (
    <main className="dr">
      <style>{`
        :root{--bright:#7FD4A3;--card:#15181C;--line:#272C33}
        body{margin:0;background:#0C0E11;color:#C9D1D9;
          font-family:system-ui,-apple-system,'Segoe UI',sans-serif}
        .dr{max-width:560px;margin:0 auto;padding:22px 16px 60px}
        .dr h1{font-size:19px;color:#fff;margin:0 0 4px}
        .dr>p{font-size:13px;line-height:1.5;opacity:.72;margin:0 0 18px}
        .dr label{display:flex;gap:9px;align-items:center;font-size:12.5px;
          margin:0 0 22px;flex-wrap:wrap}
        .dr select{background:var(--card);color:#fff;border:1px solid var(--line);
          border-radius:9px;padding:7px 9px;font-size:12.5px}
        .dr code{font-size:11.5px;opacity:.6}
        .case{margin:0 0 26px}
        .case h2{font-size:13px;color:#fff;margin:0 0 3px;font-weight:700}
        .case p{font-size:12px;opacity:.6;margin:0 0 9px;line-height:1.45}
        .silent{font-size:12px;padding:12px 14px;border-radius:14px;
          border:1px dashed var(--line);opacity:.5}
        ${readinessCss}
      `}</style>

      <h1>Squad readiness, every state</h1>
      <p>
        The real panel and the real stylesheet. Only the squads are invented.
        The decision about what each one says is in <code>lib/readiness.ts</code> and
        is asserted case by case in <code>sim/readiness-note.ts</code>.
      </p>

      <label>
        Show the times for
        <select value={zone} onChange={(e) => setZone(e.target.value)}>
          {ZONES.map((z) => <option key={z} value={z}>{z}</option>)}
        </select>
        <code>{using ?? 'not known yet (first paint)'}</code>
      </label>

      {CASES.map((c) => {
        const note = readinessNote(c.r, using)
        return (
          <div className="case" key={c.title}>
            <h2>{c.title}</h2>
            <p>{c.note}</p>
            {note
              ? <ReadinessPanel note={note} />
              : <div className="silent">No panel — nothing worth saying.</div>}
          </div>
        )
      })}
    </main>
  )
}
