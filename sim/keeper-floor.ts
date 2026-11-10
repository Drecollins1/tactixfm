/**
 * Tactix FM — the goalkeeper floor, and the top-up that fills it (chat 60)
 *
 *   npx --yes tsx sim/keeper-floor.ts
 *
 * Pure functions and arithmetic. No database, nothing written.
 *
 * sim/goalkeeper-projection.ts shows that a floor FIXES the shortage. This
 * checks the floor itself: that the number is right at every league size,
 * and that the top-up arithmetic in app/api/market/route.ts reaches it
 * from every starting state -- including the one the old code could never
 * recover from.
 */
import './env'
import { keeperFloor, GK_FLOOR_MIN, GK_FLOOR_MAX } from '../lib/keeperFloor'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
  if (!cond) fail++
}

const POOL_SIZE = 30

/**
 * THE TOP-UP, as app/api/market/route.ts computes it. Written out here so
 * the awkward cases can be put to it directly -- there is no way to reach
 * that code without a manager, a session and a database.
 *
 * It is the arithmetic that is under test, not a copy of the policy: the
 * floor itself comes from lib/keeperFloor.ts, imported above, which is
 * the same function the route calls.
 */
function topUp(pool: number, keepers: number, managed: number) {
  const missing = Math.max(0, POOL_SIZE - pool)
  const gkShort = Math.max(0, keeperFloor(managed) - keepers)
  if (missing === 0 && gkShort === 0) return { gk: 0, others: 0, pool, keepers }
  const gk = gkShort
  const others = Math.max(0, missing - gkShort)
  return { gk, others, pool: pool + gk + others, keepers: keepers + gk }
}

say('THE GOALKEEPER FLOOR')

/* ------------------------------------------------------------------- 1 */
rule('1. THE AGREED NUMBERS, WRITTEN OUT')
/**
 * THESE ARE TYPED IN ON PURPOSE, and nothing in this file may derive
 * them.
 *
 * Ola, chat 60: "Tests may derive other calculations from keeperFloor,
 * but must not use its answer as proof that its answer is correct."
 *
 * He is right, and the version before this one did exactly that: it
 * checked `stuck.gk === keeperFloor(19)`, which passes whatever
 * keeperFloor returns -- 5, 10 or nonsense. That is a test of
 * self-consistency wearing the clothes of a test of policy.
 *
 * So the policy lives here as a table of literals, agreed with Ola: a
 * quarter of the managed clubs, never below three, never above eight.
 * Change the function and this table fails, which is the whole point.
 * The arithmetic in sections 2 to 5 may use keeperFloor freely, because
 * what it is testing there is the TOP-UP, not the number.
 */
const AGREED: [managed: number, floor: number][] = [
  [0, 3],    // a tier nobody manages yet: a shelf for the first to arrive
  [1, 3],
  [2, 3],
  [3, 3],    // Gold today
  [8, 3],    // a quarter is 2, so the minimum still holds
  [12, 3],   // a quarter is exactly 3
  [13, 4],   // and here it starts to climb
  [19, 5],   // BRONZE TODAY -- the number this release turns on
  [20, 5],
  [24, 6],
  [32, 8],   // a quarter is exactly 8
  [40, 8],   // and the ceiling holds from here
  [1000, 8],
]

say('   managed clubs   agreed floor   keeperFloor says')
let wrong = 0
for (const [n, want] of AGREED) {
  const got = keeperFloor(n)
  if (got !== want) wrong++
  say(`   ${String(n).padStart(13)}   ${String(want).padStart(12)}   ${String(got).padStart(16)}`
    + (got === want ? '' : '   <- WRONG'))
}
ok('EVERY AGREED VALUE IS WHAT THE FUNCTION RETURNS', wrong === 0, `${wrong} differed`)
ok('nineteen managed clubs produces five', keeperFloor(19) === 5, String(keeperFloor(19)))
ok('the minimum is three', keeperFloor(0) === 3 && keeperFloor(1) === 3)
ok('the ceiling is eight', keeperFloor(1000) === 8, String(keeperFloor(1000)))

/**
 * The exported constants are checked against the same literals, so a
 * change to one of them cannot quietly move the policy either.
 */
ok('and the exported constants say the same', GK_FLOOR_MIN === 3 && GK_FLOOR_MAX === 8,
  `min ${GK_FLOOR_MIN}, max ${GK_FLOOR_MAX}`)

/**
 * Bronze's floor, as a literal, for the sections below. They are testing
 * the TOP-UP arithmetic, and may use it freely -- but the number itself
 * comes from the agreed table above and never from the function, so
 * nothing below can pass by agreeing with a wrong answer.
 */
const BRONZE_FLOOR = 5
ok('the sections below use the agreed five, not whatever the function says',
  BRONZE_FLOOR === (AGREED.find(([n]) => n === 19) as [number, number])[1])

ok('a negative count cannot go below the minimum', keeperFloor(-5) === 3)
/**
 * A count that is not a number is not a league. NaN and Infinity both
 * fall to the "we know nothing about this tier" branch and get the
 * starter shelf -- the same answer as a tier with no managers in it,
 * which is what an unreadable count most likely means.
 */
ok('a count that is not a number gives three, never NaN',
  keeperFloor(NaN) === 3 && keeperFloor(Infinity) === 3,
  `${keeperFloor(NaN)} / ${keeperFloor(Infinity)}`)
