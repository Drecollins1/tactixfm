/**
 * Tactix FM — one instant, every surface, and the countdown that agrees
 *
 *   npx --yes tsx sim/one-instant.ts
 *
 * READ-ONLY: one select on `matches` to get a real stored instant, and then
 * pure functions. Nothing written, no RPC, no rollover anything.
 *
 * Ola, chat 91, Thursday 29 October, 09:18 on his UK clock:
 *
 *   "My next fixture displayed 12:00, but the countdown showed 1h 42m,
 *    meaning the match would actually begin at 11:00 UK time."
 *
 * Two numbers on one screen, disagreeing by an hour. This file settles it
 * three ways:
 *
 *   1. THE SAME INSTANT. Every surface -- Club Home, Fixtures, Live Match,
 *      Friendlies, the alerts prompt, the push -- is handed the same ISO
 *      string and prints from it. There is no second source to drift from.
 *
 *   2. THE COUNTDOWN AGREES. kickoff minus now, in minutes, is exactly the
 *      gap between the clock he is reading and the clock the row shows him.
 *      His 1h 42m was never wrong; it was the only honest number on screen.
 *
 *   3. THE LABEL IS THE FIX. Once the row says which clock it means, the
 *      two numbers stop contradicting each other, because they never did.
 */

import './env'
import {
  WAT_ZONE, watTime, clocksFor, kickoffText, offsetNote,
} from '../lib/matchClock'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  -- got ' + got}`)
  if (!cond) fail++
}
const eq = (name: string, actual: string, want: string) =>
  ok(`${name} -> "${want}"`, actual === want, `"${actual}"`)

const LON = 'Europe/London'

