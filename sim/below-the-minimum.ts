/**
 * Tactix FM — the match is not allowed to continue below seven (chat 60)
 *
 *   npx --yes tsx sim/below-the-minimum.ts
 *
 * Pure engine and pure functions. No database, nothing written.
 *
 * Ola: "Define what happens if a team drops below the minimum during play;
 * don't silently continue below it." So:
 *
 *   - seven men on the pitch is the floor, counted in bodies, and the
 *     goalkeeper is NOT part of the running check -- a keeper sent off
 *     leaves an outfielder in the gloves, as it does in football
 *   - the referee stops it the moment a side falls to six, and the result
 *     says who and in which minute
 *   - an abandoned match never resumes
 *   - injury makes a player ineligible; LOW FRESHNESS DOES NOT
 */
import './env'
import { simulateMatch, MIN_ON_PITCH, shortHanded, type MatchState } from '../lib/engine/match-engine'
import { isEligible, ENFORCE_MINIMUM_SIDE } from '../lib/playMatch'
import { FORMATION_XI, seedRandom } from './harness'
import type { Player, Position, Tactic, Team, TeamStats } from '../lib/engine/types'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
  if (!cond) fail++
}

const side = (name: string, n = 11): Team => ({
  name, formation: '4-4-2', tactic: 'balanced' as Tactic, stadium: 1,
  players: (FORMATION_XI['4-4-2'] as Position[]).slice(0, n).map((pos, i) => (
    { name: `${name}-${pos}${i}`, position: pos, rating: 70, freshness: 100 } as Player
  )),
})
const blank = (reds: number): TeamStats => (
  { shots: 0, shotsOnTarget: 0, possession: 50, fouls: 0, yellowCards: 0, redCards: reds, corners: 0 }
)
const withReds = (home: number, away: number): MatchState => ({
  fromMinute: 1, events: [], homeScore: 0, awayScore: 0,
  stats: { home: blank(home), away: blank(away) },
  htInjury: 0, halfTimeDone: false,
})

say(`BELOW THE MINIMUM   MIN_ON_PITCH = ${MIN_ON_PITCH}`)

/* ------------------------------------------------------------------- 1 */
rule('1. A FULL MATCH IS NEVER ABANDONED')
let abandonedCount = 0
for (let i = 0; i < 300; i++) {
  const restore = seedRandom(9000 + i)
  const r = simulateMatch(side('H'), side('A'))
  restore()
  if (r.abandoned) abandonedCount++
}
say(`   300 ordinary matches, abandoned: ${abandonedCount}`)
ok('an eleven-a-side match is never stopped', abandonedCount === 0, String(abandonedCount))

/* ------------------------------------------------------------------- 2 */
rule('2. SEVEN PLAYS ON, SIX DOES NOT')
const seven = simulateMatch(side('H', 7), side('A'))
say(`   seven men  -> abandoned ${JSON.stringify(seven.abandoned ?? null)}`)
ok('seven men is allowed to play', !seven.abandoned)
ok('and it is a real match with a real score',
  seven.events.length > 0 && Number.isFinite(seven.homeScore))

const six = simulateMatch(side('H', 6), side('A'))
say(`   six men    -> abandoned ${JSON.stringify(six.abandoned ?? null)}`)
ok('six men is stopped', Boolean(six.abandoned))
ok('and it names the side that could not continue', six.abandoned?.side === 'home',
  String(six.abandoned?.side))
ok('in the first minute, because they were never able to start',
  six.abandoned?.minute === 1, String(six.abandoned?.minute))
ok('no football was played', six.homeScore === 0 && six.awayScore === 0
  && six.events.filter((e) => e.type === 'goal').length === 0)
ok('the men are recorded, so the fixture can be resolved from the result',
  six.abandoned?.men.home === 6 && six.abandoned?.men.away === 11,
  JSON.stringify(six.abandoned?.men))

