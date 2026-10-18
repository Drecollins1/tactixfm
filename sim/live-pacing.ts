/**
 * What LIVE pacing does to each passage.
 *
 * Live gives every match minute exactly four real seconds, whatever
 * football is in it. The replay instead plays each passage at its own
 * natural length. This measures the difference, passage by passage, so
 * "does background passing become unnaturally fast" has a number.
 */
import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import type { Player, Position, Tactic, Team, MatchEvent } from '../lib/engine/types'

const SPM = 4

function side(name: string, r: number, f: string, t: Tactic, st = 1): Team {
  const slots = FORMATION_XI[f] as Position[]
  return {
    name, formation: f, tactic: t, stadium: st,
    players: slots.map((pos, i) => ({
      name: `${name}-${pos}${i}`, position: pos, rating: r, freshness: 100,
    } as Player)),
  }
}
const restore = seedRandom(7)
const result = simulateMatch(
  side('H', 74, '3-5-2', 'attacking', 3),
  side('A', 71, '4-4-2', 'counter'),
)
restore()

const events = (result.events as MatchEvent[]).slice().sort((a, b) => a.minute - b.minute)
const rows: { filler: boolean; natural: number; window: number; rate: number }[] = []
let naturalTotal = 0, liveTotal = 0

for (let i = 0; i < events.length; i++) {
  const ev = events[i]
  if (!ev.sequence || ev.sequence.actions.length === 0) continue
  const natural = ev.sequence.actions.reduce((s, a) => s + a.seconds, 0)
  const next = events[i + 1]
  const gap = next ? Math.max(0, next.minute - ev.minute) : 1
  const window = Math.max(1, gap * SPM)
  naturalTotal += natural
  liveTotal += window
  rows.push({ filler: Boolean(ev.filler), natural, window, rate: natural / window })
}

const show = (label: string, pick: (r: typeof rows[number]) => boolean) => {
  const r = rows.filter(pick).map((x) => x.rate).sort((a, b) => a - b)
  if (!r.length) return
  const q = (f: number) => r[Math.min(r.length - 1, Math.floor(r.length * f))]
  const fast = r.filter((x) => x > 2).length
  console.log(`  ${label.padEnd(12)} ${String(r.length).padStart(3)} passages   ` +
    `speed x: median ${q(0.5).toFixed(2)}  p90 ${q(0.9).toFixed(2)}  worst ${q(1).toFixed(2)}` +
    `   over 2x: ${fast} (${Math.round((100 * fast) / r.length)}%)`)
}

console.log('how much each passage is SPED UP to fit its live window')
console.log('(1.00 = natural speed, 2.00 = twice as fast as written)\n')
show('background', (r) => r.filler)
show('real', (r) => !r.filler)
show('all', () => true)

console.log(`\nwhole match: ${naturalTotal.toFixed(0)}s of football laid end to end`)
console.log(`             ${liveTotal.toFixed(0)}s at live pacing`)
console.log(`             so the replay runs ${(naturalTotal / liveTotal).toFixed(2)}x longer than live`)

const slow = rows.filter((r) => r.rate < 1)
console.log(`\npassages SHORTER than their window (they finish early and the`)
console.log(`men settle until the next one): ${slow.length} of ${rows.length}` +
  `  (${Math.round((100 * slow.length) / rows.length)}%)`)
const dead = slow.reduce((s, r) => s + (r.window - r.natural), 0)
console.log(`that leaves ${dead.toFixed(0)}s of a ${liveTotal.toFixed(0)}s match with a settled ball` +
  `  (${Math.round((100 * dead) / liveTotal)}%)`)
