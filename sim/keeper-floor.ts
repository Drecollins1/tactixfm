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
rule('1. THE NUMBER, AT EVERY LEAGUE SIZE')
say('   managed clubs   floor')
for (const n of [0, 1, 2, 3, 5, 6, 10, 19, 20, 24, 25, 40]) {
  say(`   ${String(n).padStart(13)}   ${keeperFloor(n)}`)
}
ok('a tier with no managers still gets the minimum',
  keeperFloor(0) === GK_FLOOR_MIN, String(keeperFloor(0)))
ok('and so does a tier with one', keeperFloor(1) === GK_FLOOR_MIN)
ok('half the clubs, once half of them is more than the minimum',
  keeperFloor(19) === 10 && keeperFloor(20) === 10, `${keeperFloor(19)} / ${keeperFloor(20)}`)
ok('it never exceeds the ceiling', keeperFloor(1000) === GK_FLOOR_MAX)
ok('it never goes below the floor', keeperFloor(-5) === GK_FLOOR_MIN)
/**
 * A count that is not a number is not a league. NaN and Infinity both
 * fall to the "we know nothing about this tier" branch and get the
 * starter shelf -- the same answer as a tier with no managers in it,
 * which is what an unreadable count most likely means.
 */
ok('a count that is not a number gives the minimum, never NaN',
  keeperFloor(NaN) === GK_FLOOR_MIN
  && keeperFloor(Infinity) === GK_FLOOR_MIN
  && Number.isInteger(keeperFloor(NaN)),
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
ok('IT ADDS KEEPERS even though the pool is full', stuck.gk === 10)
ok('and it reaches the floor in one pass', stuck.keepers >= keeperFloor(19))
ok('the pool is allowed past 30 to do it, which is the point',
  stuck.pool === 40, String(stuck.pool))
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
const both = topUp(22, 4, 19)
say(`   pool 22, keepers 4, floor 10 -> adds ${both.gk} keepers, ${both.others} others`)
ok('the keepers come first', both.gk === 6)
ok('and they count towards the places that were missing',
  both.others === 2 && both.pool === 30,
  `${both.others} others, pool ${both.pool}`)
say('   -> eight places were missing and six of them became keepers, so the')
say('      shelf is refilled without the pool swelling.')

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
