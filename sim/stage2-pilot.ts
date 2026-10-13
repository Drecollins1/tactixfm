/**
 * Tactix FM — the Stage 2 pilot gate, tested on mocked data
 *
 * Nothing here touches Supabase. The whole point of the pilot is that it
 * can be wrong in only one direction -- showing the account to somebody
 * who should not have it, or showing a future minute to anybody -- so
 * every gate is asserted on its own, and then the dangerous combinations
 * are asserted together.
 *
 *   npx tsx sim/stage2-pilot.ts
 */

import { stage2Pilot, askedForStage2 } from '../lib/stage2Pilot'
import type { MatchEvent } from '../lib/engine/types'

const OWNER = 'manager-ola'
const FIXTURE = 'match-pilot'

type Ev = MatchEvent & { sequence?: unknown }

/** an event the engine would narrate */
const ev = (minute: number, type: string, team: 'home' | 'away' | null, player: string | null): Ev =>
  ({ minute, type, team, player, commentary: `${type} at ${minute}` } as Ev)

/** the same event as the engine stored it, with its account */
const withAccount = (e: Ev, seq: unknown = { actions: [{ kind: 'pass' }] }): Ev =>
  (e.team === null ? { ...e } : ({ ...e, sequence: seq } as Ev))

/** a whole match: nine football events and three whistles */
function mockMatch() {
  const list: Ev[] = [
    ev(0, 'kickoff', null, null),
    ev(5, 'attack', 'home', 'A. One'),
    // a manager changing shape mid-match: has a team, has no football in it,
    // and the engine never narrates it (chat 45, found in the pilot fixture)
    ev(6, 'tactic', 'away', null),
    ev(7, 'substitution', 'home', null),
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
  // the engine_state copy carries the accounts; commentary does not
  const stored = list.map((e, i) => withAccount(e, { actions: [{ kind: 'pass', n: i }] }))
  const commentary = list.map((e) => ({ ...e }))
  return { stored, commentary }
}

const revealedTo = (commentary: Ev[], minute: number) =>
  commentary.filter((e) => Number(e.minute) <= minute)

let pass = 0
let fail = 0
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (ok) pass++
  else fail++
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`          got ${JSON.stringify(got)}  wanted ${JSON.stringify(want)}`)
}

const base = (over: Partial<Parameters<typeof stage2Pilot>[0]> = {}) => {
  const { stored, commentary } = mockMatch()
  return stage2Pilot({
    managerId: OWNER,
    matchId: FIXTURE,
    asked: true,
    engineState: { events: stored, fromMinute: 999 },
    revealed: revealedTo(commentary, 90),
    owner: OWNER,
    fixture: FIXTURE,
    ...over,
  })
}

const accounts = (r: { events: Ev[] }) => r.events.filter((e) => e.sequence !== undefined).length

console.log('=== THE FOUR GATES ===')
{
  const r = base()
  check('the authorised viewer, right fixture, asked, accounts present -> ON', r.stage2, true)
  check('   every football event got its account', accounts(r), 9)
  check('   whistles, a tactic change and a sub did not', r.events.length - accounts(r), 5)
}
check('a different manager -> OFF', base({ managerId: 'someone-else' }).stage2, false)
check('a different fixture -> OFF', base({ matchId: 'match-other' }).stage2, false)
check('did not ask -> OFF', base({ asked: false }).stage2, false)
check('no owner configured -> OFF', base({ owner: undefined }).stage2, false)
check('no fixture configured -> OFF', base({ fixture: undefined }).stage2, false)

console.log('\n=== AN UNAUTHORISED VIEWER GETS THE SAME BYTES AS BEFORE ===')
{
  const { commentary } = mockMatch()
  const revealed = revealedTo(commentary, 90)
  const r = base({ managerId: 'someone-else', revealed })
  check('no coordinates at all', accounts(r), 0)
  check('the array is untouched', JSON.stringify(r.events), JSON.stringify(revealed))
}

