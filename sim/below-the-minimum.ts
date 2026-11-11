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
import { simulateMatch, MIN_ON_PITCH, shortHanded, ENFORCE_SHORT_SIDES, type MatchState } from '../lib/engine/match-engine'
import { isEligible, ENFORCE_MINIMUM_SIDE } from '../lib/playMatch'
import { FORMATION_XI, seedRandom } from './harness'
import type { Player, Position, Tactic, Team, TeamStats } from '../lib/engine/types'


/**
 * THIS HARNESS TESTS THE ENFORCED PATH, so it needs the switch thrown.
 * Without it the engine is deliberately the one production runs today and
 * every assertion below would be measuring the wrong thing -- quietly.
 *   TACTIX_ENFORCE_SHORT_SIDES=1 npx --yes tsx <this file>
 */
if (!ENFORCE_SHORT_SIDES) {
  console.error('Run this with TACTIX_ENFORCE_SHORT_SIDES=1 -- it tests the enforced path.')
  process.exit(2)
}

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

/* ------------------------------------------------------------------- 5b */
rule('5b. ABANDONED IN THE SECOND HALF KEEPS THE HALF TIME THAT HAPPENED')
/**
 * Ola, chat 60: "If abandonment happens in the second half, retain the
 * half-time event that already happened; suppress only events that would
 * occur after abandonment."
 *
 * A clean first half is played, the match is stopped at 50, and the side is
 * then reduced to six. The half-time whistle is history by then and must
 * stand; the full-time whistle never happens.
 */
const firstHalf = simulateMatch(side('H'), side('A'), { stopAfter: 50 })
const hadHalfTime = firstHalf.events.some((e) => e.type === 'half_time')
say(`   played to minute 50 -- half_time present: ${hadHalfTime},`
  + ` halfTimeDone: ${firstHalf.state.halfTimeDone}`)
ok('the first half really did produce a half-time whistle', hadHalfTime)
ok('and the match is not abandoned yet', !firstHalf.abandoned)

const collapsedLate = simulateMatch(side('H'), side('A'), {
  resumeFrom: {
    ...firstHalf.state,
    stats: { home: { ...firstHalf.state.stats.home, redCards: 5 }, away: firstHalf.state.stats.away },
  },
})
say(`   then reduced to six -> ${JSON.stringify(collapsedLate.abandoned)}`)
ok('it is abandoned in the second half',
  Boolean(collapsedLate.abandoned) && collapsedLate.abandoned!.minute > 45,
  String(collapsedLate.abandoned?.minute))
ok('THE HALF TIME THAT ALREADY HAPPENED IS KEPT',
  collapsedLate.events.some((e) => e.type === 'half_time'))
ok('no full time is written, because it never came',
  !collapsedLate.events.some((e) => e.type === 'full_time'))
ok('the first half\'s football is all still there',
  collapsedLate.events.length >= firstHalf.events.length,
  `${collapsedLate.events.length} vs ${firstHalf.events.length}`)
ok('and the score it was abandoned at stands',
  collapsedLate.homeScore === firstHalf.homeScore
  && collapsedLate.awayScore === firstHalf.awayScore,
  `${collapsedLate.homeScore}-${collapsedLate.awayScore}`
  + ` vs ${firstHalf.homeScore}-${firstHalf.awayScore}`)
say('   -> only what would have come AFTER the abandonment is suppressed.')

// and the contrast: abandoned in the FIRST half has no half-time at all
const earlyStop = simulateMatch(side('H', 6), side('A'))
ok('a match abandoned before half time has no half-time whistle',
  !earlyStop.events.some((e) => e.type === 'half_time'))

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
