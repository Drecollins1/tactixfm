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

// season 8: ends Sun 11 Oct 23:59 UTC; its first fixture was Mon 5 Oct 09:00 UTC
const S8 = '2026-10-11T23:59:00+00:00'
const S8_FIRST = at('2026-10-05T09:00:00Z')
// season 9: ends Sun 18 Oct 23:59 UTC; first fixture Mon 12 Oct 09:00 UTC (10:00 WAT)
const S9 = '2026-10-18T23:59:00+00:00'
const S9_FIRST = at('2026-10-12T09:00:00Z')

function main() {
  console.log('=== THE CUTOFF ARITHMETIC ===')
  const g8 = rolloverGate(S8)
  console.log(`  season 8 rollover gate      ${WAT(g8)} WAT`)
  console.log(`  less the 15-minute buffer   ${WAT(g8 - MATCH_ROOM_MS)} WAT`)
  console.log(`  season 9 first fixture      ${WAT(S9_FIRST)} WAT`)
  console.log(`  two hours before it         ${WAT(S9_FIRST - 2 * 3600000)} WAT`)

  console.log('\n=== 1. DURING SEASON 8, well inside it ===')
  let w = friendlyWindow({ endDate: S8, firstKickoff: S8_FIRST, now: at('2026-10-08T12:00:00Z') })
  say('open', w.open)
  say('last kick-off is Sun 21:45 WAT', WAT(w.closesAt) === '2026-10-11 21:45', WAT(w.closesAt))

  console.log('\n=== 2. SUNDAY 21:30 WAT, half an hour before the gate ===')
  w = friendlyWindow({ endDate: S8, firstKickoff: S8_FIRST, now: at('2026-10-11T20:30:00Z') })
  say('still open', w.open)

  console.log('\n=== 3. SUNDAY 21:50 WAT, past the last kick-off ===')
  w = friendlyWindow({ endDate: S8, firstKickoff: S8_FIRST, now: at('2026-10-11T20:50:00Z') })
  say('shut', !w.open, w.why ?? '')

  console.log('\n=== 4. SUNDAY 23:01 WAT, after the rollover -- the bug Ola saw ===')
  w = friendlyWindow({ endDate: S9, firstKickoff: S9_FIRST, now: at('2026-10-11T22:01:00Z') })
  say('shut, not offering Monday 00:00', !w.open, w.why ?? '')
  say('says when it reopens', w.opensAt === S9_FIRST, w.opensAt ? WAT(w.opensAt) + ' WAT' : 'never')

  console.log('\n=== 5. MONDAY 00:30 WAT, across midnight ===')
  w = friendlyWindow({ endDate: S9, firstKickoff: S9_FIRST, now: at('2026-10-11T23:30:00Z') })
  say('still shut', !w.open)

  console.log('\n=== 6. MONDAY 09:45 WAT, a quarter hour before kick-off ===')
  w = friendlyWindow({ endDate: S9, firstKickoff: S9_FIRST, now: at('2026-10-12T08:45:00Z') })
  say('still shut', !w.open)

  console.log('\n=== 7. MONDAY 10:30 WAT, the season is under way ===')
  w = friendlyWindow({ endDate: S9, firstKickoff: S9_FIRST, now: at('2026-10-12T09:30:00Z') })
  say('OPEN again -- not blocked for ever', w.open)
  say('runs to Sun 18 Oct 21:45 WAT', WAT(w.closesAt) === '2026-10-18 21:45', WAT(w.closesAt))

  console.log('\n=== 8. RULE B BITING: a season whose first fixture is before its own gate +2h ===')
  // a contrived season that opens only an hour after its gate
  const odd = friendlyWindow({
    endDate: S9,
    firstKickoff: rolloverGate(S9) + 60 * 60 * 1000,
    now: at('2026-10-13T09:00:00Z'),
  })
  say('the two-hour rule pulls the deadline in',
    odd.closesAt < rolloverGate(S9) - MATCH_ROOM_MS,
    `${WAT(odd.closesAt)} WAT, gate ${WAT(rolloverGate(S9))} WAT`)

  console.log('\n=== 9. NO FIXTURES AT ALL (a season not yet built) ===')
  w = friendlyWindow({ endDate: S9, firstKickoff: null, now: at('2026-10-13T09:00:00Z') })
  say('falls back to the rollover gate, does not crash', w.open)

  console.log(bad === 0 ? '\nALL PASSED' : `\n${bad} FAILED`)
  process.exit(bad === 0 ? 0 : 1)
}
main()
