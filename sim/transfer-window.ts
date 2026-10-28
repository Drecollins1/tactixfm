/**
 * Tactix FM — the transfer window, minute by minute. ISOLATED.
 *
 *   npx --yes tsx sim/transfer-window.ts
 *
 * sim/pgTarget.ts refuses anything but the isolated test project.
 *
 * Migration 076 is read off disk and applied here, then the rule is asked
 * about specific instants rather than about "now" -- which is why
 * transfer_window_open_at() takes the moment as a parameter. A rule tested
 * only at the time the test happens to run is a rule tested on a Tuesday.
 *
 * THE TARGET, in WAT, which is UTC+1 all year with no daylight saving:
 *
 *   Sunday     open from 09:15
 *   Monday     open all day, shut at midnight
 *   Tue, Wed   shut
 *   Thursday   open 18:00 to 22:00
 *   Fri, Sat   shut
 *
 * And the browser's own table in components/TransferWindow.tsx is checked
 * against the database minute for minute across a whole week, because the
 * two disagreeing about a Thursday window is the bug this migration fixes.
 */
import './env'
import { readFileSync } from 'node:fs'
import { openTarget } from './pgTarget'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
function check(ok: boolean, what: string, detail = '') {
  if (!ok) fail++
  say(`  ${ok ? 'PASS' : 'FAIL'}  ${what}${detail ? `   ${detail}` : ''}`)
}

/** A WAT wall-clock moment as a real instant. WAT is UTC+1, always. */
const wat = (iso: string) => `${iso}+01:00`

/**
 * The browser's table, copied from components/TransferWindow.tsx. Copied
 * on purpose: the point is to prove the copy agrees with the database, and
 * importing it would prove only that one file equals itself.
 */
const WINDOWS: [number, number][] = [
  [0 * 1440 + 555, 2 * 1440],
  [4 * 1440 + 1080, 4 * 1440 + 1320],
]
const WEEK = 7 * 1440
function browserSaysOpen(at: Date): boolean {
  const l = new Date(at.getTime() + 60 * 60 * 1000) // WAT = UTC+1
  const m = l.getUTCDay() * 1440 + l.getUTCHours() * 60 + l.getUTCMinutes()
  return WINDOWS.some(([a, b]) => (m >= a && m < b) || (m + WEEK >= a && m + WEEK < b))
}

