import './env'
import { friendlyWindow, rolloverGate, MATCH_ROOM_MS } from '../lib/seasonGate'

/**
 * Deterministic clock tests: every instant is given, never read from the
 * machine, so these answer the same thing on any day in any timezone.
 */
const WAT = (ms: number) => new Date(ms + 3600000).toISOString().replace('T', ' ').slice(0, 16)
const at = (s: string) => new Date(s).getTime()

let bad = 0
const say = (w: string, ok: boolean, d = '') => { if (!ok) bad++; console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${w}${d ? '  ->  ' + d : ''}`) }

/**
 * THE RULE THESE TESTS NOW DESCRIBE (chat 45).
 *
 * Friendlies belong at the END of a season: they open when the last
 * competitive fixture has kicked off and shut when there is no longer room
 * to finish one before the season turns. In between -- the whole league
 * programme -- they are closed, because a manager was challenged to a
 * friendly in the middle of his season and Ola's answer was that this
 * should not be possible at all.
 *
 * Sunday's matches run at 08:00 and 14:00 WAT, so a season's last fixture
 * is its final Sunday at 14:00 and the window is that afternoon only.
 */
// season 8: ends Sun 11 Oct 23:59 UTC; last fixture Sun 11 Oct 14:00 WAT
const S8 = '2026-10-11T23:59:00+00:00'
const S8_LAST = at('2026-10-11T13:00:00Z')
// season 9: ends Sun 18 Oct 23:59 UTC; last fixture Sun 18 Oct 14:00 WAT
const S9 = '2026-10-18T23:59:00+00:00'
const S9_LAST = at('2026-10-18T13:00:00Z')

function main() {
  console.log('=== THE WINDOW ARITHMETIC ===')
  const g8 = rolloverGate(S8)
  console.log(`  season 8 last fixture       ${WAT(S8_LAST)} WAT   <- opens`)
  console.log(`  season 8 rollover gate      ${WAT(g8)} WAT`)
  console.log(`  less the 15-minute buffer   ${WAT(g8 - MATCH_ROOM_MS)} WAT   <- shuts`)

  console.log('\n=== 1. MID-SEASON, Thursday afternoon -- the bug Ola reported ===')
  let w = friendlyWindow({ endDate: S8, lastKickoff: S8_LAST, now: at('2026-10-08T12:00:00Z') })
  say('SHUT while the league programme runs', !w.open, w.why ?? '')
  say('tells him when they open', w.opensAt === S8_LAST, w.opensAt ? WAT(w.opensAt) + ' WAT' : 'never')

  console.log('\n=== 2. THE LAST FIXTURE KICKS OFF, to the millisecond ===')
  w = friendlyWindow({ endDate: S8, lastKickoff: S8_LAST, now: S8_LAST })
  say('open at the boundary itself', w.open)
  w = friendlyWindow({ endDate: S8, lastKickoff: S8_LAST, now: S8_LAST - 1 })
  say('shut one millisecond earlier', !w.open)

  console.log('\n=== 3. SUNDAY 14:30 WAT, the league is done ===')
  w = friendlyWindow({ endDate: S8, lastKickoff: S8_LAST, now: at('2026-10-11T13:30:00Z') })
  say('OPEN', w.open)
  say('last kick-off is Sun 21:45 WAT', WAT(w.closesAt) === '2026-10-11 21:45', WAT(w.closesAt))

  console.log('\n=== 4. SUNDAY 21:30 WAT, a quarter hour before the deadline ===')
  w = friendlyWindow({ endDate: S8, lastKickoff: S8_LAST, now: at('2026-10-11T20:30:00Z') })
  say('still open', w.open)

  console.log('\n=== 5. SUNDAY 21:50 WAT, past the last kick-off ===')
  w = friendlyWindow({ endDate: S8, lastKickoff: S8_LAST, now: at('2026-10-11T20:50:00Z') })
  say('shut, no room to finish one', !w.open, w.why ?? '')

  console.log('\n=== 6. SUNDAY 23:01 WAT, an hour after the rollover ===')
  // the active season is now 9, whose last fixture is a week away
  w = friendlyWindow({ endDate: S9, lastKickoff: S9_LAST, now: at('2026-10-11T22:01:00Z') })
  say('shut, not offering Monday 00:00', !w.open, w.why ?? '')
  say('reopens at season 9 last fixture', w.opensAt === S9_LAST, w.opensAt ? WAT(w.opensAt) + ' WAT' : 'never')

  console.log('\n=== 7. MONDAY 10:30 WAT, season 9 is under way ===')
  w = friendlyWindow({ endDate: S9, lastKickoff: S9_LAST, now: at('2026-10-12T09:30:00Z') })
  say('STILL SHUT -- this is the whole change', !w.open, w.why ?? '')

  console.log('\n=== 8. THE FOLLOWING SUNDAY AFTERNOON, season 9 ===')
  w = friendlyWindow({ endDate: S9, lastKickoff: S9_LAST, now: at('2026-10-18T13:30:00Z') })
  say('open again -- not blocked for ever', w.open)
  say('runs to Sun 18 Oct 21:45 WAT', WAT(w.closesAt) === '2026-10-18 21:45', WAT(w.closesAt))

  console.log('\n=== 9. NO FIXTURES AT ALL (a season not yet built) ===')
  w = friendlyWindow({ endDate: S9, lastKickoff: null, now: at('2026-10-13T09:00:00Z') })
  say('falls back to the rollover gate, does not crash', w.open)

  console.log(bad === 0 ? '\nALL PASSED' : `\n${bad} FAILED`)
  process.exit(bad === 0 ? 0 : 1)
}
main()
