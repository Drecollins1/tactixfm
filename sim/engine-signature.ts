/**
 * Tactix FM — a fingerprint of the football, for comparing two engines
 *
 *   npx --yes tsx sim/engine-signature.ts --matches=400 > before.txt
 *
 * No database of any kind. Squads are generated in memory and
 * `Math.random` is replaced by a seeded stream, so the same command on two
 * checkouts must print the same thing character for character if the
 * football has not changed.
 *
 * WHAT IT PRINTS, per match: every event in order -- minute, type, side,
 * player -- then the score and the shot counts; and, at the end, THE NUMBER
 * OF TIMES `Math.random` WAS CALLED. The count is the stricter half: the
 * engine draws from one stream in sequence, so a single extra draw anywhere
 * shifts every later event in every match. If the count matches and the
 * events match, the new code did not touch the old path.
 *
 * Every side here is UNINSTRUCTED. This is the baseline check, and it is
 * deliberately separate from anything that measures an instruction.
 */
import { simulateMatch } from '../lib/engine/match-engine'
import { arg, buildTeam, seedRandom, FORMATION_NAMES, TIERS } from './harness'
import type { Tactic } from '../lib/engine/types'

const MATCHES = arg('matches', 400)
const SEED = arg('seed', 4242)

const TACTICS: Tactic[] = ['balanced', 'attacking', 'defensive', 'counter']

/** counts the draws as well as making them deterministic */
function countedSeed(seed: number): { restore: () => void; count: () => number } {
  const original = Math.random
  let s = seed >>> 0
  let n = 0
  Math.random = () => {
    n++
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return { restore: () => { Math.random = original }, count: () => n }
}

const lines: string[] = []
const run = countedSeed(SEED)

for (let i = 0; i < MATCHES; i++) {
  // the spread is part of the fingerprint: every shape, every tactic, every tier
  const home = buildTeam('H', {
    tier: TIERS[i % TIERS.length],
    formation: FORMATION_NAMES[i % FORMATION_NAMES.length],
    tactic: TACTICS[i % TACTICS.length],
    stadium: 1 + (i % 5),
    morale: 40 + (i % 40),
  })
  const away = buildTeam('A', {
    tier: TIERS[(i + 2) % TIERS.length],
    formation: FORMATION_NAMES[(i + 3) % FORMATION_NAMES.length],
    tactic: TACTICS[(i + 1) % TACTICS.length],
    morale: 40 + ((i * 7) % 40),
  })
  const r = simulateMatch(home, away)
  lines.push(
    `#${i} ${r.homeScore}-${r.awayScore} ` +
    `shots ${r.stats.home.shots}/${r.stats.away.shots} ` +
    `corners ${r.stats.home.corners}/${r.stats.away.corners} ` +
    `cards ${r.stats.home.yellowCards}/${r.stats.away.yellowCards}` +
    `+${r.stats.home.redCards}/${r.stats.away.redCards}`,
  )
  for (const e of r.events) {
    lines.push(`   ${e.minute}' ${e.type} ${e.team ?? '-'} ${e.player ?? '-'}`)
  }
}

const draws = run.count()
run.restore()

console.log(lines.join('\n'))
console.log(`--- ${MATCHES} matches, Math.random called ${draws} times ---`)
