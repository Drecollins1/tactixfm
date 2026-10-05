/**
 * Tactix FM — what is turning up worth? (chat 42)
 *
 *   npx --yes tsx sim/morale.ts
 *   npx --yes tsx sim/morale.ts --pairs=1500 --target=52.5
 *
 * Morale is the first thing in the game a manager has to earn again every
 * match. Everything else -- shape, tactic, instructions, training focus -- is
 * set once and keeps working, which is why a manager who never logs in has
 * been finishing above one who turns up daily.
 *
 * So the number that matters is not "is morale balanced?" but:
 *
 *     HOW OFTEN DOES AN ATTENTIVE MANAGER BEAT A DORMANT ONE
 *     WITH EXACTLY THE SAME SQUAD?
 *
 * Before morale existed that was 50% by construction: nothing in the engine
 * could tell the two apart. This measures what it is now, and sweeps
 * TUNE.moraleSwing so the dial can be set to a decided figure rather than a
 * guessed one.
 *
 * Both sides are the same tier, same shape, same tactic, and the pairings are
 * played home and away, so the only difference left is morale.
 */

import { TUNE } from '../lib/engine/match-engine'
import { arg, headToHead, num, seedRandom } from './harness'
import type { Tier } from '../lib/playerGenerator'

const PAIRS = arg('pairs', 1200)
const SEED = arg('seed', 1)
const TARGET = arg('target', 52.5)
const TIER = (process.argv.find((a) => a.startsWith('--tier='))?.split('=')[1] ?? 'Bronze') as Tier

const DORMANT = 50
const SETTLED = 65

function worth(a: number, b: number, pairs: number): { share: number; margin: number; sig: boolean } {
  const h = headToHead(pairs, { tier: TIER, morale: a }, { tier: TIER, morale: b })
  return { share: h.pointsSharePct, margin: h.marginPct, sig: h.significant }
}

const restore = seedRandom(SEED)
try {
  console.log(
    `\n${TIER}, ${PAIRS} pairs a matchup (${PAIRS * 2} matches), seed ${SEED}.\n` +
      `TUNE.moraleSwing is ${TUNE.moraleSwing}.\n`,
  )

  console.log('A side on this morale, against an identical side on 50:')
  console.log('morale   points share   margin')
  for (const m of [0, 25, 40, 50, 60, 65, 75, 100]) {
    const w = worth(m, DORMANT, PAIRS)
    const flag = w.sig ? '' : '  (level)'
    console.log(
      `${String(m).padStart(6)}   ${num(w.share, 1).padStart(12)}%   +/-${num(w.margin, 1)}${flag}`,
    )
  }

  // ----------------------------------------------------------------- the dial

  console.log(
    `\nSweeping moraleSwing for what a talked-to side (${SETTLED}) is worth ` +
      `against a dormant one (${DORMANT}):\n`,
  )
  console.log('swing   points share   margin')

  const original = TUNE.moraleSwing
  const results: { swing: number; share: number }[] = []
  try {
    for (const swing of [0.02, 0.03, 0.045, 0.06, 0.08, 0.1]) {
      TUNE.moraleSwing = swing
      const w = worth(SETTLED, DORMANT, PAIRS)
      results.push({ swing, share: w.share })
      console.log(
        `${num(swing, 3).padStart(5)}   ${num(w.share, 1).padStart(12)}%   +/-${num(w.margin, 1)}` +
          `${w.sig ? '' : '  (level)'}`,
      )
    }
  } finally {
    TUNE.moraleSwing = original
  }

  const closest = results.reduce((best, r) =>
    Math.abs(r.share - TARGET) < Math.abs(best.share - TARGET) ? r : best,
  )
  console.log(
    `\nClosest to the ${TARGET}% target: moraleSwing ${num(closest.swing, 3)} ` +
      `(${num(closest.share, 1)}%).`,
  )
  console.log(
    'Read it as a season: a 52.5% share over 38 matches is about two extra\n' +
      'wins on a dormant rival, which decides a promotion place without\n' +
      'deciding a match on its own.\n',
  )
} finally {
  restore()
}
