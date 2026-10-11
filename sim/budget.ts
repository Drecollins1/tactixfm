/**
 * Tactix FM — does the football fit in six minutes, and what happens when
 * it does not?
 *
 * Ola's condition 2: "Calculate the playback time budget using the actual
 * events and their required durations. Do not simply assume the accounts
 * will fit. Test matches with unusually high numbers of shots, goals,
 * fouls and stoppages."
 *
 * So this plays hundreds of real matches, measures every account, and
 * reports the spread -- not an average, which would hide exactly the
 * matches that break it. The busiest match in the sample is the one that
 * matters.
 *
 *   npx tsx sim/budget.ts [matches]
 */

import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import type { Player, Position, Tactic, Team } from '../lib/engine/types'

/** the live clock: four real seconds a match minute */
const SECONDS_PER_MINUTE = 4
const MATCH_MINUTES = 90
const BUDGET = MATCH_MINUTES * SECONDS_PER_MINUTE

const BIG = new Set(['goal', 'penalty_goal', 'own_goal', 'shot_saved',
  'shot_blocked', 'shot_missed', 'penalty_missed'])

function side(name: string, rating: number, formation: string, tactic: Tactic, stadium = 1): Team {
  const slots = FORMATION_XI[formation] as Position[]
  const players: Player[] = slots.map((pos, i) => ({
    name: `${name.slice(0, 3)}-${pos}${i}`, position: pos, rating, freshness: 100,
  }))
  return { name, formation, tactic, stadium, players }
}

interface Match {
  seconds: number
  bigSeconds: number
  quietSeconds: number
  big: number
  quiet: number
  goals: number
  shots: number
}

function play(seed: number, a: Team, b: Team): Match {
  const restore = seedRandom(seed)
  let r
  try { r = simulateMatch(a, b) } finally { restore() }
  const m: Match = { seconds: 0, bigSeconds: 0, quietSeconds: 0, big: 0, quiet: 0,
    goals: r.homeScore + r.awayScore, shots: r.stats.home.shots + r.stats.away.shots }
  for (const ev of r.events) {
    if (!ev.sequence) continue
    const t = ev.sequence.actions.reduce((s, x) => s + x.seconds, 0)
    m.seconds += t
    if (BIG.has(ev.type)) { m.big++; m.bigSeconds += t } else { m.quiet++; m.quietSeconds += t }
  }
  return m
}

function main() {
  const n = Number(process.argv[2] ?? 300)
  const out: Match[] = []

  // a spread of matches: level, mismatched, and two attacking sides at a big
  // ground, which is where the shot counts get silly
  for (let i = 0; i < n; i++) {
    const kind = i % 3
    const home = kind === 2
      ? side('H', 78, '4-4-2', 'attacking', 5)
      : side('H', 73, kind === 0 ? '4-4-2' : '3-5-2', kind === 0 ? 'balanced' : 'attacking', 3)
    const away = kind === 2
      ? side('A', 78, '4-4-2', 'attacking', 1)
      : side('A', kind === 0 ? 73 : 64, '4-4-2', 'balanced', 1)
    out.push(play(5000 + i, home, away))
  }

  out.sort((x, y) => x.seconds - y.seconds)
  const at = (p: number) => out[Math.min(out.length - 1, Math.floor(out.length * p))]
  const mean = (f: (m: Match) => number) => out.reduce((s, m) => s + f(m), 0) / out.length

  console.log(`=== ${n} MATCHES, EVERY ACCOUNT MEASURED ===`)
  console.log(`  budget: ${MATCH_MINUTES} minutes x ${SECONDS_PER_MINUTE}s = ${BUDGET}s of viewing\n`)
  console.log(`  accounts per match   big ${mean((m) => m.big).toFixed(1)}   quiet ${mean((m) => m.quiet).toFixed(1)}`)
  console.log(`  seconds per account  big ${(mean((m) => m.bigSeconds) / mean((m) => m.big)).toFixed(1)}s` +
    `   quiet ${(mean((m) => m.quietSeconds) / mean((m) => m.quiet)).toFixed(1)}s`)
  console.log(`\n  total playback needed`)
  for (const [label, p] of [['shortest', 0], ['median', 0.5], ['p75', 0.75],
    ['p90', 0.9], ['p99', 0.99], ['longest', 1]] as [string, number][]) {
    const m = at(p)
    const over = m.seconds - BUDGET
    console.log(`    ${label.padEnd(9)} ${m.seconds.toFixed(0).padStart(4)}s` +
      `   ${over > 0 ? `${over.toFixed(0)}s OVER` : `${(-over).toFixed(0)}s spare`}` +
      `   (${m.goals} goals, ${m.shots} shots, ${m.big} big + ${m.quiet} quiet)`)
  }

  const over = out.filter((m) => m.seconds > BUDGET)
  console.log(`\n  matches over budget: ${over.length} of ${n} (${((100 * over.length) / n).toFixed(0)}%)`)

  /**
   * WHAT HAPPENS WHEN IT DOES NOT FIT: quiet passages are dropped, never
   * compressed. This is how many a match would have to lose.
   */
  console.log('\n=== IF IT DOES NOT FIT, HOW MUCH QUIET PLAY GETS DROPPED? ===')
  let worstDrop = 0, needBig = 0
  for (const m of out) {
    if (m.seconds <= BUDGET) continue
    const excess = m.seconds - BUDGET
    const perQuiet = m.quietSeconds / Math.max(1, m.quiet)
    const drop = Math.ceil(excess / perQuiet)
    worstDrop = Math.max(worstDrop, drop / Math.max(1, m.quiet))
    if (drop > m.quiet) needBig++
  }
  console.log(`  worst case: ${(100 * worstDrop).toFixed(0)}% of the quiet passages`)
  console.log(`  matches where dropping EVERY quiet passage still would not fit: ${needBig}`)
  console.log('  (those run long rather than hurrying the football, which is the rule)')
}
main()