console.log('\n=== THE FUTURE STAYS HIDDEN ===')
{
  const { stored, commentary } = mockMatch()
  const revealed = revealedTo(commentary, 30)
  const r = stage2Pilot({
    managerId: OWNER, matchId: FIXTURE, asked: true,
    engineState: { events: stored, fromMinute: 999 }, revealed, owner: OWNER, fixture: FIXTURE,
  })
  check('only the revealed minutes come back', r.events.length, revealed.length)
  check('   and it is on', r.stage2, true)
  check('   nothing past minute 30 is present',
    r.events.every((e) => Number(e.minute) <= 30), true)
  check('   the 61st minute goal is not leaked',
    r.events.some((e) => Number(e.minute) === 61), false)
}

console.log('\n=== POLLING FORWARD, MINUTE BY MINUTE ===')
{
  const { stored, commentary } = mockMatch()
  let everOff = false
  const counts: number[] = []
  for (const minute of [0, 5, 12, 23, 31, 45, 52, 61, 77, 88, 90]) {
    const r = stage2Pilot({
      managerId: OWNER, matchId: FIXTURE, asked: true,
      engineState: { events: stored, fromMinute: 999 }, revealed: revealedTo(commentary, minute),
      owner: OWNER, fixture: FIXTURE,
    })
    if (!r.stage2) everOff = true
    counts.push(r.events.length)
  }
  check('on at every poll, never flickering', everOff, false)
  check('the revealed set only grows', counts.join(','), '1,2,5,6,7,8,9,11,12,13,14')
}

console.log('\n=== A DUPLICATE INSIDE ONE MINUTE ===')
{
  const r = base()
  const sixtyOne = r.events.filter((e) => Number(e.minute) === 61)
  check('both 61st-minute goals are present', sixtyOne.length, 2)
  check('   and they got DIFFERENT accounts',
    JSON.stringify(sixtyOne[0].sequence) !== JSON.stringify(sixtyOne[1].sequence), true)
}

console.log('\n=== WHEN THE ACCOUNTS ARE NOT THERE ===')
{
  const { stored, commentary } = mockMatch()
  // an older match: nothing was ever narrated
  const bare = commentary.map((e) => ({ ...e }))
  check('no accounts at all -> OFF, old renderer',
    stage2Pilot({ managerId: OWNER, matchId: FIXTURE, asked: true,
      engineState: { events: bare, fromMinute: 999 }, revealed: revealedTo(commentary, 90),
      owner: OWNER, fixture: FIXTURE }).stage2, false)

  // half a match narrated, half not -- the mixed case
  const mixed = stored.map((e, i) => (i > 5 ? { ...e, sequence: undefined } : e))
  const r = stage2Pilot({ managerId: OWNER, matchId: FIXTURE, asked: true,
    engineState: { events: mixed, fromMinute: 999 }, revealed: revealedTo(commentary, 90),
    owner: OWNER, fixture: FIXTURE })
  check('a half-narrated match -> OFF rather than half-rendered', r.stage2, false)
  check('   and the events come back untouched', accounts(r), 0)

  // and it must STAY off as the match goes on, not switch on later
  let flipped = false
  for (const minute of [5, 23, 52, 90]) {
    const p = stage2Pilot({ managerId: OWNER, matchId: FIXTURE, asked: true,
      engineState: { events: mixed, fromMinute: 999 }, revealed: revealedTo(commentary, minute),
      owner: OWNER, fixture: FIXTURE })
    if (p.stage2 && minute > 45) flipped = true
  }
  check('   never switches on partway through', flipped, false)

  check('no engine state at all -> OFF',
    stage2Pilot({ managerId: OWNER, matchId: FIXTURE, asked: true,
      engineState: null, revealed: revealedTo(commentary, 90),
      owner: OWNER, fixture: FIXTURE }).stage2, false)
  check('engine state without events -> OFF',
    stage2Pilot({ managerId: OWNER, matchId: FIXTURE, asked: true,
      engineState: { carry: {}, fromMinute: 999 }, revealed: revealedTo(commentary, 90),
      owner: OWNER, fixture: FIXTURE }).stage2, false)
}

