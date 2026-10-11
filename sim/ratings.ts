/**
 * Tactix FM — do better players actually win more matches?
 *
 * Ola's question behind the 0-1: "verify that stronger players and better-
 * organised teams have meaningful statistical advantages over many matches".
 *
 * Two sides identical in every way the engine can see -- same shape, same
 * tactic, same ground, same morale, same full freshness, every man in his
 * own position, nobody with attributes -- except that one side's men are
 * rated A and the other's B. Every pairing is played twice, home and away,
 * so the home advantage cancels and what is left is the ratings.
 *
 * The control is A = B. A fair engine must answer 50% there, and anything
 * else is a bias in the measuring rather than a fact about football.
 *
 *   npx tsx sim/ratings.ts [matchesPerPairing]
 */

import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import type { Player, Position, Tactic, Team } from '../lib/engine/types'

const PAIRS = Number(process.argv[2] ?? 10000)

/**
 * Eleven men of exactly one rating, in the shape's own slots. No attributes:
 * the engine then reads every man as a perfectly ordinary player of his
 * rating, which is what makes this a measurement of RATING and nothing else.
 */
function side(name: string, rating: number, formation: string, tactic: Tactic, stadium = 1): Team {
  const slots = FORMATION_XI[formation] as Position[]
  const players: Player[] = slots.map((pos, i) => ({
    name: `${name} ${i + 1}`,
    position: pos,
    rating,
    freshness: 100,
  }))
  return { name, formation, tactic, stadium, players }
}

interface Row {
  matches: number
  aWins: number; draws: number; bWins: number
  aGoals: number; bGoals: number
  aShots: number; bShots: number
  aOnTarget: number; bOnTarget: number
  aPossession: number
}

function blank(): Row {
  return { matches: 0, aWins: 0, draws: 0, bWins: 0, aGoals: 0, bGoals: 0,
           aShots: 0, bShots: 0, aOnTarget: 0, bOnTarget: 0, aPossession: 0 }
}

/** A at home for `n`, then B at home for `n`, always counted from A's side. */
function meet(n: number, A: Team, B: Team): Row {
  const r = blank()
  const add = (home: Team, away: Team, aIsHome: boolean) => {
    for (let i = 0; i < n; i++) {
      const m = simulateMatch(home, away)
      const aG = aIsHome ? m.homeScore : m.awayScore
      const bG = aIsHome ? m.awayScore : m.homeScore
      const aS = aIsHome ? m.stats.home : m.stats.away
      const bS = aIsHome ? m.stats.away : m.stats.home
      r.matches++
      if (aG > bG) r.aWins++; else if (aG === bG) r.draws++; else r.bWins++
      r.aGoals += aG; r.bGoals += bG
      r.aShots += aS.shots; r.bShots += bS.shots
      r.aOnTarget += aS.shotsOnTarget; r.bOnTarget += bS.shotsOnTarget
      r.aPossession += aS.possession
    }
  }
  add(A, B, true)
  add(B, A, false)
  return r
}

function report(label: string, r: Row) {
  const aPts = 3 * r.aWins + r.draws
  const bPts = 3 * r.bWins + r.draws
  const share = (100 * aPts) / (aPts + bPts)
  // 95% margin on A's points per match, expressed as a share, exactly as
  // headToHead does it -- a share without one is not a finding
  const mean = aPts / r.matches
  const v =
    (r.aWins * (3 - mean) ** 2 + r.draws * (1 - mean) ** 2 + r.bWins * (0 - mean) ** 2) / r.matches
  const pool = (aPts + bPts) / r.matches
  const margin = (100 * (1.96 * Math.sqrt(v / r.matches))) / pool
  const n = r.matches
  console.log(`\n ${label}   (${n.toLocaleString()} matches, home and away)`)
  console.log(
    `   A takes ${share.toFixed(1)}% of the points  +/- ${margin.toFixed(1)}   ` +
      `${Math.abs(share - 50) > margin ? 'SIGNIFICANT' : 'level, within the error'}`,
  )
  console.log(
    `   W ${((100 * r.aWins) / n).toFixed(1)}%  D ${((100 * r.draws) / n).toFixed(1)}%  ` +
      `L ${((100 * r.bWins) / n).toFixed(1)}%`,
  )
  console.log(
    `   goals      A ${(r.aGoals / n).toFixed(2)}  B ${(r.bGoals / n).toFixed(2)}   ` +
      `shots  A ${(r.aShots / n).toFixed(1)}  B ${(r.bShots / n).toFixed(1)}`,
  )
  console.log(
    `   on target  A ${(r.aOnTarget / n).toFixed(1)}  B ${(r.bOnTarget / n).toFixed(1)}   ` +
      `conversion A ${((100 * r.aGoals) / Math.max(1, r.aOnTarget)).toFixed(1)}%  ` +
      `B ${((100 * r.bGoals) / Math.max(1, r.bOnTarget)).toFixed(1)}%`,
  )
  console.log(`   A possession ${(r.aPossession / n).toFixed(1)}%`)
}

function main() {
  const restore = seedRandom(44110111)
  try {
    console.log('=== DOES RATING DECIDE MATCHES? ===')
    console.log('Identical in every other way: 4-4-2, balanced, level 1 ground,')
    console.log('full freshness, every man in his own position, no attributes.')

    report('CONTROL  73 v 73', meet(PAIRS, side('A', 73, '4-4-2', 'balanced'), side('B', 73, '4-4-2', 'balanced')))
    report('73 v 68', meet(PAIRS, side('A', 73, '4-4-2', 'balanced'), side('B', 68, '4-4-2', 'balanced')))
    report('73 v 64  (the real gap in the friendly)',
      meet(PAIRS, side('A', 73, '4-4-2', 'balanced'), side('B', 64, '4-4-2', 'balanced')))
    report('73 v 78  (the weaker side, for symmetry)',
      meet(PAIRS, side('A', 73, '4-4-2', 'balanced'), side('B', 78, '4-4-2', 'balanced')))

    console.log('\n\n=== DO TACTICS CHANGE ANYTHING? (both sides rated 73) ===')
    const pairings: [Tactic, Tactic][] = [
      ['attacking', 'defensive'],
      ['attacking', 'counter'],
      ['counter', 'defensive'],
      ['balanced', 'attacking'],
      ['balanced', 'defensive'],
      ['balanced', 'counter'],
    ]
    for (const [x, y] of pairings) {
      report(`${x} v ${y}`,
        meet(PAIRS, side('A', 73, '4-4-2', x), side('B', 73, '4-4-2', y)))
    }

    console.log('\n\n=== DOES SHAPE CHANGE ANYTHING? (both 73, balanced) ===')
    report('3-5-2 v 4-5-1',
      meet(PAIRS, side('A', 73, '3-5-2', 'balanced'), side('B', 73, '4-5-1', 'balanced')))
    report('3-5-2 v 4-4-2',
      meet(PAIRS, side('A', 73, '3-5-2', 'balanced'), side('B', 73, '4-4-2', 'balanced')))

    console.log('\n\n=== DOES FRESHNESS CHANGE ANYTHING? (both 73, 4-4-2, balanced) ===')
    const tired = side('B', 73, '4-4-2', 'balanced')
    for (const p of tired.players) p.freshness = 60
    report('fresh 100 v fresh 60', meet(PAIRS, side('A', 73, '4-4-2', 'balanced'), tired))
  } finally {
    restore()
  }
}
main()
