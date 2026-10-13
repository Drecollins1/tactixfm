/**
 * Tactix FM — the Stage 2 gate, tested on mocked data
 *
 * Nothing here touches Supabase. Stage 2 is now the renderer for every
 * manager, so the question this answers is no longer "who is allowed to
 * see it" but "when is the account safe to play, and how much of it has
 * to travel". Two things can go wrong: playing a match whose narrative
 * has a hole in it, which would swap renderers halfway through; and
 * sending ninety kilobytes to a phone every two seconds.
 *
 *   npx tsx sim/stage2-pilot.ts
 */

import { stage2Pilot } from '../lib/stage2Pilot'
import type { MatchEvent } from '../lib/engine/types'

type Ev = MatchEvent & { sequence?: unknown }

const ev = (minute: number, type: string, team: 'home' | 'away' | null, player: string | null): Ev =>
  ({ minute, type, team, player, commentary: `${type} at ${minute}` } as Ev)

const withAccount = (e: Ev, seq: unknown): Ev =>
  (e.team === null || String(e.type) === 'tactic' || String(e.type) === 'substitution'
    ? { ...e }
    : ({ ...e, sequence: seq } as Ev))

/** a whole match: football, whistles, a tactic card and a substitution */
function mockMatch() {
  const list: Ev[] = [
    ev(0, 'kickoff', null, null),
    ev(5, 'attack', 'home', 'A. One'),
    ev(6, 'tactic', 'away', null),          // has a team, has no football
    ev(7, 'substitution', 'home', null),    // likewise
    ev(12, 'shot_saved', 'away', 'B. Two'),
    ev(23, 'goal', 'home', 'C. Three'),
    ev(31, 'foul', 'away', 'D. Four'),
    ev(45, 'half_time', null, null),
    ev(52, 'corner', 'home', 'E. Five'),
    ev(61, 'goal', 'away', 'F. Six'),
    ev(61, 'goal', 'away', 'F. Six'),       // a duplicate inside one minute
    ev(77, 'shot_missed', 'home', 'G. Seven'),
    ev(88, 'tackle', 'away', 'H. Eight'),
    ev(90, 'full_time', null, null),
  ]
  return {
    stored: list.map((e, i) => withAccount(e, { actions: [{ kind: 'pass', n: i }] })),
    commentary: list.map((e) => ({ ...e })),
  }
}

const revealedTo = (c: Ev[], minute: number) => c.filter((e) => Number(e.minute) <= minute)
const accounts = (r: { events: Ev[] }) => r.events.filter((e) => e.sequence !== undefined).length

let pass = 0, fail = 0
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (ok) pass++
  else fail++
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`          got ${JSON.stringify(got)}  wanted ${JSON.stringify(want)}`)
}

const run = (stored: Ev[], revealed: Ev[], live = false) =>
  stage2Pilot({ engineState: { events: stored }, revealed, live })

console.log('=== A COMPLETE NARRATIVE PLAYS ===')
{
  const { stored, commentary } = mockMatch()
  const r = run(stored, commentary)
  check('a finished match with every account -> ON', r.stage2, true)
  check('   all 14 moments come back', r.events.length, 14)
  check('   the 9 football moments carry an account', accounts(r), 9)
  check('   kickoff, half time, full time, a tactic and a sub do not',
    r.events.length - accounts(r), 5)
}

console.log('\n=== A HOLE IN THE NARRATIVE REFUSES THE WHOLE MATCH ===')
{
  const { stored, commentary } = mockMatch()
  check('no accounts at all -> OFF', run(commentary, commentary).stage2, false)

  // narrated to the 31st minute and no further
  const gapLate = stored.map((e, i) => (i > 6 ? { ...e, sequence: undefined } : e))
  const states = [5, 23, 45, 61, 90].map((min) => run(gapLate, revealedTo(commentary, min)).stage2)
  check('a gap in the second half -> OFF from the FIRST poll', states[0], false)
  check('   and off at every poll, never switching', states.some(Boolean), false)

  check('no engine state -> OFF',
    stage2Pilot({ engineState: null, revealed: commentary, live: false }).stage2, false)
  check('engine state with no events -> OFF',
    stage2Pilot({ engineState: { carry: {} }, revealed: commentary, live: false }).stage2, false)
}

console.log('\n=== THE FUTURE IS NEVER SENT ===')
{
  const { stored, commentary } = mockMatch()
  const r = run(stored, revealedTo(commentary, 30), true)
  check('only the revealed minutes come back', r.events.length, revealedTo(commentary, 30).length)
  check('   nothing past the 30th minute', r.events.every((e) => Number(e.minute) <= 30), true)
  check('   the 61st minute goal is absent',
    r.events.some((e) => Number(e.minute) === 61), false)
}

console.log('\n=== DUPLICATES AND DELAYED POLLS ===')
{
  const { stored, commentary } = mockMatch()
  const r = run(stored, revealedTo(commentary, 61))
  const both = r.events.filter((e) => Number(e.minute) === 61)
  check('both 61st minute goals are present', both.length, 2)
  check('   with different accounts',
    JSON.stringify(both[0].sequence) !== JSON.stringify(both[1].sequence), true)

  const a = run(stored, revealedTo(commentary, 5), true)
  const b = run(stored, revealedTo(commentary, 90), true)
  check('a poll jumping from the 5th minute to the 90th stays ON', a.stage2 && b.stage2, true)

  let everOff = false
  for (let m = 0; m <= 90; m++) if (!run(stored, revealedTo(commentary, m), true).stage2) everOff = true
  check('ON at all 91 minutes of a live match', everOff, false)
}

/**
 * WHAT TRAVELS. A live page polls every two seconds and only ever draws
 * the newest moment, so only the newest few accounts are sent. A
 * finished match is replayed from the beginning and needs all of them.
 */
console.log('\n=== HOW MUCH GOES DOWN THE WIRE ===')
{
  const { stored, commentary } = mockMatch()
  const liveR = run(stored, commentary, true)
  const doneR = run(stored, commentary, false)
  check('live: only the newest few carry accounts', accounts(liveR) <= 3, true)
  check('   but every moment is still sent', liveR.events.length, 14)
  check('   and it is still ON', liveR.stage2, true)
  check('finished: every football moment carries one', accounts(doneR), 9)

  const size = (r: { events: Ev[] }) => JSON.stringify(r.events).length
  const bare = JSON.stringify(commentary).length
  console.log(`      payload: bare ${bare} B, live ${size(liveR)} B, replay ${size(doneR)} B`)
  check('live costs far less than sending the lot', size(liveR) < size(doneR), true)

  // identities must stay aligned even though older accounts are dropped
  const late = liveR.events.slice(-3).filter((e) => e.sequence !== undefined)
  check('   the newest moments are the ones that have them', late.length >= 1, true)
}

console.log(`\n${fail === 0 ? 'ALL PASS' : fail + ' FAILED'}  (${pass} checks)`)
process.exit(fail === 0 ? 0 : 1)
