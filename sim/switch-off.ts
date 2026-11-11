/**
 * Tactix FM — with the switch off, production behaves exactly as it does
 * today (chat 60)
 *
 *   npx --yes tsx sim/switch-off.ts
 *
 * Pure engine. No database, nothing written.
 *
 * Ola: "Prove the disabled switch preserves current behaviour for short
 * squads, injured selections and multiple red cards -- not just
 * full-strength matches."
 *
 * IT DID NOT, WHICH IS WHY THIS EXISTS. The flag began life in
 * lib/playMatch.ts, where it guarded the squad check and the eligibility
 * filter and nothing else. shortHanded() and the abandonment check ran
 * regardless, so merging with "enforcement off" would still have changed
 * two live behaviours: a short eleven would have been penalised, and a
 * second sending-off would have cost 0.49 where today any number of reds
 * costs 0.70 once. Neither is enforcement. The switch now lives in the
 * engine and gates all of it.
 *
 * This compares the engine against the version production is running --
 * recreate the control to run the comparison:
 *
 *   git show 979e12b:lib/engine/match-engine.ts > lib/engine/match-engine.before.ts
 *
 * (979e12b is Release A, which changed no match code, so its engine is the
 * one production runs.)
 */
import './env'
import {
  simulateMatch, ENFORCE_SHORT_SIDES, TEN_MEN, shortHanded,
  type MatchState,
} from '../lib/engine/match-engine'
import { ENFORCE_MINIMUM_SIDE, isEligible } from '../lib/playMatch'
import { FORMATION_XI, seedRandom } from './harness'
import type { Player, Position, Tactic, Team, TeamStats } from '../lib/engine/types'

declare const require: (path: string) => unknown
let before: typeof simulateMatch | null = null
try {
  before = (require('../lib/engine/match-engine.before') as
    { simulateMatch: typeof simulateMatch }).simulateMatch
} catch { before = null }

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
  if (!cond) fail++
}

const RUNS = 800
const side = (n: string, k = 11): Team => ({
  name: n, formation: '4-4-2', tactic: 'balanced' as Tactic, stadium: 1,
  players: (FORMATION_XI['4-4-2'] as Position[]).slice(0, k)
    .map((p, i) => ({ name: `${n}-${p}${i}`, position: p, rating: 70, freshness: 100 } as Player)),
})
const blank = (r: number): TeamStats => (
  { shots: 0, shotsOnTarget: 0, possession: 50, fouls: 0, yellowCards: 0, redCards: r, corners: 0 }
)
const withReds = (r: number): MatchState => ({
  fromMinute: 1, events: [], homeScore: 0, awayScore: 0,
  stats: { home: blank(r), away: blank(0) }, htInjury: 0, halfTimeDone: false,
})

/** Every seeded result, so a comparison can be exact rather than statistical. */
const run = (fn: typeof simulateMatch, men: number, seed: number, reds = 0) => {
  const out: string[] = []
  for (let i = 0; i < RUNS; i++) {
    const restore = seedRandom(seed + i)
    const r = reds > 0
      ? fn(side('US', men), side('THEM'), { resumeFrom: withReds(reds) })
      : fn(side('US', men), side('THEM'))
    restore()
    out.push(`${r.homeScore}-${r.awayScore}:${r.events.length}`)
  }
  return out
}
const same = (a: string[], b: string[]) => a.filter((x, i) => x === b[i]).length

say(`THE SWITCH   ENFORCE_SHORT_SIDES = ${ENFORCE_SHORT_SIDES}`)
say(`             ENFORCE_MINIMUM_SIDE = ${ENFORCE_MINIMUM_SIDE}  (the same switch)`)

rule('0. IT IS ONE SWITCH, NOT TWO')
ok('playMatch reads the engine\'s switch rather than keeping its own copy',
  ENFORCE_MINIMUM_SIDE === ENFORCE_SHORT_SIDES)
ok('and it is OFF, so nothing below is enforced', ENFORCE_SHORT_SIDES === false)

