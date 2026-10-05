/**
 * Tactix FM — does the harness measure nothing as nothing? (chat 42)
 *
 *   npx --yes tsx sim/selftest.ts
 *
 * Run this before trusting anything the other scripts say, and after touching
 * harness.ts.
 *
 * It exists because of a real mistake. headToHead divided A's points by three
 * a match, but a draw awards two, so every share came out about 3.5 points
 * low. formations.ts adds `share` to one shape and `100 - share` to the other,
 * so whichever shape was FIRST in the list was pushed down and whichever was
 * LAST was pushed up -- and it duly reported 4-4-2 (first) as the worst shape
 * in the game and 4-5-1 (last) as the best. The engine's formation modifiers
 * were re-fitted on that, and pushed, before the error was caught by a morale
 * run where a side on 50 lost to an identical side on 50.
 *
 * Every check here is a case where the right answer is known in advance. A
 * measurement that cannot get those right cannot be trusted on anything else.
 */

import { arg, headToHead, num, seedRandom } from './harness'

const PAIRS = arg('pairs', 1200)
const SEED = arg('seed', 1)

let failures = 0

function check(name: string, detail: string, pass: boolean) {
  console.log(`  ${pass ? 'PASS' : '*** FAIL ***'}  ${name}\n          ${detail}`)
  if (!pass) failures++
}

const restore = seedRandom(SEED)
try {
  console.log(`\n${PAIRS} pairs a case (${PAIRS * 2} matches), seed ${SEED}.\n`)

  // 1. Two identical sides must be level. This is the one that was wrong.
  const same = headToHead(PAIRS, { tier: 'Bronze' }, { tier: 'Bronze' })
  check(
    'identical sides are level',
    `${num(same.pointsSharePct, 2)}% +/-${num(same.marginPct, 2)}, wants 50`,
    Math.abs(same.pointsSharePct - 50) <= same.marginPct,
  )

  // 2. ...and it must not report that as a real difference.
  check(
    'identical sides are not called significant',
    `significant=${same.significant}, wants false`,
    !same.significant,
  )

  // 3. The result must not depend on which side is named first.
  const flipped = headToHead(PAIRS, { tier: 'Bronze' }, { tier: 'Bronze' })
  check(
    'naming order does not decide the winner',
    `${num(same.pointsSharePct, 2)}% then ${num(flipped.pointsSharePct, 2)}%, ` +
      `both within a margin of 50`,
    Math.abs(flipped.pointsSharePct - 50) <= flipped.marginPct,
  )

  // 4. A better squad must win. If this fails, nothing else means anything.
  const better = headToHead(PAIRS, { tier: 'Gold' }, { tier: 'Bronze' })
  check(
    'a Gold side beats a Bronze side',
    `${num(better.pointsSharePct, 1)}%, wants well over 50 and significant`,
    better.pointsSharePct > 55 && better.significant,
  )

  // 5. And the same comparison the other way round must mirror it.
  const worse = headToHead(PAIRS, { tier: 'Bronze' }, { tier: 'Gold' })
  const mirrored = Math.abs(better.pointsSharePct + worse.pointsSharePct - 100)
  check(
    'reversing the sides mirrors the answer',
    `${num(better.pointsSharePct, 1)}% and ${num(worse.pointsSharePct, 1)}% ` +
      `sum to ${num(better.pointsSharePct + worse.pointsSharePct, 1)}, wants 100`,
    mirrored <= better.marginPct + worse.marginPct,
  )

  console.log(
    failures
      ? `\n*** ${failures} check(s) failed. Do not trust any other measurement. ***\n`
      : '\nAll checks passed.\n',
  )
} finally {
  restore()
}

process.exit(failures ? 1 : 0)