console.log('\n=== A FINISHED MATCH, AND AN EMPTY ONE ===')
{
  const { stored, commentary } = mockMatch()
  check('full time, all 14 events, on',
    stage2Pilot({ managerId: OWNER, matchId: FIXTURE, asked: true,
      engineState: { events: stored, fromMinute: 999 }, revealed: commentary,
      owner: OWNER, fixture: FIXTURE }).events.length, 14)
  check('an upcoming match with no events -> on but empty',
    stage2Pilot({ managerId: OWNER, matchId: FIXTURE, asked: true,
      engineState: { events: stored, fromMinute: 999 }, revealed: [],
      owner: OWNER, fixture: FIXTURE }).events.length, 0)
}

console.log('\n=== THE URL PARAMETER ===')
check('?stage2=1 asks', askedForStage2(new URL('https://x/match/a?stage2=1')), true)
check('no parameter does not', askedForStage2(new URL('https://x/match/a')), false)
check('?stage2=0 does not', askedForStage2(new URL('https://x/match/a?stage2=0')), false)
check('?stage2=true does not', askedForStage2(new URL('https://x/match/a?stage2=true')), false)
{
  // removing it and reloading is the kill switch
  const r = base({ asked: askedForStage2(new URL('https://x/match/a')) })
  check('reloading without it -> OFF, and the events are clean', r.stage2 || accounts(r) > 0, false)
}

/**
 * THE WHOLE STORED NARRATIVE, NOT JUST THE REVEALED PART (chat 45).
 *
 * Checking only the revealed events let a match narrated for its first
 * half run Stage 2 until the 45th minute and fall back at the 60th.
 * Eligibility is decided once, against everything the engine stored.
 */
console.log('\n=== ELIGIBILITY IS DECIDED ONCE, AGAINST THE WHOLE MATCH ===')
{
  // 1. a valid first half, then a missing account in the second
  const { commentary } = mockMatch()
  const halfNarrated = commentary.map((e, i) =>
    e.team === null ? { ...e } : (i <= 5 ? { ...e, sequence: { a: i } } : { ...e }))
  const states: boolean[] = []
  for (const minute of [5, 12, 23, 31, 45, 52, 61, 77, 88, 90]) {
    states.push(stage2Pilot({
      managerId: OWNER, matchId: FIXTURE, asked: true,
      engineState: { events: halfNarrated, fromMinute: 999 },
      revealed: revealedTo(commentary, minute), owner: OWNER, fixture: FIXTURE,
    }).stage2)
  }
  check('a gap in the second half -> OFF from the FIRST poll', states[0], false)
  check('   off at every poll, never switching', states.some(Boolean), false)
}
{
  // 2. only whistles and atmosphere revealed so far
  const { stored, commentary } = mockMatch()
  const r = stage2Pilot({
    managerId: OWNER, matchId: FIXTURE, asked: true,
    engineState: { events: stored, fromMinute: 999 },
    revealed: revealedTo(commentary, 0), owner: OWNER, fixture: FIXTURE,
  })
  check('only the kickoff whistle revealed -> still ON', r.stage2, true)
  check('   one event, carrying no account', `${r.events.length}/${accounts(r)}`, '1/0')
}
{
  // 3. duplicate identities revealed together
  const { stored, commentary } = mockMatch()
  const r = stage2Pilot({
    managerId: OWNER, matchId: FIXTURE, asked: true,
    engineState: { events: stored, fromMinute: 999 },
    revealed: revealedTo(commentary, 61), owner: OWNER, fixture: FIXTURE,
  })
  const sixtyOne = r.events.filter((e) => Number(e.minute) === 61)
  check('both duplicates revealed, both accounted', sixtyOne.length, 2)
  check('   and their accounts differ',
    JSON.stringify(sixtyOne[0].sequence) !== JSON.stringify(sixtyOne[1].sequence), true)
}
{
  // 4. delayed polling: a jump from the 5th minute to full time
  const { stored, commentary } = mockMatch()
  const a = stage2Pilot({
    managerId: OWNER, matchId: FIXTURE, asked: true,
    engineState: { events: stored, fromMinute: 999 },
    revealed: revealedTo(commentary, 5), owner: OWNER, fixture: FIXTURE,
  })
  const b = stage2Pilot({
    managerId: OWNER, matchId: FIXTURE, asked: true,
    engineState: { events: stored, fromMinute: 999 },
    revealed: revealedTo(commentary, 90), owner: OWNER, fixture: FIXTURE,
  })
  check('a poll jumping from the 5th minute to the 90th stays ON', a.stage2 && b.stage2, true)
  check('   every football event in the jump is accounted', accounts(b), 9)
}
{
  // 5. a complete narrative, every minute from kick-off to full time
  const { stored, commentary } = mockMatch()
  let everOff = false
  for (let minute = 0; minute <= 90; minute++) {
    const r = stage2Pilot({
      managerId: OWNER, matchId: FIXTURE, asked: true,
      engineState: { events: stored, fromMinute: 999 },
      revealed: revealedTo(commentary, minute), owner: OWNER, fixture: FIXTURE,
    })
    if (!r.stage2) everOff = true
  }
  check('complete narrative: ON at all 91 minutes', everOff, false)
}
/**
 * A LIVE MATCH IS WRITTEN IN CHUNKS, AND THAT IS FINE (chat 45).
 *
 * The fromMinute 999 guard is gone: it could not become true until the
 * whistle, so it held Stage 2 off for an entire live match. What still
 * has to hold is that everything stored so far is narrated.
 */
