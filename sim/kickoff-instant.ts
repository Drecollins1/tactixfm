/**
 * Tactix FM — what instant is Ola's next fixture actually stored at?
 *
 *   npx --yes tsx sim/kickoff-instant.ts
 *
 * READ-ONLY. One select on `matches`, one on `clubs`, nothing written.
 *
 * Ola, chat 91, Thursday 29 October: his phone read 09:18 UK, Club Home
 * showed 12:00, and the countdown said 1h 42m -- which puts kick-off at
 * 11:00 on his clock, not 12:00. His reading was that the schedule is right
 * and the LABEL is missing. This checks that before a line of display code
 * is touched, because the two faults need opposite repairs: a wrong
 * timestamp would need the fixture moved, a missing label needs only words.
 *
 * The test is arithmetic, not opinion:
 *
 *   stored instant + 1h  == the Nigerian wall clock the app prints
 *   stored instant       == the moment the countdown is counting to
 *   stored instant in London on 29 Oct 2026 (GMT, UTC+0) == what his phone says
 *
 * If all three hold, nothing is mis-scheduled and the only defect is that
 * "12:00" never said whose twelve o'clock it was.
 */

import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }

/** The same two formatters the pages use, so this measures what he sees. */
const inZone = (iso: string, zone: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, weekday: 'short', day: 'numeric', month: 'short',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(iso))

const offsetMinutes = (iso: string, zone: string) => {
  const at = new Date(iso)
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at)
  const g = (t: string) => Number(p.find((x) => x.type === t)?.value)
  return Math.round(
    (Date.UTC(g('year'), g('month') - 1, g('day'), g('hour') % 24, g('minute'), g('second'))
      - at.getTime()) / 60000,
  )
}

;(async () => {
  say('WHAT IS ACTUALLY STORED')
  say('Read-only. Two selects, no writes, no RPC, no rollover anything.')

  const { data: club, error: clubErr } = await db
    .from('clubs')
    .select('id, name')
    .ilike('name', '%Newbreed%')
    .maybeSingle()
  if (clubErr) throw clubErr
  if (!club) throw new Error('No club matching Newbreed -- cannot continue.')

  rule(`1. THE CLUB: ${club.name}`)
  say(`   id ${club.id}`)

  const { data: rows, error: mErr } = await db
    .from('matches')
    .select('id, match_date, round, status, home_club_id, away_club_id, is_friendly')
    .or(`home_club_id.eq.${club.id},away_club_id.eq.${club.id}`)
    // the ones still to come -- the fixture Ola is looking at is ahead of
    // him, not behind, and an ascending window from yesterday fills up with
    // matches already played before it reaches today's
    .gte('match_date', new Date(Date.now() - 2 * 3600_000).toISOString())
    .order('match_date', { ascending: true })
    .limit(6)
  if (mErr) throw mErr

  rule('2. THE NEXT FIXTURES, AS STORED')
  if (!rows || rows.length === 0) {
    say('   none in the next window.')
    return
  }
  for (const m of rows) {
    const iso = m.match_date as string
    say()
    say(`   round ${m.round ?? '-'}${m.is_friendly ? ' (friendly)' : ''}  status ${m.status}`)
    say(`   stored (UTC)      ${new Date(iso).toISOString()}`)
    say(`   epoch ms          ${new Date(iso).getTime()}`)
    say(`   Africa/Lagos      ${inZone(iso, 'Africa/Lagos')}   offset ${offsetMinutes(iso, 'Africa/Lagos')} min`)
    say(`   Europe/London     ${inZone(iso, 'Europe/London')}   offset ${offsetMinutes(iso, 'Europe/London')} min`)
    const mins = Math.round((new Date(iso).getTime() - Date.now()) / 60000)
    const h = Math.floor(Math.abs(mins) / 60), mm = Math.abs(mins) % 60
    say(`   countdown now     ${mins < 0 ? '-' : ''}${h}h ${mm}m  (from this machine's clock)`)
  }

  rule('3. THE DIAGNOSIS')
  const first = rows[0].match_date as string
  const lagos = offsetMinutes(first, 'Africa/Lagos')
  const london = offsetMinutes(first, 'Europe/London')
  say(`   Lagos is UTC${lagos >= 0 ? '+' : ''}${lagos / 60}, London is UTC${london >= 0 ? '+' : ''}${london / 60}`)
  say(`   difference        ${(lagos - london) / 60} hour(s)`)
  say()
  say('   A bare "12:00" on screen with a countdown to 11:00 on a British')
  say('   clock is exactly this difference, and nothing else. The instant')
  say('   is one instant; two clocks name it differently; only one of them')
  say('   is printed, and it is not labelled.')
})().catch((e) => { console.error(e); process.exit(1) })
