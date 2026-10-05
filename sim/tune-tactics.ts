/**
 * Tactix FM — bring the tactics level (chat 42)
 *
 *   npx --yes tsx sim/tune-tactics.ts
 *   npx --yes tsx sim/tune-tactics.ts --pairs=900 --rounds=10
 *
 * sim/skill.ts found attacking taking 53.3 points a season against balanced's
 * 51.0 -- a 2.3-point edge, free to any manager who happened to know, and
 * invisible to one who did not. That is the same fault the formations had
 * before they were re-fitted earlier in chat 42: a choice that is supposed to
 * be a trade-off quietly being a win.
 *
 * HOW IT ADJUSTS
 *
 * One dial per tactic, multiplying its attack and defence together. As with
 * the shapes, that moves how STRONG a tactic is without touching what it is
 * FOR: attacking keeps attacking far harder than it defends, it just stops
 * being worth more overall.
 *
 * possessionBonus is left alone. It is a different axis -- how much of the
 * ball a side sees -- and scaling it would change what the tactic means
 * rather than how much it is worth.
 *
 * The dials are renormalised to an average of 1 each round, so the league as a
 * whole is no stronger and goals per match stay where chat 39 put them. That
 * means `balanced` may not land exactly on 1.000 any more; it is a tactic like
 * the others, not an anchor.
 *
 * A fresh seed each round, so the dials chase the tactics and not one lucky
 * set of matches. Run sim/selftest.ts first.
 */

import { TACTIC_MODIFIERS } from '../lib/engine/match-engine'
import { arg, headToHead, num, seedRandom } from './harness'
import type { Tier } from '../lib/playerGenerator'
import type { Tactic } from '../lib/engine/types'

const PAIRS = arg('pairs', 700)
const ROUNDS = arg('rounds', 9)
const GAIN = arg('gain', 0.4)
const TOLERANCE = arg('tolerance', 0.6)
const SEED = arg('seed', 1)
const TIER = (process.argv.find((a) => a.startsWith('--tier='))?.split('=')[1] ?? 'Bronze') as Tier

const TACTICS = Object.keys(TACTIC_MODIFIERS) as Tactic[]

/** the modifiers as they are in the engine today, to scale from */
const BASE = Object.fromEntries(
  TACTICS.map((t) => [t, { ...TACTIC_MODIFIERS[t] }]),
) as typeof TACTIC_MODIFIERS

const dial: Record<string, number> = Object.fromEntries(TACTICS.map((t) => [t, 1]))

function applyDials() {
  for (const t of TACTICS) {
    TACTIC_MODIFIERS[t].attackMult = BASE[t].attackMult * dial[t]
    TACTIC_MODIFIERS[t].defenseMult = BASE[t].defenseMult * dial[t]
  }
}

/** every tactic against every other, home and away; each one's share of the points */
function measure(pairs: number): Record<string, number> {
  const got: Record<string, number> = Object.fromEntries(TACTICS.map((t) => [t, 0]))
  const of: Record<string, number> = Object.fromEntries(TACTICS.map((t) => [t, 0]))
  for (let i = 0; i < TACTICS.length; i++) {
    for (let j = i + 1; j < TACTICS.length; j++) {
      const a = TACTICS[i]
      const b = TACTICS[j]
      const h = headToHead(pairs, { tier: TIER, tactic: a }, { tier: TIER, tactic: b })
      got[a] += h.pointsSharePct
      of[a] += 100
      got[b] += 100 - h.pointsSharePct
      of[b] += 100
    }
  }
  return Object.fromEntries(TACTICS.map((t) => [t, (100 * got[t]) / of[t]]))
}

const worstOff = (shares: Record<string, number>) =>
  Math.max(...TACTICS.map((t) => Math.abs(shares[t] - 50)))

console.log(
  `\nTuning ${TACTICS.length} tactics at ${TIER}, ${PAIRS} pairs a matchup, ` +
    `gain ${GAIN}, target within ${TOLERANCE} of level.\n`,
)
console.log('round  worst   ' + TACTICS.map((t) => t.padStart(11)).join(''))

let best = { off: Infinity, dial: { ...dial } }

for (let round = 1; round <= ROUNDS; round++) {
  const restore = seedRandom(SEED + round * 1000)
  let shares: Record<string, number>
  try {
    applyDials()
    shares = measure(PAIRS)
  } finally {
    restore()
  }

  const off = worstOff(shares)
  console.log(
    `${String(round).padStart(5)}  ${num(off, 2).padStart(5)}   ` +
      TACTICS.map((t) => num(shares[t], 1).padStart(11)).join(''),
  )

  if (off < best.off) best = { off, dial: { ...dial } }
  if (off <= TOLERANCE) break

  for (const t of TACTICS) dial[t] *= 1 + (GAIN * (50 - shares[t])) / 100
  const mean = TACTICS.reduce((s, t) => s + dial[t], 0) / TACTICS.length
  for (const t of TACTICS) dial[t] /= mean
}

Object.assign(dial, best.dial)
applyDials()

console.log(`\nBest round was ${num(best.off, 2)} off level. Checking it properly...\n`)

const verifyRestore = seedRandom(SEED + 777000)
let shares: Record<string, number>
try {
  shares = measure(PAIRS * 3)
} finally {
  verifyRestore()
}

console.log(`${PAIRS * 3} pairs a matchup, on a seed never used while tuning:\n`)
for (const t of TACTICS) console.log(`  ${t.padEnd(11)} ${num(shares[t], 1).padStart(5)}%`)
console.log(`\nworst off level: ${num(worstOff(shares), 2)}`)

console.log('\n--- paste into lib/engine/match-engine.ts ---\n')
console.log('const TACTIC_MODIFIERS: Record<Tactic, TacticModifier> = {')
for (const t of TACTICS) {
  const m = TACTIC_MODIFIERS[t]
  console.log(
    `  ${(t + ':').padEnd(11)}{ attackMult: ${num(m.attackMult, 3)}, ` +
      `defenseMult: ${num(m.defenseMult, 3)}, ` +
      `possessionBonus: ${m.possessionBonus > 0 ? ' ' : ''}${m.possessionBonus} },`,
  )
}
console.log('};\n')
