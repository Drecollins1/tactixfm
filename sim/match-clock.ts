/**
 * Tactix FM — the two clocks, checked without a browser.
 *
 *   npx --yes tsx sim/match-clock.ts
 *
 * No database, no network, no production anything. lib/matchClock.ts takes
 * the zone as an argument precisely so this can put Lagos, London on both
 * sides of its October change, Auckland, Honolulu, Kathmandu and a couple of
 * nonsense inputs through the real functions.
 *
 * Ola, chat 88: "Test the UK daylight-saving change, Nigerian time, and
 * other time zones."
 */

import {
  WAT_ZONE, watTime, watWhen, clocksFor, kickoffText, showsTwoClocks, offsetNote,
  sharedOffsetNote,
} from '../lib/matchClock'
import { rolloverGate } from '../lib/seasonGate'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  -- got ' + got}`)
  if (!cond) fail++
}
const eq = (name: string, actual: string, want: string) =>
  ok(`${name} -> "${want}"`, actual === want, `"${actual}"`)

// Ola's two real fixtures from the last day of Season 10
const R37 = '2026-10-25T07:00:00Z'   // 08:00 WAT
const R38 = '2026-10-25T13:00:00Z'   // 14:00 WAT
// the same slot the Saturday before, while Britain was still on BST
const R31 = '2026-10-24T09:00:00Z'   // 10:00 WAT

say('ONE SCHEDULE, TWO CLOCKS')
say('Pure functions. No database, no browser, no production reads.')

// ------------------------------------------------------------------ 1
rule('1. THE NIGERIAN CLOCK IS UNCHANGED')
{
  eq('round 38 in WAT', watWhen(R38), 'Sun 25 Oct, 14:00')
  eq('round 37 in WAT', watWhen(R37), 'Sun 25 Oct, 08:00')
  eq('just the time', watTime(R38), '14:00')
  eq('a manager in Lagos sees one clock', kickoffText(R38, WAT_ZONE), '14:00 WAT')
  ok('and is never shown a second one', showsTwoClocks(R38, WAT_ZONE) === false)
  eq('with the date, as Club Home shows it',
    kickoffText(R38, WAT_ZONE, { withDay: true }), 'Sun 25 Oct, 14:00 WAT')
}

// ------------------------------------------------------------------ 2
rule('2. THE UK CHANGE, WHICH IS WHAT STARTED THIS')
{
  const LON = 'Europe/London'
  say('      Britain went back to GMT at 02:00 BST on 25 October 2026.')
  say('      Before it, BST was UTC+1 -- the same as WAT -- so the Nigerian')
  say('      time on screen happened to be his time too.')
  eq('Sat 24 Oct, still BST', kickoffText(R31, LON), '10:00 WAT')
  ok('so no second clock the day before', showsTwoClocks(R31, LON) === false)
  say('      and after it:')
  eq('round 37, now GMT', kickoffText(R37, LON), '08:00 WAT · 07:00 your time')
  eq('round 38, now GMT', kickoffText(R38, LON), '14:00 WAT · 13:00 your time')
  ok('which is exactly the hour Ola lost', clocksFor(R37, LON).localTime === '07:00')
  ok('same calendar day, so no date is added', clocksFor(R37, LON).localDay === null)
}

// ------------------------------------------------------------------ 3
rule('3. AND BACK AGAIN IN THE SPRING')
{
  const LON = 'Europe/London'
  // Britain returns to BST at 01:00 UTC on 28 March 2027
  const before = '2027-03-27T13:00:00Z'   // 14:00 WAT, 13:00 GMT
  const after = '2027-03-29T13:00:00Z'    // 14:00 WAT, 14:00 BST
  eq('27 March, still GMT', kickoffText(before, LON), '14:00 WAT · 13:00 your time')
  eq('29 March, BST again', kickoffText(after, LON), '14:00 WAT')
  ok('the second clock puts itself away', showsTwoClocks(after, LON) === false)
  say('      so this corrects itself in March without anyone touching it')
}

