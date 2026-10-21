/**
 * Tactix FM — do the men fit on the pitch?
 *
 *   npx --yes tsx sim/squad-layout.ts
 *
 * Ola, chat 61, with screenshots from an iPhone and an Android: the
 * midfielders' names and stamina bars were sitting on top of the
 * centre-backs' badges, and the keeper's label fell off the bottom.
 *
 * The reason the earlier checks missed it is worth writing down. They
 * measured badges against badges, names against names, bars against bars
 * -- never a whole man against the man below him. A player is not a badge:
 * he is a badge with a name, a position and a stamina bar hanging under it,
 * and it is that block, 89px of it on a phone, that has to clear the next
 * row.
 *
 * So this checks the arithmetic of slotsFor against the measured block,
 * for every shape at every width a manager actually holds, without needing
 * a browser. The browser check still runs too; this one fails fast and
 * says which row and by how much.
 */

import { FORMATIONS } from '../lib/engine/match-engine'
import { bandsFor, slotsFor } from '../lib/squadShape'
import type { Shape } from '../lib/squadShape'

/** Measured in the browser at 375px and 390px: identical at both. */
const BLOCK = 89        // badge top to the bottom of the stamina bar
const BADGE = 44        // the tap target, centred on the slot
const WIDTH = 66        // how wide a man's block is
const AIR = 4           // the least daylight worth calling a gap

/** What the page gives the pitch for a shape with this many rows. */
const pitchHeight = (rows: number) => (rows >= 5 ? 480 : 392)
const pitchHeightWide = (rows: number) => (rows >= 5 ? 700 : 620)
/** Desktop measures a little taller: bigger badge, bigger type. */
const BLOCK_WIDE = 100
const BADGE_WIDE = 52
const WIDTH_WIDE = 100

const WIDTHS = [360, 375, 390, 412]

let pass = 0
let fail = 0
const failures: string[] = []
function ok(name: string, cond: boolean, detail = '') {
  if (cond) { pass++; return }
  fail++
  failures.push(name + (detail ? '\n      ' + detail : ''))
}

const SHAPES: Record<string, Shape> = Object.fromEntries(
  Object.entries(FORMATIONS).map(([n, f]) => [n, (f as { shape: Shape }).shape]),
)

interface Box { left: number; right: number; top: number; bottom: number; who: string }

/** Every man's whole block, in pixels, as the browser would lay it out. */
function blocks(formation: string, pitchW: number, pitchH: number,
  block: number, badge: number, width: number): Box[] {
  const slots = slotsFor(formation, SHAPES[formation])
  return slots.map((s) => {
    const cx = (s.x / 100) * pitchW
    const cy = (s.y / 100) * pitchH
    return {
      left: cx - width / 2,
      right: cx + width / 2,
      top: cy - badge / 2,
      bottom: cy - badge / 2 + block,
      who: `${s.pos}@${s.x}%,${s.y}%`,
    }
  })
}

const hits = (a: Box, b: Box) =>
  a.right > b.left + AIR && a.left < b.right - AIR &&
  a.bottom > b.top + AIR && a.top < b.bottom - AIR

function check(label: string, formation: string, pitchW: number, pitchH: number,
  block: number, badge: number, width: number) {
  const bs = blocks(formation, pitchW, pitchH, block, badge, width)
  const rows = bandsFor(formation, SHAPES[formation]).length

  ok(`${label} ${formation}: eleven men`, bs.length === 11, `got ${bs.length}`)

  // no two blocks may touch
  const clashes: string[] = []
  for (let i = 0; i < bs.length; i++) {
    for (let j = i + 1; j < bs.length; j++) {
      if (hits(bs[i], bs[j])) clashes.push(`${bs[i].who} x ${bs[j].who}`)
    }
  }
  ok(`${label} ${formation}: no two blocks overlap`, clashes.length === 0,
    clashes.slice(0, 3).join(' | '))

  // every block inside the pitch, top and bottom
  const out = bs.filter((b) => b.top < -0.5 || b.bottom > pitchH + 0.5)
  ok(`${label} ${formation}: every block inside the pitch`, out.length === 0,
    out.map((b) => `${b.who} bottom ${b.bottom.toFixed(0)} of ${pitchH}`).join(' | '))

  // and inside it left and right
  const wide = bs.filter((b) => b.left < -0.5 || b.right > pitchW + 0.5)
  ok(`${label} ${formation}: every block inside the width`, wide.length === 0,
    wide.map((b) => `${b.who} ${b.left.toFixed(0)}..${b.right.toFixed(0)} of ${pitchW}`).join(' | '))

  // the rows are far enough apart for a whole man
  const ys = [...new Set(bs.map((b) => Math.round(b.top)))].sort((a, b) => a - b)
  const gaps = ys.slice(1).map((y, i) => y - ys[i])
  ok(`${label} ${formation}: ${rows} rows, each clearing the last`,
    gaps.every((g) => g >= block), `gaps ${gaps.map((g) => g.toFixed(0)).join(', ')} need ${block}`)
}

console.log('A man is a badge, a name, a position and a stamina bar:')
console.log(`  phone   ${BLOCK}px tall, ${WIDTH}px wide, badge ${BADGE}px`)
console.log(`  desktop ${BLOCK_WIDE}px tall, ${WIDTH_WIDE}px wide, badge ${BADGE_WIDE}px`)
console.log('')

for (const formation of Object.keys(SHAPES)) {
  const rows = bandsFor(formation, SHAPES[formation]).length
  for (const w of WIDTHS) {
    // the pitch is the page width less the 14px gutter each side and its border
    check(`${w}px`, formation, w - 30, pitchHeight(rows), BLOCK, BADGE, WIDTH)
  }
  check('desktop', formation, 896, pitchHeightWide(rows), BLOCK_WIDE, BADGE_WIDE, WIDTH_WIDE)
}

console.log('')
for (const formation of Object.keys(SHAPES)) {
  const rows = bandsFor(formation, SHAPES[formation]).length
  const h = pitchHeight(rows)
  const ys = [...new Set(slotsFor(formation, SHAPES[formation]).map((s) => s.y))].sort((a, b) => a - b)
  const px = ys.map((y) => ((y / 100) * h - BADGE / 2).toFixed(0))
  const gaps = px.slice(1).map((y, i) => Number(y) - Number(px[i]))
  console.log(
    formation.padEnd(8), rows, 'rows | pitch', String(h).padStart(3) + 'px',
    '| badge tops', px.join(', ').padEnd(24),
    '| gaps', gaps.join(', ').padEnd(14),
    '| last block ends', (Number(px[px.length - 1]) + BLOCK) + ' of ' + h,
  )
}

console.log('')
console.log(`${pass} checks passed, ${fail} failed`)
for (const f of failures) console.log('  FAIL  ' + f)
process.exit(fail === 0 ? 0 : 1)