console.log('\n=== A MATCH STILL BEING WRITTEN ===')
{
  const { stored, commentary } = mockMatch()
  check('part-written (fromMinute 40) but fully narrated -> ON', stage2Pilot({
    managerId: OWNER, matchId: FIXTURE, asked: true,
    engineState: { events: stored, fromMinute: 40 },
    revealed: revealedTo(commentary, 40), owner: OWNER, fixture: FIXTURE,
  }).stage2, true)
  check('no fromMinute at all, fully narrated -> ON', stage2Pilot({
    managerId: OWNER, matchId: FIXTURE, asked: true,
    engineState: { events: stored },
    revealed: revealedTo(commentary, 40), owner: OWNER, fixture: FIXTURE,
  }).stage2, true)

  /**
   * AND THE PROTECTION THAT REPLACED IT. A chunk arriving without its
   * accounts must still refuse the whole match, at the poll it arrives
   * and at every poll after, rather than rendering half the football.
   */
  const storedSoFar = stored.slice(0, 9)                     // written as far as the 52nd
  const unnarrated = stored.slice(0, 9).concat(
    stored.slice(9).map((e) => (e.team === null ? { ...e } : { ...e, sequence: undefined })))
  check('a narrated chunk -> ON', stage2Pilot({
    managerId: OWNER, matchId: FIXTURE, asked: true,
    engineState: { events: storedSoFar, fromMinute: 52 },
    revealed: revealedTo(commentary, 52), owner: OWNER, fixture: FIXTURE,
  }).stage2, true)
  check('   then an UNNARRATED chunk arrives -> OFF', stage2Pilot({
    managerId: OWNER, matchId: FIXTURE, asked: true,
    engineState: { events: unnarrated, fromMinute: 77 },
    revealed: revealedTo(commentary, 77), owner: OWNER, fixture: FIXTURE,
  }).stage2, false)
  check('   and it stays off at full time', stage2Pilot({
    managerId: OWNER, matchId: FIXTURE, asked: true,
    engineState: { events: unnarrated, fromMinute: 999 },
    revealed: commentary, owner: OWNER, fixture: FIXTURE,
  }).stage2, false)
}

console.log(`\n${fail === 0 ? 'ALL PASS' : fail + ' FAILED'}  (${pass} checks)`)
process.exit(fail === 0 ? 0 : 1)