// ------------------------------------------------------------------ 4
rule('4. WHEN THE CONVERSION CHANGES THE DAY')
{
  // a 00:30 WAT kick-off is the previous night in London
  const lateNight = '2026-10-25T23:30:00Z'      // 00:30 WAT on the 26th
  const c = clocksFor(lateNight, 'Europe/London')
  say(`      ${watWhen(lateNight)} WAT  ->  ${c.localDay}, ${c.localTime} in London`)
  ok('the local date is carried', c.localDay === 'Sun 25 Oct', String(c.localDay))
  eq('and printed', kickoffText(lateNight, 'Europe/London'),
    '00:30 WAT · Sun 25 Oct, 23:30 your time')

  // Auckland is thirteen hours ahead: an afternoon kick-off is tomorrow
  const akl = clocksFor(R38, 'Pacific/Auckland')
  say(`      ${watWhen(R38)} WAT  ->  ${akl.localDay}, ${akl.localTime} in Auckland`)
  ok('next day in Auckland', akl.localDay === 'Mon 26 Oct', String(akl.localDay))
  eq('and printed', kickoffText(R38, 'Pacific/Auckland'),
    '14:00 WAT · Mon 26 Oct, 02:00 your time')

  // Honolulu is ten behind: a morning kick-off was yesterday evening
  const hnl = clocksFor(R37, 'Pacific/Honolulu')
  say(`      ${watWhen(R37)} WAT  ->  ${hnl.localDay}, ${hnl.localTime} in Honolulu`)
  ok('previous day in Honolulu', hnl.localDay === 'Sat 24 Oct', String(hnl.localDay))
}

// ------------------------------------------------------------------ 5
rule('5. OTHER ZONES, INCLUDING THE AWKWARD ONES')
{
  const rows: [string, string, string][] = [
    ['Africa/Lagos', R38, '14:00 WAT'],
    ['Europe/London', R38, '14:00 WAT · 13:00 your time'],
    ['Europe/Paris', R38, '14:00 WAT'],
    ['America/New_York', R38, '14:00 WAT · 09:00 your time'],
    ['Asia/Kolkata', R38, '14:00 WAT · 18:30 your time'],
    ['Asia/Kathmandu', R38, '14:00 WAT · 18:45 your time'],
    ['UTC', R38, '14:00 WAT · 13:00 your time'],
  ]
  for (const [zone, iso, want] of rows) {
    eq(zone.padEnd(18), kickoffText(iso, zone), want)
  }
  say('      Paris is on UTC+1 in winter, the same as WAT, so it reads the')
  say('      same digits and is NOT shown twice. The rule is the time on')
  say('      screen, not the name of the zone.')
  ok('half-hour and quarter-hour offsets survive',
    clocksFor(R38, 'Asia/Kathmandu').localTime === '18:45')
}

// ------------------------------------------------------------------ 6
rule('6. NOTHING KNOWN, AND NOTHING SENSIBLE')
{
  eq('zone not read yet (first paint)', kickoffText(R38, null), '14:00 WAT')
  ok('and no second clock is promised', showsTwoClocks(R38, null) === false)

  let threw = false
  let out = ''
  try { out = kickoffText(R38, 'Mars/Olympus_Mons') } catch { threw = true }
  ok('an unknown zone does not throw', threw === false)
  eq('it falls back to WAT alone', out, '14:00 WAT')

  try { out = kickoffText('not a date', 'Europe/London') } catch { threw = true }
  ok('a nonsense instant does not throw either', threw === false)
  eq('and prints nothing rather than "Invalid Date"', out, '')

  eq('an empty zone name is treated as unknown', kickoffText(R38, ''), '14:00 WAT')
}

// ------------------------------------------------------------------ 7
rule('7. EVERY NIGERIAN MANAGER SEES WHAT THEY SAW BEFORE')
{
  // the canonical clock must be byte for byte what the pages print today
  const today = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short',
    hour: '2-digit', minute: '2-digit', hour12: false,
  })
  let same = 0
  const base = Date.UTC(2026, 9, 25, 0, 0, 0)
  for (let h = 0; h < 24 * 14; h++) {
    const iso = new Date(base + h * 3600_000).toISOString()
    const mine = watWhen(iso).replace(', ', ' ')
    const theirs = today.format(new Date(iso)).replace(', ', ' ').replace(/,/g, '')
    if (mine.replace(/,/g, '') === theirs) same++
  }
  ok('336 hours across a fortnight all format identically', same === 336, `${same}/336`)
  ok('a Lagos viewer is never given a second clock, at any hour',
    Array.from({ length: 24 }, (_, h) =>
      showsTwoClocks(new Date(base + h * 3600_000).toISOString(), WAT_ZONE)).every((x) => x === false))
}

