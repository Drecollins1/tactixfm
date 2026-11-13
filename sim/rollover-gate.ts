/**
 * Tactix FM — the rollover gate, and why end_date is not it.
 *
 *   npx --yes tsx sim/rollover-gate.ts
 *
 * PURE ARITHMETIC. No database, no environment, nothing written.
 *
 * The academy page tells a manager when his next intake arrives. It must say
 * the instant the ROLLOVER may first run, which is 22:00 WAT on the season's
 * last Sunday -- not `seasons.end_date`, which is stored at 23:59 UTC and is
 * therefore already the Monday in Nigerian time. Getting that wrong would put
 * a date in front of fifteen managers that is a day late and three hours out.
 *
 * These cases are the real season rows: production's season 13 as it stands
 * tonight, the 00:00 UTC convention the chat-39 handover recorded, and the
 * bench's deliberately odd end_date, which is not a Sunday at all.
 */

import { rolloverGateMs, rolloverGateIso, beforeGate } from '../lib/rolloverGate'

const fail: string[] = []
const say = (s = '') => console.log(s)
const ok = (what: string, cond: boolean, detail = '') => {
  say(`   ${cond ? 'ok  ' : 'FAIL'}  ${what}${detail ? `   ${detail}` : ''}`)
  if (!cond) fail.push(what)
}
const wat = (ms: number | null) =>
  ms === null
    ? '(none)'
    : new Date(ms).toLocaleString('en-GB', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Africa/Lagos',
      })

say('the gate, from a season end')
say('---------------------------')

// production, season 13, read 13 November 2026
const s13 = '2026-11-15T23:59:00+00:00'
ok(
  "production's season 13 gates on Sunday 15 November at 22:00 WAT",
  rolloverGateIso(s13) === '2026-11-15T21:00:00.000Z',
  `${wat(rolloverGateMs(s13))}  (${rolloverGateIso(s13)})`,
)
ok(
  'and end_date itself reads as the MONDAY, which is the whole point',
  wat(new Date(s13).getTime()).startsWith('Monday'),
  wat(new Date(s13).getTime()),
)

// the other convention the handover recorded
const midnight = '2026-11-16T00:00:00+00:00'
ok(
  'the 00:00 UTC convention lands on the same Sunday',
  rolloverGateIso(midnight) === '2026-11-15T21:00:00.000Z',
  `${wat(rolloverGateMs(midnight))}`,
)

// an end_date that is NOT a Sunday at all, as the bench deliberately holds
const bench = '2026-11-15T10:00:00+00:00'
ok(
  'a Sunday-morning end_date still gates at 22:00 that Sunday',
  rolloverGateIso(bench) === '2026-11-15T21:00:00.000Z',
  `${wat(rolloverGateMs(bench))}`,
)

// a Wednesday end_date steps BACK to the Sunday before it
const wed = '2026-11-18T12:00:00+00:00'
ok(
  'a mid-week end_date steps back to the Sunday before',
  wat(rolloverGateMs(wed)).startsWith('Sunday'),
  wat(rolloverGateMs(wed)),
)

say()
say('the gate as a question')
say('----------------------')
const gate = rolloverGateMs(s13) as number
ok('a minute before the gate, it is too early', beforeGate(s13, gate - 60000) === true)
ok('at the gate, it is not', beforeGate(s13, gate) === false)
ok('a minute after, it is not', beforeGate(s13, gate + 60000) === false)
ok('with no season at all, nothing is held back', beforeGate(null) === false)
ok('nonsense in, null out', rolloverGateMs('not a date') === null)

say()
say(fail.length === 0 ? 'ALL CASES PASSED' : `${fail.length} FAILED: ${fail.join(', ')}`)
process.exitCode = fail.length === 0 ? 0 : 1