ok('and every answer is a whole number',
  [0, 1, 7, 19, 1000, -3, NaN].every((n) => Number.isInteger(keeperFloor(n))))

let monotonic = true
for (let n = 0; n < 200; n++) if (keeperFloor(n + 1) < keeperFloor(n)) monotonic = false
ok('MORE MANAGERS NEVER MEANS FEWER KEEPERS', monotonic)

/* ------------------------------------------------------------------- 2 */
rule('2. THE CASE THE OLD CODE COULD NOT RECOVER FROM')
/**
 * A full pool with no keeper in it. The old rule computed
 * `missing = POOL_SIZE - count`, found nothing missing, inserted nothing,
 * and left the tier without a goalkeeper for ever -- however many times
 * anybody opened the market.
 */
const stuck = topUp(30, 0, 19)
say(`   pool 30, keepers 0, 19 managed clubs -> adds ${stuck.gk} keepers,`
  + ` ${stuck.others} others`)
ok('IT ADDS KEEPERS even though the pool is full', stuck.gk === BRONZE_FLOOR,
  `${stuck.gk} vs the agreed ${BRONZE_FLOOR}`)
ok('and it reaches the agreed floor in one pass', stuck.keepers >= BRONZE_FLOOR)
ok('the pool is allowed past 30 to do it, which is the point',
  stuck.pool === 30 + BRONZE_FLOOR, String(stuck.pool))
say('   -> the overflow is self-limiting: the next call sees a full pool')
say('      and a satisfied floor, and adds nothing at all.')
const after = topUp(stuck.pool, stuck.keepers, 19)
ok('the very next call adds nothing', after.gk === 0 && after.others === 0)

/* ------------------------------------------------------------------- 3 */
rule('3. AN ORDINARY TOP-UP IS UNCHANGED')
/**
 * The floor must not turn every refill into a crate of goalkeepers. When
 * the floor is already met, the behaviour is exactly what it was: fill
 * the missing places from the balanced shuffle.
 */
const ordinary = topUp(25, 10, 19)
say(`   pool 25, keepers 10, floor met -> adds ${ordinary.gk} keepers,`
  + ` ${ordinary.others} others`)
ok('no keepers are forced in when the floor is met', ordinary.gk === 0)
ok('and the missing places are filled as before', ordinary.others === 5)
ok('the pool lands exactly on 30', ordinary.pool === 30)

const full = topUp(30, 10, 19)
ok('a full pool with the floor met does nothing at all',
  full.gk === 0 && full.others === 0)

/* ------------------------------------------------------------------- 4 */
rule('4. A SHORT POOL AND A SHORT SHELF AT ONCE')
/**
 * The expected numbers are DERIVED from keeperFloor rather than typed in.
 * They were typed in, against a floor of ten, and when the floor changed
 * to five this section failed while the code under it was perfectly
 * correct -- a test that has to be edited every time a tuning constant
 * moves is a test that will eventually be edited wrongly.
 */
const POOL = 22
const HAVE = 4
const CLUBS = 19
const wantGk = Math.max(0, BRONZE_FLOOR - HAVE)
const wantOthers = Math.max(0, (30 - POOL) - wantGk)
const both = topUp(POOL, HAVE, CLUBS)
say(`   pool ${POOL}, keepers ${HAVE}, floor ${BRONZE_FLOOR}`
  + ` -> adds ${both.gk} keepers, ${both.others} others`)
ok('the keepers come first', both.gk === wantGk, `${both.gk} vs ${wantGk}`)
ok('and they count towards the places that were missing',
  both.others === wantOthers, `${both.others} vs ${wantOthers}`)
ok('so the shelf is refilled without the pool swelling past 30',
  both.pool === 30, String(both.pool))

/* ------------------------------------------------------------------- 5 */
rule('5. EVERY STARTING STATE REACHES THE FLOOR')
/**
 * The guarantee that matters: from any pool size and any keeper count,
 * ONE call leaves the tier at or above its floor. Not "usually", and not
 * "after a few opens of the market page".
 */
let reached = 0
let tried = 0
let worst = ''
for (let managed = 0; managed <= 25; managed++) {
  for (let pool = 0; pool <= 40; pool++) {
    for (let gk = 0; gk <= 15; gk++) {
      tried++
      const out = topUp(pool, gk, managed)
      if (out.keepers >= keeperFloor(managed)) reached++
      else if (!worst) worst = `managed ${managed}, pool ${pool}, keepers ${gk}`
    }
  }
}
say(`   ${reached} / ${tried} starting states reach the floor in one call`)
ok('ALL OF THEM DO', reached === tried, worst)

let never = 0
for (let managed = 0; managed <= 25; managed++) {
  for (let pool = 0; pool <= 40; pool++) {
    for (let gk = 0; gk <= 15; gk++) {
      const out = topUp(pool, gk, managed)
      // a top-up must never REMOVE anything, nor shrink the shelf
      if (out.pool < pool || out.keepers < gk) never++
    }
  }
}
ok('and none of them takes anything away', never === 0, String(never))

say()
say(fail === 0 ? 'ALL CHECKS PASSED.' : `${fail} FAILED.`)
say('Nothing was written.')
if (fail) process.exit(1)