// ------------------------------------------------------------------ 8
rule('8. THE OFFSET NOTE, for the lists too tight for two clocks')
{
  eq('Lagos has nothing to say', String(offsetNote(R38, WAT_ZONE)), 'null')
  eq('London in winter', String(offsetNote(R38, 'Europe/London')), '1 hour behind')
  eq('London in summer', String(offsetNote('2027-06-01T13:00:00Z', 'Europe/London')), 'null')
  eq('New York', String(offsetNote(R38, 'America/New_York')), '5 hours behind')
  eq('Kolkata', String(offsetNote(R38, 'Asia/Kolkata')), '4 hours 30 minutes ahead')
  eq('Kathmandu', String(offsetNote(R38, 'Asia/Kathmandu')), '4 hours 45 minutes ahead')
  eq('Auckland', String(offsetNote(R38, 'Pacific/Auckland')), '12 hours ahead')
  eq('zone unknown', String(offsetNote(R38, null)), 'null')
  eq('zone nonsense', String(offsetNote(R38, 'Mars/Olympus_Mons')), 'null')

  say('      the awkward one: an offset measured across a month boundary')
  // 31 Oct 23:00 WAT is 1 November in Auckland -- different day AND month
  eq('month end, Auckland',
    String(offsetNote('2026-10-31T22:00:00Z', 'Pacific/Auckland')), '12 hours ahead')
  eq('month end, Honolulu',
    String(offsetNote('2026-11-01T02:00:00Z', 'Pacific/Honolulu')), '11 hours behind')
  // Auckland is UTC+13 in January and Lagos UTC+1, so the gap is 12, not 13
  eq('year end, Auckland (crosses into 2027 there),',
    String(offsetNote('2026-12-31T22:00:00Z', 'Pacific/Auckland')), '12 hours ahead')
}

// ------------------------------------------------------------------ 9
rule('9. AN INSTANT IS AN INSTANT, HOWEVER THE CALLER HOLDS IT')
{
  // the friendlies screen holds its reopening time as epoch milliseconds
  const ms = Date.parse(R38)
  eq('from an ISO string', kickoffText(R38, 'Europe/London'), '14:00 WAT · 13:00 your time')
  eq('from epoch milliseconds', kickoffText(ms, 'Europe/London'), '14:00 WAT · 13:00 your time')
  eq('from a Date', kickoffText(new Date(ms), 'Europe/London'), '14:00 WAT · 13:00 your time')
  ok('all three agree exactly',
    kickoffText(R38, 'Europe/London') === kickoffText(ms, 'Europe/London') &&
    kickoffText(ms, 'Europe/London') === kickoffText(new Date(ms), 'Europe/London'))
  eq('and a nonsense number is still safe', kickoffText(Number.NaN, 'Europe/London'), '')
}

// ------------------------------------------------------------------ 10
rule('10. A HISTORICAL FIXTURE IS CONVERTED AT ITS OWN DATE')
{
  const LON = 'Europe/London'
  say('      Ola, chat 88: "make sure the offset shown for historical')
  say('      fixtures is based on the fixture\'s actual date, not today\'s."')
  say('      His Season 10 list holds both: BST until round 36, GMT after.')

  // the same WAT hour, a day apart, either side of the change
  eq('round 35, 18:00 WAT on BST Saturday', kickoffText('2026-10-24T17:00:00Z', LON), '18:00 WAT')
  eq('round 38, 14:00 WAT on GMT Sunday',
    kickoffText('2026-10-25T13:00:00Z', LON), '14:00 WAT · 13:00 your time')
  ok('an October fixture is NOT given November\'s offset',
    offsetNote('2026-10-20T09:00:00Z', LON) === null, String(offsetNote('2026-10-20T09:00:00Z', LON)))
  ok('and a November one IS given its own',
    offsetNote('2026-11-20T09:00:00Z', LON) === '1 hour behind')

  // a whole season's worth, converted one by one
  const season = Array.from({ length: 7 }, (_, d) =>
    new Date(Date.UTC(2026, 9, 19 + d, 13, 0, 0)).toISOString())
  const notes = season.map((iso) => offsetNote(iso, LON))
  say(`      19-25 Oct, 14:00 WAT each day: ${notes.map((n) => n ?? 'level').join(' | ')}`)
  ok('the first six are level with WAT', notes.slice(0, 6).every((n) => n === null))
  ok('and only the 25th is an hour behind', notes[6] === '1 hour behind')
}

// ------------------------------------------------------------------ 11
rule('11. A HEADING OVER MIXED ROWS MUST NOT CLAIM ONE CONVERSION')
{
  const LON = 'Europe/London'
  const bst = ['2026-10-24T09:00:00Z', '2026-10-24T11:00:00Z', '2026-10-24T13:00:00Z']
  const gmt = ['2026-10-25T07:00:00Z', '2026-10-25T13:00:00Z']

  eq('a round wholly on BST says nothing (it is level)',
    String(sharedOffsetNote(bst, LON)), 'null')
  eq('a round wholly on GMT gives the one true answer',
    String(sharedOffsetNote(gmt, LON)), '1 hour behind')
  eq('a list straddling the change refuses to pick one',
    String(sharedOffsetNote([...bst, ...gmt], LON)), 'null')
  say('      -> the heading prints "Times WAT" alone, and each row still')
  say('         carries its own correctly converted time')

  eq('a Nigerian manager is never given a conversion',
    String(sharedOffsetNote([...bst, ...gmt], WAT_ZONE)), 'null')
  eq('nor is one whose zone is not known yet',
    String(sharedOffsetNote(gmt, null)), 'null')
  eq('an empty list says nothing', String(sharedOffsetNote([], LON)), 'null')
  eq('a single-match list is still answered',
    String(sharedOffsetNote(['2026-10-25T13:00:00Z'], LON)), '1 hour behind')

  // a zone with no change at all agrees across any span
  eq('Kolkata never changes, so a mixed span still agrees',
    String(sharedOffsetNote([...bst, ...gmt], 'Asia/Kolkata')), '4 hours 30 minutes ahead')
  say('      ...so refusing is about the ROWS disagreeing, not the dates')
}