/* ------------------------------------------------------------------- 3 */
rule('3. SENDINGS-OFF CAN TAKE A SIDE BELOW IT, MID-MATCH')
// eight men and three reds already shown: five on the pitch
const collapsed = simulateMatch(side('H', 8), side('A'), { resumeFrom: withReds(3, 0) })
say(`   eight men, three reds -> ${JSON.stringify(collapsed.abandoned ?? null)}`)
ok('a side reduced below seven by cards is stopped', Boolean(collapsed.abandoned))
ok('it counts bodies on the pitch, not names on the sheet',
  collapsed.abandoned?.men.home === 5, String(collapsed.abandoned?.men.home))

// exactly at the line: eleven with four reds is seven, and plays
const atTheLine = simulateMatch(side('H', 11), side('A'), { resumeFrom: withReds(4, 0) })
say(`   eleven men, four reds -> ${JSON.stringify(atTheLine.abandoned ?? null)}`)
ok('eleven less four reds is seven, and plays on', !atTheLine.abandoned)
const overTheLine = simulateMatch(side('H', 11), side('A'), { resumeFrom: withReds(5, 0) })
ok('eleven less five reds is six, and does not', Boolean(overTheLine.abandoned))

/* ------------------------------------------------------------------- 4 */
rule('4. BOTH SIDES AT ONCE')
const bothGone = simulateMatch(side('H', 6), side('A', 6))
say(`   six against six -> ${JSON.stringify(bothGone.abandoned ?? null)}`)
ok('it is recorded against BOTH, not whichever was checked first',
  bothGone.abandoned?.side === 'both', String(bothGone.abandoned?.side))
say('   -> which is what resolve_forfeit(match, \'both\') is for: a labelled')
say('      double forfeit, zero points each, and not a draw')

/* ------------------------------------------------------------------- 5 */
rule('5. AN ABANDONED MATCH NEVER RESUMES')
ok('its state is parked at 999, like a finished match',
  six.state.fromMinute === 999, String(six.state.fromMinute))
ok('and the abandonment travels in the state',
  Boolean(six.state.abandoned), JSON.stringify(six.state.abandoned))
const resumed = simulateMatch(side('H', 6), side('A'), { resumeFrom: six.state })
ok('resuming it plays no further football',
  resumed.homeScore === six.homeScore && resumed.awayScore === six.awayScore
  && resumed.events.length === six.events.length)
ok('and it is still abandoned, with the original minute',
  resumed.abandoned?.minute === six.abandoned?.minute,
  `${resumed.abandoned?.minute} vs ${six.abandoned?.minute}`)

/* ------------------------------------------------------------------- 6 */
rule('6. A KEEPER SENT OFF DOES NOT ABANDON THE MATCH')
// eleven men, one red: ten on the pitch. Whoever it was, play continues.
const keeperOff = simulateMatch(side('H', 11), side('A'), { resumeFrom: withReds(1, 0) })
ok('ten men play on', !keeperOff.abandoned)
ok('at TEN_MEN of their strength', Math.abs(shortHanded(10) - 0.7) < 1e-12)
say('   -> the one-keeper rule is a condition of STARTING, checked in')
say('      lib/playMatch.ts. In play only the count matters, as in football.')

/* ------------------------------------------------------------------- 7 */
rule('7. INJURY MAKES A MAN INELIGIBLE; TIREDNESS DOES NOT')
say(`   ENFORCE_MINIMUM_SIDE is ${ENFORCE_MINIMUM_SIDE} (production keeps today's rule)`)
ok('a fit man is eligible', isEligible({ injured_for: 0, freshness: 100 }))
ok('an injured man is not', !isEligible({ injured_for: 2, freshness: 100 }))
ok('a man with no injury field at all is eligible', isEligible({ freshness: 100 }))
ok('a null injury is eligible', isEligible({ injured_for: null }))
ok('EXHAUSTED BUT FIT IS STILL ELIGIBLE', isEligible({ injured_for: 0, freshness: 1 }))
ok('and so is freshness zero', isEligible({ injured_for: 0, freshness: 0 }))
say('   -> tired legs are a selection problem, priced by onTheDay(). Only')
say('      injured_for > 0 takes a man off the sheet and out of the count.')

say()
say(fail === 0 ? 'ALL CHECKS PASSED.' : `${fail} FAILED.`)
say('Nothing was written.')
if (fail) process.exit(1)