;(async () => {
  const t = await openTarget()
  say(`target: ${t.describe}`)

  await t.exec(readFileSync('supabase/migrations/076_the_window_shuts_on_monday_night.sql', 'utf8'))
  check(true, 'migration 076 applies')

  const openAt = async (iso: string) =>
    (await t.query<{ o: boolean }>(
      `select transfer_window_open_at($1::timestamptz) o`, [wat(iso)])).rows[0].o

  // 2026-11-01 is a Sunday; the week below runs Sun 1 Nov to Sat 7 Nov.
  rule('1. SUNDAY OPENS AFTER THE MORNING ROUND')
  check(await openAt('2026-11-01 09:14:59') === false, 'shut at 09:14:59')
  check(await openAt('2026-11-01 09:15:00') === true, 'OPEN at 09:15:00')
  check(await openAt('2026-11-01 08:54:00') === false,
    'and still shut at 08:54, when the last morning match kicks off')
  check(await openAt('2026-11-01 23:59:59') === true, 'open at the end of Sunday')

  rule('2. MONDAY NIGHT AND TUESDAY MORNING -- THE EDGE THAT MATTERS')
  check(await openAt('2026-11-02 00:00:00') === true, 'open at Monday 00:00')
  check(await openAt('2026-11-02 12:00:00') === true, 'open through Monday')
  check(await openAt('2026-11-02 23:58:59') === true, 'open at 23:58:59')
  check(await openAt('2026-11-02 23:59:00') === true,
    'OPEN at 23:59:00 -- "closes at 23:59" means the end of Monday, not a dead minute')
  check(await openAt('2026-11-02 23:59:59') === true, 'open at 23:59:59, the last second')
  check(await openAt('2026-11-03 00:00:00') === false, 'SHUT at Tuesday 00:00:00')
  check(await openAt('2026-11-03 00:00:01') === false, 'and shut a second later')

  rule('3. TUESDAY AND WEDNESDAY ARE SHUT ALL DAY')
  for (const day of ['2026-11-03', '2026-11-04']) {
    const probes = ['00:30', '06:00', '09:15', '12:00', '18:00', '21:00', '23:59']
    let open = 0
    for (const hhmm of probes) if (await openAt(`${day} ${hhmm}:00`)) open++
    check(open === 0, `${day} shut at all ${probes.length} probes`, `${open} open`)
  }

  rule('4. THURSDAY EVENING, THE SECOND WINDOW')
  check(await openAt('2026-11-05 17:59:59') === false, 'shut at 17:59:59')
  check(await openAt('2026-11-05 18:00:00') === true, 'OPEN at 18:00:00')
  check(await openAt('2026-11-05 21:59:59') === true, 'open at 21:59:59')
  check(await openAt('2026-11-05 22:00:00') === false, 'SHUT at 22:00:00')
  check(await openAt('2026-11-05 09:15:00') === false,
    'and Thursday morning is shut -- 09:15 is a Sunday rule')

  rule('5. FRIDAY AND SATURDAY ARE SHUT ALL DAY')
  for (const day of ['2026-11-06', '2026-11-07']) {
    let open = 0
    for (const hhmm of ['00:30', '09:15', '18:00', '21:00', '23:59']) {
      if (await openAt(`${day} ${hhmm}:00`)) open++
    }
    check(open === 0, `${day} shut`, `${open} open`)
  }

  rule('6. THE BROWSER AND THE DATABASE AGREE, MINUTE BY MINUTE')
  /**
   * Every minute of a week is 10,080 round trips, so the week is asked in
   * one statement and compared here. This is the check that would have
   * caught the Thursday disagreement the day it appeared.
   */
  const minutes = await t.query<{ at: string; o: boolean }>(
    `select g::text at, transfer_window_open_at(g) o
       from generate_series($1::timestamptz, $2::timestamptz, interval '1 minute') g`,
    [wat('2026-11-01 00:00:00'), wat('2026-11-07 23:59:00')])
  let disagree = 0
  let firstBad = ''
  let openMinutes = 0
  for (const row of minutes.rows) {
    const at = new Date(row.at)
    if (row.o) openMinutes++
    if (browserSaysOpen(at) !== row.o) {
      disagree++
      if (!firstBad) firstBad = `${row.at} db=${row.o} browser=${browserSaysOpen(at)}`
    }
  }
  check(minutes.rows.length === 7 * 1440, 'a whole week of minutes was asked',
    `${minutes.rows.length}`)
  check(disagree === 0, 'the browser table matches the database at every minute',
    disagree ? `${disagree} disagree, first ${firstBad}` : 'all 10,080')
  /** Sunday 09:15->24:00 is 885, Monday 1440, Thursday 18:00->22:00 is 240. */
  check(openMinutes === 885 + 1440 + 240,
    'and the week is open for exactly the intended minutes',
    `${openMinutes} of ${minutes.rows.length}`)

  rule('7. DAYLIGHT SAVING DOES NOT MOVE IT')
  /**
   * WAT has no daylight saving, so the rule must land on the same wall
   * clock in a week when the UK and Europe change and in a week when they
   * do not. 25 October 2026 is the European change; 29 March 2026 the
   * other. Both are Sundays, so both are asked at the Sunday boundary.
   */
  for (const sunday of ['2026-03-29', '2026-10-25', '2026-11-01']) {
    const before = await openAt(`${sunday} 09:14:59`)
    const after = await openAt(`${sunday} 09:15:00`)
    check(before === false && after === true,
      `${sunday}: the Sunday boundary is 09:15 WAT regardless of European clocks`)
  }
  /** And the same instant expressed in UTC must give the same answer. */
  const utcSame = (await t.query<{ o: boolean }>(
    `select transfer_window_open_at($1::timestamptz) o`,
    ['2026-11-02 23:30:00+00:00'])).rows[0].o
  check(utcSame === false,
    'Monday 23:30 UTC is Tuesday 00:30 in WAT, and so is SHUT -- the schedule is WAT, not the server clock',
    `got ${utcSame}`)

  rule('8. WHEN DOES IT NEXT OPEN, AND NEXT SHUT')
  /**
   * Rendered in WAT, which is the whole point of these functions and was
   * not the whole point of the first version of this test: a timestamptz
   * prints in the session's timezone, which here is UTC, so Tuesday 00:00
   * WAT came back as "2026-11-02 23:00:00+00" and three checks failed
   * against a correct answer. The schedule is WAT; so is the comparison.
   */
  const pair = async (iso: string) => {
    const r = await t.query<{ opens: string; closes: string }>(
      `select (transfer_window_opens_at($1::timestamptz) at time zone 'Africa/Lagos')::text opens,
              (transfer_window_closes_at($1::timestamptz) at time zone 'Africa/Lagos')::text closes`,
      [wat(iso)])
    return r.rows[0]
  }
  const tue = await pair('2026-11-03 10:00:00')
  check(tue.opens.startsWith('2026-11-05'),
    'on a Tuesday the next opening is THURSDAY, not Sunday -- the old message was wrong',
    tue.opens)
  const monNight = await pair('2026-11-02 23:00:00')
  check(monNight.closes.startsWith('2026-11-03 00:00'),
    'on Monday night the window shuts at Tuesday 00:00', monNight.closes)
  const thu = await pair('2026-11-05 19:00:00')
  check(thu.closes.startsWith('2026-11-05 22:00'),
    'inside the Thursday window it shuts at 22:00', thu.closes)
  const sat = await pair('2026-11-07 12:00:00')
  check(sat.opens.startsWith('2026-11-08'),
    'on a Saturday the next opening is Sunday morning', sat.opens)

  rule('9. NO OFFER OUTLIVES ITS WINDOW')
  /**
   * offer_dies_with_the_window (063) caps an offer's expiry at
   * transfer_window_closes_at(). With two windows that has to be the next
   * close of either, not the old "next Wednesday".
   */
  const capped = await t.query<{ ok: boolean }>(
    `select transfer_window_closes_at($1::timestamptz)
            <= ($1::timestamptz + interval '24 hours') ok`,
    [wat('2026-11-02 23:00:00')])
  check(capped.rows[0].ok === true,
    'a Monday-night offer is cut back to the close rather than running 24 hours')
  const sundayMorning = await t.query<{ full: boolean }>(
    `select transfer_window_closes_at($1::timestamptz)
            > ($1::timestamptz + interval '24 hours') full`,
    [wat('2026-11-01 10:00:00')])
  check(sundayMorning.rows[0].full === true,
    'while a Sunday-morning offer still gets its full twenty-four hours')

  rule('10. IT DOES NOT DISTURB THE ROLLOVER OR ANY OFFER ALREADY MADE')
  /**
   * The rollover gate is 21:00 UTC on the season's last Sunday, which is
   * 22:00 WAT. Under the old rule the window was open then (Sunday after
   * 09:15) and under the new one it still is -- the change shortens the
   * far end, from the close of Tuesday to the close of Monday, and leaves
   * Sunday night exactly as it was.
   */
  check(await openAt('2026-11-01 22:00:00') === true,
    'the window is open at the 22:00 WAT rollover gate, as it was before')
  check(await openAt('2026-11-01 21:00:00') === true,
    'and in the hour before it')

  /**
   * NO OFFER ALREADY MADE GETS A LONGER LIFE. The old close was the next
   * Wednesday 00:00 WAT; the new one is never later than that, so this
   * migration can only ever shorten a cap, never extend one. An offer
   * standing when it is applied keeps the expiry it was given.
   */
  const oldRule = `(date_trunc('day', ($1::timestamptz at time zone 'Africa/Lagos'))
     + make_interval(days => case ((3 - extract(isodow from ($1::timestamptz at time zone 'Africa/Lagos'))::int + 7) % 7)
                               when 0 then 7
                               else ((3 - extract(isodow from ($1::timestamptz at time zone 'Africa/Lagos'))::int + 7) % 7)
                             end)) at time zone 'Africa/Lagos'`
  /**
   * PROBED ONLY WHILE THE WINDOW IS OPEN, which is the only time an offer
   * can be inserted and therefore the only time the cap is applied --
   * make_offer and ai_offers_round both refuse first, and the trigger
   * fires on insert.
   *
   * The first version of this probed a Tuesday too and failed honestly:
   * with the window shut, the new "next close" is Thursday 22:00 while
   * the old rule said Wednesday 00:00, so the new one IS later. No offer
   * can be made at that moment, so nothing is extended -- but the check
   * was claiming something broader than the truth, and a check that
   * overclaims is worse than none.
   */
  const openProbes = ['2026-11-01 10:00:00', '2026-11-01 22:00:00', '2026-11-02 09:00:00',
                      '2026-11-02 23:30:00', '2026-11-05 18:30:00', '2026-11-05 21:30:00']
  let longer = 0
  for (const probe of openProbes) {
    check(await openAt(probe) === true, `  (probe ${probe} is inside a window)`)
    const r = await t.query<{ newer: boolean }>(
      `select transfer_window_closes_at($1::timestamptz) > ${oldRule} as newer`, [wat(probe)])
    if (r.rows[0].newer) longer++
  }
  check(longer === 0,
    'whenever an offer CAN be made, the new close is no later than the old -- none is extended',
    `${longer} of ${openProbes.length} later`)

  /**
   * And a player the rollover deletes takes his offers with him:
   * offers.player_id and offers.swap_player_id are both ON DELETE
   * CASCADE (042, 068), so a season turning over leaves no bid pointing
   * at a club that no longer exists. Nothing in this migration changes
   * that; it is asserted so a future change to the window cannot quietly
   * assume otherwise.
   */
  const cascades = await t.query<{ column_name: string; delete_rule: string }>(
    `select kcu.column_name, rc.delete_rule
       from information_schema.table_constraints tc
       join information_schema.key_column_usage kcu
         on kcu.constraint_name = tc.constraint_name
       join information_schema.referential_constraints rc
         on rc.constraint_name = tc.constraint_name
      where tc.table_name = 'offers' and tc.constraint_type = 'FOREIGN KEY'`)
  if (cascades.rows.length === 0) {
    say('  (no offers table in this fixture -- the cascade is asserted in the repo, 042 and 068)')
  } else {
    check(cascades.rows.every((r) => r.delete_rule === 'CASCADE' || r.delete_rule === 'SET NULL'),
      'every foreign key on offers clears itself when a player goes',
      cascades.rows.map((r) => `${r.column_name}:${r.delete_rule}`).join(' '))
  }

  rule('11. AN OFFER STANDING AT THE MOMENT THE WINDOW SHUTS')
  /**
   * offer_dies_with_the_window caps an offer at
   * least(now() + 24 hours, transfer_window_closes_at()). Ola's
   * requirement is that nothing expires beyond the CURRENT window's
   * actual close -- so at every instant inside a window, the cap must
   * land exactly on that window's end and not on the next one's.
   *
   * This is the fault the Thursday window left behind: the old closes_at
   * answered "next Wednesday", six days from a Thursday evening, so the
   * cap never bit and all 83 Thursday offers in production expire on
   * Friday.
   */
  const capAt = async (iso: string) => {
    const r = await t.query<{ cap: string; mins: string }>(
      `select (least($1::timestamptz + interval '24 hours',
                     transfer_window_closes_at($1::timestamptz))
               at time zone 'Africa/Lagos')::text cap,
              extract(epoch from (least($1::timestamptz + interval '24 hours',
                     transfer_window_closes_at($1::timestamptz)) - $1::timestamptz))::int / 60 mins`,
      [wat(iso)])
    return r.rows[0]
  }

  const lateMonday = await capAt('2026-11-02 23:50:00')
  check(lateMonday.cap.startsWith('2026-11-03 00:00'),
    'an offer made Monday 23:50 dies at Tuesday 00:00, ten minutes later',
    `${lateMonday.cap}, ${lateMonday.mins} minutes`)

  const lateThursday = await capAt('2026-11-05 21:50:00')
  check(lateThursday.cap.startsWith('2026-11-05 22:00'),
    'an offer made Thursday 21:50 dies at 22:00 -- not next Wednesday',
    `${lateThursday.cap}, ${lateThursday.mins} minutes`)

  const earlyThursday = await capAt('2026-11-05 18:01:00')
  check(earlyThursday.cap.startsWith('2026-11-05 22:00'),
    'and one made at 18:01 dies at 22:00 too, not 24 hours later on Friday',
    `${earlyThursday.cap}, ${earlyThursday.mins} minutes`)

  const sundayMorningCap = await capAt('2026-11-01 09:20:00')
  check(sundayMorningCap.cap.startsWith('2026-11-02 09:20'),
    'a Sunday-morning offer keeps its full 24 hours -- Tuesday 00:00 is further off',
    `${sundayMorningCap.cap}, ${sundayMorningCap.mins} minutes`)

  /** No cap, at any open instant, may land outside a window. */
  let beyond = 0
  for (const probe of openProbes) {
    const r = await t.query<{ open: boolean }>(
      `select transfer_window_open_at(
                least($1::timestamptz + interval '24 hours',
                      transfer_window_closes_at($1::timestamptz)) - interval '1 second') open`,
      [wat(probe)])
    if (!r.rows[0].open) beyond++
  }
  check(beyond === 0,
    'at every open instant, the cap lands inside the window it was made in',
    `${beyond} of ${openProbes.length} outside`)

  say(`\n${fail === 0 ? 'ALL PASS' : `${fail} FAILED`}`)
  await t.close()
  process.exit(fail ? 1 : 0)
})()