// ------------------------------------------------------------------ 12
rule('12. THE SEASON ROLLOVER, IN WHATEVER CLOCK THE MANAGER KEEPS')
{
  say('      Ola, chat 88: "a UK manager should see: Season rollover:')
  say('      Sunday, 22:00 WAT · 21:00 your time."')
  say('      The moment comes from rolloverGate() -- the SAME function')
  say('      /api/rollover gates on -- so the screen cannot drift from the')
  say('      scheduler. Nothing here restates the rule.')

  // Season 10 ends 23:59 UTC on Sunday 25 October 2026
  const s10 = new Date(rolloverGate('2026-10-25T23:59:00+00:00')).toISOString()
  eq('the gate instant', s10, '2026-10-25T21:00:00.000Z')
  eq('in Nigeria it is 22:00, as the rule says',
    kickoffText(s10, WAT_ZONE, { withDay: true }), 'Sun 25 Oct, 22:00 WAT')
  eq('and for Ola today, on GMT',
    kickoffText(s10, 'Europe/London', { withDay: true }),
    'Sun 25 Oct, 22:00 WAT · 21:00 your time')
  ok('which is the 9pm he asked about',
    clocksFor(s10, 'Europe/London').localTime === '21:00')

  say('      the week before, while Britain was still on BST:')
  const s9 = new Date(rolloverGate('2026-10-18T23:59:00+00:00')).toISOString()
  eq('the gate instant', s9, '2026-10-18T21:00:00.000Z')
  eq('22:00 on both clocks, so only one is shown',
    kickoffText(s9, 'Europe/London', { withDay: true }), 'Sun 18 Oct, 22:00 WAT')
  say('      -> the line corrects itself across the change with no edit')

  say('      and a season ending in high summer:')
  const jul = new Date(rolloverGate('2027-07-04T23:59:00+00:00')).toISOString()
  eq('still 22:00 WAT', kickoffText(jul, WAT_ZONE, { withDay: true }), 'Sun 4 Jul, 22:00 WAT')
  eq('and 22:00 in Britain too, on BST',
    kickoffText(jul, 'Europe/London', { withDay: true }), 'Sun 4 Jul, 22:00 WAT')

  say('      where 22:00 WAT is already tomorrow:')
  eq('Auckland', kickoffText(s10, 'Pacific/Auckland', { withDay: true }),
    'Sun 25 Oct, 22:00 WAT · Mon 26 Oct, 10:00 your time')
  eq('Kolkata', kickoffText(s10, 'Asia/Kolkata', { withDay: true }),
    'Sun 25 Oct, 22:00 WAT · Mon 26 Oct, 02:30 your time')
  say('      -> the local DATE is carried, or "10:00 your time" would read')
  say('         as Sunday morning and be a day out')

  say('      and where it is still the same day, earlier:')
  eq('New York', kickoffText(s10, 'America/New_York', { withDay: true }),
    'Sun 25 Oct, 22:00 WAT · 17:00 your time')
  eq('Honolulu', kickoffText(s10, 'Pacific/Honolulu', { withDay: true }),
    'Sun 25 Oct, 22:00 WAT · 11:00 your time')

  ok('the gate is always 21:00 UTC, whatever the season',
    ['2026-10-25', '2026-10-18', '2027-03-28', '2027-07-04', '2026-12-27'].every(
      (d) => new Date(rolloverGate(`${d}T23:59:00+00:00`)).toISOString().endsWith('T21:00:00.000Z')))
  say('      (WAT has no daylight saving, so 22:00 WAT is one fixed instant;')
  say('       it is the OTHER clock that moves, which is the whole point)')

  eq('before the zone is read, WAT alone',
    kickoffText(s10, null, { withDay: true }), 'Sun 25 Oct, 22:00 WAT')
  eq('no active season means no line at all', kickoffText('', 'Europe/London'), '')
}

say()
say(fail === 0 ? 'Every check passed.' : `${fail} check(s) failed.`)
process.exit(fail === 0 ? 0 : 1)
