/**
 * Tactix FM — does the whistle break actually happen?
 *
 * Twenty-two pre-match talks had been given and one at half time, and the
 * reason was never visible from the code: every piece of it worked. The break
 * is booked, playOn stops at the whistle, pause_now opens the panel. What
 * failed was WHEN the booking arrived.
 *
 * A match minute is four seconds. The booking went in at the 44th, so it had
 * eight to sixteen real seconds to land -- and a match nobody is watching is
 * advanced by the scheduler once a minute, which plays fifteen match minutes
 * in one call. playOn only stops at half time when it is told a break is
 * wanted BEFORE that call. Told afterwards, the whistle is already behind it.
 *
 * So the thing worth measuring is not whether playOn can stop at the whistle
 * -- it always could -- but whether it still stops when the clock arrives in
 * one jump, which is how it arrives in practice.
 *
 * Run: npx tsx sim/half-time.ts
 */

import './env'

import { simulateMatch, type MatchState } from '../lib/engine/match-engine'
import { playOn, pauseWanted } from '../lib/liveMatch'
import { buildTeam, seedRandom } from './harness'

type Row = Record<string, unknown>

const SIDE = { tier: 'Bronze', formation: '4-4-2', tactic: 'balanced' } as const

/** what the row looks like for each way of booking */
const BOOKINGS: [string, Row][] = [
  ['nothing booked', {}],
  ['booked the old way (waiting + freeSides)', {
    waiting: { home: true }, freeSides: { home: true },
  }],
  ['booked early (atHalfTime, 049)', { atHalfTime: { home: true } }],
  ['an ordinary pause as well', {
    waiting: { away: true }, atHalfTime: { home: true },
  }],
]

console.log('WHAT THE ENGINE IS TOLD\n')
for (const [name, requests] of BOOKINGS) {
  const wanted = pauseWanted({ pause_requests: requests } as never)
  console.log(`  ${name.padEnd(42)} -> ${wanted ?? 'no break'}`)
}

/**
 * Play a first half, stopping where the engine would stop, for a clock that
 * arrives all at once rather than minute by minute.
 */
function run(jumpTo: number, requests: Row): { pausedAt: number | null; whistle: number | null } {
  seedRandom(7)
  const home = buildTeam('Home', SIDE)
  const away = buildTeam('Away', SIDE)
  const fresh = simulateMatch(home, away, { stopAfter: 0 })
  const state = fresh.state as MatchState

  const { result, pauseAt } = playOn(
    home, away, state, jumpTo, pauseWanted({ pause_requests: requests } as never),
  )
  const whistle = result.events.find((e) => e.type === 'half_time')
  return { pausedAt: pauseAt, whistle: whistle ? Number(whistle.minute) : null }
}

console.log('\nTHE CLOCK ARRIVES IN ONE JUMP')
console.log('  the scheduler plays up to wherever the clock has got to, so a match')
console.log('  nobody is watching goes forward fifteen minutes at a time.\n')
console.log('  jump to   booking                      stops at   whistle   result')

const cases: [number, string, Row][] = [
  [53, 'nothing booked', {}],
  [53, 'atHalfTime (049)', { atHalfTime: { home: true } }],
  [48, 'atHalfTime (049)', { atHalfTime: { home: true } }],
  [70, 'atHalfTime (049)', { atHalfTime: { home: true } }],
  [40, 'atHalfTime (049)', { atHalfTime: { home: true } }],
]

let failed = 0
for (const [jump, label, requests] of cases) {
  const { pausedAt, whistle } = run(jump, requests)
  const booked = Object.keys(requests).length > 0
  const reachedWhistle = whistle !== null

  // what SHOULD happen: a booked break stops at the whistle, every time the
  // whistle is inside the stretch being played
  const ought = booked && reachedWhistle ? whistle : null
  const ok = booked && reachedWhistle ? pausedAt !== null && Math.abs(pausedAt - (ought as number)) <= 1 : pausedAt === null
  if (!ok) failed++

  console.log(
    `  ${String(jump).padStart(7)}   ${label.padEnd(28)} ${String(pausedAt ?? '-').padStart(8)}   ${String(whistle ?? '-').padStart(7)}   ${ok ? 'ok' : 'WRONG'}`,
  )
}

console.log(
  failed === 0
    ? '\nThe break is taken wherever the whistle lands, however far the clock jumps.'
    : `\n${failed} case(s) wrong. The talk would be missed in those.`,
)
process.exit(failed === 0 ? 0 : 1)
