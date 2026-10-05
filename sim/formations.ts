/**
 * Tactix FM — is any shape simply best? (chat 42)
 *
 *   npx --yes tsx sim/formations.ts
 *   npx --yes tsx sim/formations.ts --pairs=1000 --seed=5
 *
 * Every formation against every other, home and away, same tier and the same
 * balanced tactic on both sides. `pairs` is per ordering, so 400 means 800
 * matches a pairing and 12,000 in all.
 *
 * Chat 39 recorded that every formation takes between 48.9% and 51.1% of the
 * points available, and that each has shapes it beats and shapes that beat it
 * (3-5-2 over 4-4-2 at 52.9, 5-3-2 over 4-4-2 at 52.3 but losing to 3-5-2,
 * 4-3-3 over 4-2-3-1 at 52.1 but losing to 3-5-2). This is the script that
 * checks that is still true -- and it is the same comparison morale will need,
 * which is the point of writing it now: a feature that is supposed to be worth
 * something has to be measured against a side that does not have it.
 *
 * `significant` is the column that matters. A shape 1% ahead with a 1.4%
 * margin of error is level, not ahead.
 */

import { FORMATION_NAMES, arg, headToHead, num, seedRandom } from './harness'
import type { Tier } from '../lib/playerGenerator'

const PAIRS = arg('pairs', 400)
const SEED = arg('seed', 1)
const TIER = (process.argv.find((a) => a.startsWith('--tier='))?.split('=')[1] ?? 'Bronze') as Tier
/** --plain drops attributes, i.e. the engine as it was when chat 39 balanced the shapes */
const PLAIN = process.argv.includes("--plain")
const TAILORED = process.argv.includes("--tailored")

const restore = seedRandom(SEED)
try {
  console.log(
    `\n${TIER}, ${PAIRS} pairs per ordering (${PAIRS * 2} matches a pairing), seed ${SEED}${PLAIN ? ", NO attributes" : ""}.\n`,
  )

  const points: Record<string, { got: number; of: number }> = {}
  for (const f of FORMATION_NAMES) points[f] = { got: 0, of: 0 }

  const upsets: string[] = []

  for (let i = 0; i < FORMATION_NAMES.length; i++) {
    for (let j = i + 1; j < FORMATION_NAMES.length; j++) {
      const a = FORMATION_NAMES[i]
      const b = FORMATION_NAMES[j]
      const h = headToHead(PAIRS, { tier: TIER, formation: a, plain: PLAIN, tailored: TAILORED }, { tier: TIER, formation: b, plain: PLAIN, tailored: TAILORED })

      // A's share of the points in this pairing, and B's is the rest
      points[a].got += h.pointsSharePct
      points[a].of += 100
      points[b].got += 100 - h.pointsSharePct
      points[b].of += 100

      const flag = h.significant ? '' : ' (level)'
      console.log(
        `${a.padEnd(8)} vs ${b.padEnd(8)} ${num(h.pointsSharePct, 1).padStart(5)}% ` +
          `+/-${num(h.marginPct, 1)}${flag}`,
      )
      if (h.significant) {
        const winner = h.pointsSharePct > 50 ? a : b
        const loser = h.pointsSharePct > 50 ? b : a
        upsets.push(`${winner} beats ${loser} (${num(Math.max(h.pointsSharePct, 100 - h.pointsSharePct), 1)}%)`)
      }
    }
  }

  console.log('\nOverall share of the points available:')
  const table = FORMATION_NAMES.map((f) => ({
    formation: f,
    share: (100 * points[f].got) / points[f].of,
  })).sort((x, y) => y.share - x.share)

  let worst = 0
  for (const row of table) {
    const off = Math.abs(row.share - 50)
    worst = Math.max(worst, off)
    console.log(`  ${row.formation.padEnd(8)} ${num(row.share, 1).padStart(5)}%`)
  }

  console.log(
    `\nWidest gap from level: ${num(worst, 1)} points. ` +
      `Chat 39 recorded every shape inside 1.1.`,
  )
  console.log(worst <= 1.1 ? 'Still balanced.' : '*** A shape is drifting ahead of the others. ***')

  if (upsets.length) {
    console.log('\nPairings that are genuinely one-sided:')
    for (const u of upsets) console.log(`  ${u}`)
  } else {
    console.log('\nNo pairing is one-sided beyond its margin of error.')
  }
  console.log()
} finally {
  restore()
}
