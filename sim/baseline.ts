/**
 * Tactix FM — what a match looks like, per tier (chat 42)
 *
 *   npx --yes tsx sim/baseline.ts
 *   npx --yes tsx sim/baseline.ts --matches=3000 --seed=7
 *
 * Two evenly matched sides of the same tier, balanced tactics, 4-4-2, no
 * stadium edge. Prints goals, results, shots and commentary per match.
 *
 * The right-hand column is what chat 39 recorded after it tuned the engine.
 * It is here as a tripwire: if this run disagrees with those numbers, either
 * the engine has drifted since or this harness is not measuring what the old
 * scripts measured, and the difference has to be explained before any new
 * tuning is trusted. A fresh clone should print OK down the line.
 */

import { TIERS, arg, num, pct, play, profileOf, seedRandom } from './harness'
import type { Tier } from '../lib/playerGenerator'

/** What chat 39 recorded, 3,000 matches per tier. Blank where it said nothing. */
const RECORDED: Partial<Record<Tier, { goals?: number; nilNil?: number; draws?: number; homeWins?: number; shots?: number; corners?: number; moments?: number }>> = {
  Bronze: { goals: 2.6, nilNil: 6, draws: 25, homeWins: 43, shots: 26, corners: 10, moments: 66 },
  Gold: { goals: 2.85 },
  Elite: { goals: 3.05 },
}

const MATCHES = arg('matches', 3000)
const SEED = arg('seed', 1)
/** --plain fields both sides without attributes: the engine as chat 39 played it */
const PLAIN = process.argv.includes('--plain')

function check(label: string, got: number, want: number | undefined, tolerance: number): string {
  if (want === undefined) return ''
  const off = got - want
  const ok = Math.abs(off) <= tolerance
  return `   ${label} recorded ${want}, got ${num(got, 2)} ${ok ? 'OK' : `*** off by ${num(off, 2)} ***`}`
}

const restore = seedRandom(SEED)
try {
  console.log(`\n${MATCHES} matches per tier, seed ${SEED}, 4-4-2 and balanced on both sides${PLAIN ? ", NO attributes (chat 39 engine)" : ""}.\n`)
  console.log('tier      goals  home   draw   away   0-0   shots  corners  cards  moments')
  console.log('-'.repeat(78))

  const notes: string[] = []
  for (const tier of TIERS) {
    const p = profileOf(play(MATCHES, { tier, plain: PLAIN }, { tier, plain: PLAIN }))
    console.log(
      [
        tier.padEnd(9),
        num(p.goalsPerMatch).padStart(5),
        pct(p.homeWinPct).padStart(6),
        pct(p.drawPct).padStart(6),
        pct(p.awayWinPct).padStart(6),
        pct(p.nilNilPct).padStart(6),
        num(p.shotsPerMatch, 1).padStart(6),
        num(p.cornersPerMatch, 1).padStart(8),
        num(p.cardsPerMatch, 1).padStart(6),
        num(p.momentsPerMatch, 1).padStart(8),
      ].join(' '),
    )

    const r = RECORDED[tier]
    if (!r) continue
    const lines = [
      check('goals     ', p.goalsPerMatch, r.goals, 0.15),
      check('nil-nil % ', p.nilNilPct, r.nilNil, 2),
      check('draws %   ', p.drawPct, r.draws, 3),
      check('home win %', p.homeWinPct, r.homeWins, 3),
      check('shots     ', p.shotsPerMatch, r.shots, 2),
      check('corners   ', p.cornersPerMatch, r.corners, 1.5),
      check('moments   ', p.momentsPerMatch, r.moments, 6),
    ].filter(Boolean)
    if (lines.length) notes.push(`\n ${tier} against what chat 39 recorded:\n${lines.join('\n')}`)
  }

  for (const n of notes) console.log(n)
  console.log('\nSame seed, same answer. Change the seed to see how much is the dice.\n')
} finally {
  restore()
}
