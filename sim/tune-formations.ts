/**
 * Tactix FM — bring the shapes level (chat 42)
 *
 *   npx --yes tsx sim/tune-formations.ts
 *   npx --yes tsx sim/tune-formations.ts --pairs=400 --rounds=15
 *
 * sim/formations.ts found the shapes about 8 points apart, with 4-4-2 -- the
 * one every club starts on -- the worst in the game. This searches for
 * modifiers that put every shape within a point of level, and prints the block
 * to paste into FORMATIONS.
 *
 * HOW IT ADJUSTS
 *
 * One dial per shape, multiplying its attack, midfield and defence together.
 * That is deliberate: it changes how STRONG a shape is without touching what
 * it is FOR. 4-3-3 keeps attacking 1.34 against defending 0.9 -- the ratio
 * that makes it a front-foot shape -- it just stops being worth more than the
 * others overall.
 *
 * The dials are renormalised to an average of 1 every round, so the league
 * does not quietly get stronger or weaker as a whole and goals per match stay
 * where chat 39 tuned them.
 *
 * WHY TAILORED SQUADS
 *
 * Each shape fields its own natural XI. A formation modifier is a property of
 * the SHAPE; the fact that an AI squad holds 9 midfielders and only 5 forwards
 * is a property of the SQUAD. Compensating for squad depth in here would bake
 * one squad's shape into the engine and come apart the moment a manager buys a
 * third striker. The depth effect is measured separately at the end.
 *
 * A fresh seed each round, so the dials chase the shapes rather than one
 * lucky set of matches.
 */

import { FORMATIONS } from '../lib/engine/match-engine'
import { FORMATION_NAMES, arg, headToHead, num, seedRandom } from './harness'
import type { Tier } from '../lib/playerGenerator'

const PAIRS = arg('pairs', 250)
const ROUNDS = arg('rounds', 12)
const GAIN = arg('gain', 0.4)
const TOLERANCE = arg('tolerance', 1.0)
const SEED = arg('seed', 1)
const TIER = (process.argv.find((a) => a.startsWith('--tier='))?.split('=')[1] ?? 'Bronze') as Tier

/** the modifiers as they are in the engine today, to scale from */
const BASE = Object.fromEntries(
  FORMATION_NAMES.map((f) => [f, { ...FORMATIONS[f] }]),
) as typeof FORMATIONS

const dial: Record<string, number> = Object.fromEntries(FORMATION_NAMES.map((f) => [f, 1]))

function applyDials() {
  for (const f of FORMATION_NAMES) {
    FORMATIONS[f].attackMult = BASE[f].attackMult * dial[f]
    FORMATIONS[f].midfieldMult = BASE[f].midfieldMult * dial[f]
    FORMATIONS[f].defenseMult = BASE[f].defenseMult * dial[f]
  }
}

/** every shape against every other, home and away; returns each one's share of the points */
function measure(pairs: number, tailored: boolean): Record<string, number> {
  const got: Record<string, number> = Object.fromEntries(FORMATION_NAMES.map((f) => [f, 0]))
  const of: Record<string, number> = Object.fromEntries(FORMATION_NAMES.map((f) => [f, 0]))
  for (let i = 0; i < FORMATION_NAMES.length; i++) {
    for (let j = i + 1; j < FORMATION_NAMES.length; j++) {
      const a = FORMATION_NAMES[i]
      const b = FORMATION_NAMES[j]
      const h = headToHead(pairs, { tier: TIER, formation: a, tailored }, { tier: TIER, formation: b, tailored })
      got[a] += h.pointsSharePct
      of[a] += 100
      got[b] += 100 - h.pointsSharePct
      of[b] += 100
    }
  }
  return Object.fromEntries(FORMATION_NAMES.map((f) => [f, (100 * got[f]) / of[f]]))
}

const worstOff = (shares: Record<string, number>) =>
  Math.max(...FORMATION_NAMES.map((f) => Math.abs(shares[f] - 50)))

console.log(
  `\nTuning ${FORMATION_NAMES.length} shapes at ${TIER}, ${PAIRS} pairs a pairing, ` +
    `gain ${GAIN}, target within ${TOLERANCE} of level.\n`,
)
console.log('round  worst   ' + FORMATION_NAMES.map((f) => f.padStart(8)).join(''))

let best = { off: Infinity, dial: { ...dial } }

for (let round = 1; round <= ROUNDS; round++) {
  const restore = seedRandom(SEED + round * 1000)
  let shares: Record<string, number>
  try {
    applyDials()
    shares = measure(PAIRS, true)
  } finally {
    restore()
  }

  const off = worstOff(shares)
  console.log(
    `${String(round).padStart(5)}  ${num(off, 2).padStart(5)}   ` +
      FORMATION_NAMES.map((f) => num(shares[f], 1).padStart(8)).join(''),
  )

  if (off < best.off) best = { off, dial: { ...dial } }
  if (off <= TOLERANCE) break

  // push each shape toward level, then renormalise so the league is unchanged overall
  for (const f of FORMATION_NAMES) dial[f] *= 1 + (GAIN * (50 - shares[f])) / 100
  const mean = FORMATION_NAMES.reduce((s, f) => s + dial[f], 0) / FORMATION_NAMES.length
  for (const f of FORMATION_NAMES) dial[f] /= mean
}

// keep the best round found, not merely the last one
Object.assign(dial, best.dial)
applyDials()

console.log(`\nBest round was ${num(best.off, 2)} off level. Checking it properly...\n`)

const CHECK = PAIRS * 3
const verifyRestore = seedRandom(SEED + 777000)
let tailoredShares: Record<string, number>
let squadShares: Record<string, number>
try {
  tailoredShares = measure(CHECK, true)
  squadShares = measure(Math.round(CHECK / 2), false)
} finally {
  verifyRestore()
}

console.log(`${CHECK} pairs a pairing, a seed never used while tuning:\n`)
console.log('shape     own XI   from a real squad')
for (const f of FORMATION_NAMES) {
  console.log(
    `  ${f.padEnd(8)} ${num(tailoredShares[f], 1).padStart(5)}%   ${num(squadShares[f], 1).padStart(5)}%`,
  )
}
console.log(
  `\nworst off level: ${num(worstOff(tailoredShares), 2)} with its own XI, ` +
    `${num(worstOff(squadShares), 2)} picking from a 25-man squad`,
)

console.log('\n--- paste into lib/engine/match-engine.ts ---\n')
console.log('export const FORMATIONS: Record<string, FormationModifier> = {')
for (const f of FORMATION_NAMES) {
  const m = FORMATIONS[f]
  const s = m.shape
  console.log(
    `  ${JSON.stringify(f).padEnd(10)}: { shape: { def: ${s.def}, mid: ${s.mid}, fwd: ${s.fwd} }, ` +
      `attackMult: ${num(m.attackMult, 3)}, midfieldMult: ${num(m.midfieldMult, 3)}, ` +
      `defenseMult: ${num(m.defenseMult, 3)} },`,
  )
}
console.log('}\n')
