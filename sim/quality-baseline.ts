/**
 * Tactix FM — what a normal side's edge actually is (chat 42)
 *
 *   npx --yes tsx sim/quality-baseline.ts
 *   npx --yes tsx sim/quality-baseline.ts --xis=4000
 *
 * Re-measures QUALITY_BASELINE in lib/engine/attributes.ts. Run it after
 * changing PROFILES, ARCHETYPES, QUALITIES or the generator, and paste the
 * block it prints.
 *
 * WHAT IT IS FOR
 *
 * Zero-sum is enforced against the quality SHARES: a player's share-weighted
 * qualities land on his rating, and a whole side's share-weighted edge
 * measures 0.00. The engine, though, weights edges by the TUNE knobs, which
 * are fitted to a different rule. Weighted that way an ordinary squad's edges
 * did not cancel at all -- about -2 in attack and +1.2 and +1.15 in defence
 * and goal -- because the profile set moves more strength into conversion,
 * bite and cover than into creation, control and duel. Each profile is still
 * zero-sum for the player holding it; the POPULATION is lopsided.
 *
 * That cost 0.25 goals a match against the same game with no attributes at
 * all. Taking these baselines off makes an ordinary mix of profiles worth
 * nothing either way, which is what zero-sum was always meant to deliver.
 *
 * The printed share-weighted column should stay at 0.00. If it does not, the
 * generator has stopped enforcing zero-sum and that is the bug to fix, not
 * these numbers.
 */

import { QUALITIES, teamQuality } from '../lib/engine/attributes'
import { TIERS, arg, buildTeam, num, seedRandom } from './harness'
import type { Group } from '../lib/engine/attributes'
import type { Player, Position } from '../lib/engine/types'

const XIS = arg('xis', 2500)
const SEED = arg('seed', 1)

const POSITIONS: Record<Group, Position[]> = {
  ATK: ['LW', 'RW', 'ST', 'CF'],
  MID: ['CDM', 'CM', 'CAM', 'LM', 'RM'],
  DEF: ['CB', 'LB', 'RB', 'LWB', 'RWB'],
  GK: ['GK'],
}
const GROUPS = Object.keys(POSITIONS) as Group[]

const at = (p: Player) => p.plays ?? p.position

/** exactly what calcStrength uses as the base: rating, less tired legs and a poor slot */
function base(players: Player[], positions: Position[]): number {
  const inGroup = players.filter((p) => positions.includes(at(p)))
  const pool = inGroup.length > 0 ? inGroup : players
  return pool.reduce((s, p) => s + p.rating, 0) / pool.length
}

const sums: Record<string, number> = {}
const counts: Record<string, number> = {}

const restore = seedRandom(SEED)
try {
  // measured across every tier, to show the baselines belong to the profile
  // set rather than to any one division
  for (const tier of TIERS) {
    for (let i = 0; i < XIS; i++) {
      const team = buildTeam('x', { tier })
      for (const group of GROUPS) {
        const b = base(team.players, POSITIONS[group])
        for (const quality of QUALITIES[group]) {
          const key = `${group}.${quality.name}`
          const edge =
            teamQuality(team.players, POSITIONS[group], group, quality.name) - b
          sums[key] = (sums[key] ?? 0) + edge
          counts[key] = (counts[key] ?? 0) + 1
        }
      }
    }
  }
} finally {
  restore()
}

const mean = (key: string) => sums[key] / counts[key]

console.log(`\n${XIS} XIs per tier, ${XIS * TIERS.length} in all, seed ${SEED}.\n`)
console.log('group  quality         mean edge')
for (const group of GROUPS) {
  for (const quality of QUALITIES[group]) {
    console.log(
      `  ${group.padEnd(5)} ${quality.name.padEnd(14)} ${num(mean(`${group}.${quality.name}`), 3).padStart(7)}`,
    )
  }
}

console.log('\nshare-weighted sum per group (must stay at 0.00):')
for (const group of GROUPS) {
  let total = 0
  for (const quality of QUALITIES[group]) total += quality.share * mean(`${group}.${quality.name}`)
  console.log(`  ${group.padEnd(5)} ${num(total, 3).padStart(7)}${Math.abs(total) > 0.05 ? '   *** zero-sum is broken in the generator ***' : ''}`)
}

console.log('\n--- paste into lib/engine/attributes.ts ---\n')
console.log('export const QUALITY_BASELINE: Record<Group, Record<string, number>> = {')
for (const group of GROUPS) {
  const entries = QUALITIES[group]
    .map((q) => `${q.name}: ${num(mean(`${group}.${q.name}`), 3)}`)
    .join(', ')
  console.log(`  ${group}: { ${entries} },`)
}
console.log('}\n')