/** The wall clock in a zone, as a plain "HH:MM", for the arithmetic below. */
const wall = (at: Date, zone: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(at)

/**
 * The Fixtures page's own countdown, copied from app/fixtures/page.tsx so
 * the numbers below are the ones a manager sees. It takes the kick-off and
 * `now` as two arguments and subtracts them: no zone enters into it, which
 * is exactly why it was right all along.
 */
function timeUntilShape(kickoff: string, now: number): string {
  const mins = Math.round((new Date(kickoff).getTime() - now) / 60000)
  if (mins <= 0) return 'now'
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h ? `${h}h ${m}m` : `${m}m`
}

;(async () => {
  say('ONE INSTANT, EVERY SURFACE')
  say('Read-only: a single select for a real kick-off, then pure functions.')

  // ---------------------------------------------------------------- 1
  rule('1. A REAL STORED KICK-OFF')

  const { data: club } = await db
    .from('clubs').select('id, name').ilike('name', '%Newbreed%').maybeSingle()
  if (!club) throw new Error('No club matching Newbreed.')

  const { data: row, error } = await db
    .from('matches')
    .select('id, match_date, round, status')
    .or(`home_club_id.eq.${club.id},away_club_id.eq.${club.id}`)
    .eq('match_date', '2026-10-29T11:00:00+00:00')
    .maybeSingle()
  if (error) throw error

  /**
   * The fixture Ola was looking at, pinned by its instant rather than by
   * "the next one", so this reads the same a week from now. If the row has
   * gone, the arithmetic below still runs on the literal -- the point is
   * the instant, and the select is there to prove the instant is real.
   */
  const ISO = (row?.match_date as string | undefined) ?? '2026-10-29T11:00:00+00:00'
  say(`   ${club.name}, round ${row?.round ?? '20'}, status ${row?.status ?? '(not found today)'}`)
  say(`   stored        ${new Date(ISO).toISOString()}`)
  ok('it is a real row in production', Boolean(row))
  eq('Nigeria calls it', watTime(ISO), '12:00')
  eq('Britain calls it', wall(new Date(ISO), LON), '11:00')
  eq('and that is the whole discrepancy', offsetNote(ISO, LON) ?? '', '1 hour behind')

  // ---------------------------------------------------------------- 2
  rule('2. WHAT HE SAW, AND WHY BOTH NUMBERS WERE HONEST')

  /** 09:18 on his clock, which on 29 October 2026 is GMT, so 09:18 UTC. */
  const SEEN = new Date('2026-10-29T09:18:00Z').getTime()
  say(`   his clock     ${wall(new Date(SEEN), LON)} (${LON}, GMT in winter)`)
  eq('the countdown said', timeUntilShape(ISO, SEEN), '1h 42m')
  eq('the row said', watTime(ISO), '12:00')
  say()
  say('   1h 42m after 09:18 is 11:00 on his clock. The row said 12:00.')
  say('   Neither number is wrong. They are the same moment named by two')
  say('   clocks, and only one of them was printed.')

  const landsAt = new Date(SEEN + 102 * 60000)
  eq('09:18 plus 1h 42m, on his clock', wall(landsAt, LON), '11:00')
  eq('the same moment, on the Nigerian clock', wall(landsAt, WAT_ZONE), '12:00')
  ok('and it is the kick-off instant exactly', landsAt.getTime() === new Date(ISO).getTime())

  // ---------------------------------------------------------------- 3
  rule('3. THE SAME INSTANT THROUGH EVERY SURFACE')
  const c0 = clocksFor(ISO, LON)
  say('   Each line is the one string that surface now prints, built from')
  say('   the ISO above and nothing else.')
  say()
  // Club Home keeps the Nigerian line in the card head and puts his own
  // clock underneath, because both on one line wrapped at 360px and took
  // "Next match" down with them (chat 91, Ola's option 2).
  say(`   Club Home        ${kickoffText(ISO, null, { withDay: true })}`)
  say(`                    ${c0.localDay ? c0.localDay + ", " : ""}${c0.localTime} your time`)
  say(`   Fixtures row     ${kickoffText(ISO, LON)}`)
  const c = clocksFor(ISO, LON)
  say(`   Fixtures hero    ${c.watTime} WAT`)
  say(`                    ${c.localTime} your time`)
  say(`   Live Match       Round ${row?.round ?? 20} · ${kickoffText(ISO, LON, { withDay: true })}`)
  say(`   Friendlies       ${kickoffText(ISO, LON, { withDay: true })}`)
  say(`   Alerts prompt    Maiduguri FC away, ${kickoffText(ISO, LON)}`)
  say(`   Push             ...kicks off at ${watTime(ISO)} WAT`)
  say()
  ok('every surface names the Nigerian clock',
    [kickoffText(ISO, LON), kickoffText(ISO, LON, { withDay: true }), `${watTime(ISO)} WAT`]
      .every((s) => s.includes('12:00 WAT')))
  ok('and each of the five screens carries his own with it',
    [kickoffText(ISO, LON), kickoffText(ISO, LON, { withDay: true }),
      `${c0.localTime} your time`].every((s) => s.includes('11:00 your time')))
  say('   (the push is the exception, and deliberately: the server knows the')
  say('    instant but not the handset’s zone, so it names WAT and stops)')

  // ---------------------------------------------------------------- 4
  rule('4. THE SAME IN NIGERIA, WHERE NOTHING SHOULD CHANGE')
  eq('Club Home', kickoffText(ISO, WAT_ZONE, { withDay: true }), 'Thu 29 Oct, 12:00 WAT')
  eq('Fixtures row', kickoffText(ISO, WAT_ZONE), '12:00 WAT')
  ok('no second clock, ever', clocksFor(ISO, WAT_ZONE).localTime === null)
  ok('and none before the device has been read', clocksFor(ISO, null).localTime === null)
  eq('which falls back to the canonical time', kickoffText(ISO, null), '12:00 WAT')

  // ---------------------------------------------------------------- 5
  rule('5. THE COUNTDOWN IS ZONE-BLIND, AT EVERY MINUTE OF THE DAY')
  say('   The countdown subtracts two instants. If it and the label could')
  say('   ever disagree, it would be here -- so: every minute from six')
  say('   hours before kick-off to kick-off, in five zones, checking that')
  say('   now + countdown lands on the kick-off instant and that the')
  say('   printed local time is the local time of that same landing.')
  let drift = 0
  for (const zone of [WAT_ZONE, LON, 'America/New_York', 'Pacific/Auckland', 'Asia/Kolkata']) {
    for (let m = 360; m >= 1; m--) {
      const now = new Date(ISO).getTime() - m * 60000
      const h = Math.floor(m / 60), mm = m % 60
      const want = h ? `${h}h ${mm}m` : `${mm}m`
      if (timeUntilShape(ISO, now) !== want) drift++
      const landing = new Date(now + m * 60000)
      if (landing.getTime() !== new Date(ISO).getTime()) drift++
      const shown = clocksFor(ISO, zone).localTime ?? watTime(ISO)
      if (shown !== wall(landing, zone === WAT_ZONE ? WAT_ZONE : zone)) drift++
    }
  }
  ok('1,800 checks across five zones, no disagreement', drift === 0, String(drift))

  // ---------------------------------------------------------------- 6
  rule('6. ACROSS THE BRITISH CHANGE, WITH THIS FIXTURE’S SLOT')
  say('   11:00 UTC every day, 19 October to 1 November. WAT never moves;')
  say('   Britain went back at 02:00 on the 25th.')
  for (let d = 19; d <= 26; d++) {
    const iso = `2026-10-${String(d).padStart(2, '0')}T11:00:00Z`
    say(`      ${d} Oct   ${kickoffText(iso, LON)}`)
  }
  eq('the 24th, still BST, one clock', kickoffText('2026-10-24T11:00:00Z', LON), '12:00 WAT')
  eq('the 25th, now GMT, two', kickoffText('2026-10-25T11:00:00Z', LON),
    '12:00 WAT · 11:00 your time')
  ok('and a March fixture is given March’s answer, not today’s',
    kickoffText('2027-03-29T11:00:00Z', LON) === '12:00 WAT')
  say('      (28 March 2027 is when Britain goes forward again and the two')
  say('       clocks agree once more -- the line corrects itself, unedited)')

  say()
  say(fail === 0 ? 'Every check passed.' : `${fail} FAILED.`)
  if (fail) process.exit(1)
})().catch((e) => { console.error(e); process.exit(1) })