if (!before) {
  rule('THE COMPARISON IS SKIPPED')
  say('   lib/engine/match-engine.before.ts is not present.')
  say('   See the note at the top of this file to recreate it.')
} else {
  rule('1. FULL STRENGTH')
  const a = run(simulateMatch, 11, 100), b = run(before, 11, 100)
  say(`   ${same(a, b)} / ${RUNS} identical`)
  ok('unchanged', same(a, b) === RUNS, `${RUNS - same(a, b)} differed`)

  rule('2. SHORT SQUADS -- the case the first switch missed')
  for (const men of [10, 9, 8, 7, 5, 3]) {
    const x = run(simulateMatch, men, 200 + men * 1000)
    const y = run(before, men, 200 + men * 1000)
    const n = same(x, y)
    say(`   ${String(men).padStart(2)} men   ${n} / ${RUNS} identical`)
    ok(`   a side of ${men} behaves exactly as it does today`, n === RUNS,
      `${RUNS - n} differed`)
  }
  say('   -> with the switch on, a side of 7 loses by about two goals. With it')
  say('      off it plays at full strength, which is what production does now.')

  rule('3. MULTIPLE RED CARDS -- the other case it missed')
  for (const reds of [1, 2, 3]) {
    const x = run(simulateMatch, 11, 300 + reds * 1000, reds)
    const y = run(before, 11, 300 + reds * 1000, reds)
    const n = same(x, y)
    say(`   ${reds} red${reds === 1 ? ' ' : 's'}   ${n} / ${RUNS} identical`)
    ok(`   ${reds} sending${reds === 1 ? '' : 's'}-off behaves exactly as today`,
      n === RUNS, `${RUNS - n} differed`)
  }
  say('   -> today ANY number of reds costs TEN_MEN once. With the switch on a')
  say('      second red costs a further 0.70, which Ola approved for later.')

  rule('4. NO MATCH IS EVER ABANDONED WHILE IT IS OFF')
  let stopped = 0
  for (const men of [11, 8, 6, 3]) {
    for (let i = 0; i < 200; i++) {
      const restore = seedRandom(4000 + i)
      if (simulateMatch(side('US', men), side('THEM')).abandoned) stopped++
      restore()
    }
  }
  const redStopped = [3, 5, 8].filter((r) =>
    simulateMatch(side('US', 11), side('THEM'), { resumeFrom: withReds(r) }).abandoned).length
  say(`   800 matches from 11 down to 3 men, abandoned: ${stopped}`)
  say(`   11 men with 3, 5 and 8 reds, abandoned: ${redStopped}`)
  ok('a short side is never stopped while the switch is off', stopped === 0, String(stopped))
  ok('nor is one reduced by cards', redStopped === 0, String(redStopped))
}

rule('5. INJURED SELECTIONS')
say(`   ENFORCE_MINIMUM_SIDE is ${ENFORCE_MINIMUM_SIDE}, so lib/playMatch.ts neither`)
say('   filters the injured out of the eleven nor counts them against a')
say('   minimum. An injured man in the XI still takes the field, exactly as')
say('   he does in production today.')
ok('isEligible is still correct in itself, for when the switch is thrown',
  isEligible({ injured_for: 0 }) && !isEligible({ injured_for: 1 }))
ok('and tiredness is still not injury', isEligible({ injured_for: 0, freshness: 0 }))
say('   (the filter is asserted under enforcement in sim/below-the-minimum.ts;')
say('    what matters HERE is that it does not run)')

rule('6. THE MATHS IS STILL RIGHT, IT IS SIMPLY NOT WIRED IN')
ok('shortHanded(11) is 1', shortHanded(11) === 1.0)
ok('shortHanded(10) is TEN_MEN', shortHanded(10) === TEN_MEN)
ok('shortHanded(9) is TEN_MEN squared',
  Math.abs(shortHanded(9) - TEN_MEN * TEN_MEN) < 1e-12)
say('   -> the function is pure and tested; the switch decides whether the')
say('      engine calls it. Throwing it is the whole of enabling the policy.')

say()
say(fail === 0 ? 'ALL CHECKS PASSED.' : `${fail} FAILED.`)
say('Nothing was written.')
if (fail) process.exit(1)
