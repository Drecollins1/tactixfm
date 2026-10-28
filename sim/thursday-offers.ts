/**
 * Tactix FM — when exactly did Thursday offers start, and what does that
 * say about the live transfer_window_open()?
 *
 *   npx --yes tsx sim/thursday-offers.ts
 *
 * READ ONLY.
 *
 * sim/ai-offers-window.ts found 83 offers created on a Thursday evening,
 * which migration 035 forbids: it has Sunday 09:15 to the end of Tuesday
 * and no Thursday at all. Two explanations, and they lead to opposite
 * actions:
 *
 *   (a) the live transfer_window_open() is NOT what 035 says -- somebody
 *       added Thursday by hand in the database, and the migration file is
 *       stale. Then migration 076 would be REWRITING a hand-made fix, and
 *       the "behaviour change" I flagged is no change at all.
 *
 *   (b) something inserts offers without asking the gate. Then redefining
 *       the gate will not move it, and 076 is incomplete.
 *
 * The dates separate them. A hand-edit happens on a day: if Thursday
 * offers appear from one Thursday onward and never before, that is a
 * change to the rule. If they are scattered through the season, it is a
 * leak.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

const say = (s = '') => console.log(s)
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** WAT is UTC+1, always. */
const watParts = (iso: string) => {
  const l = new Date(new Date(iso).getTime() + 60 * 60 * 1000)
  return {
    day: DAYS[l.getUTCDay()],
    date: l.toISOString().slice(0, 10),
    hhmm: `${String(l.getUTCHours()).padStart(2, '0')}:${String(l.getUTCMinutes()).padStart(2, '0')}`,
    minute: l.getUTCHours() * 60 + l.getUTCMinutes(),
  }
}

;(async () => {
  const { data, error } = await db
    .from('offers')
    .select('id, created_at')
    .order('created_at', { ascending: true })
    .limit(1000)
  if (error) { say(`could not read offers: ${error.message}`); process.exit(1) }
  const rows = (data ?? []) as { id: string; created_at: string }[]

  const thursdays = new Map<string, { n: number; first: string; last: string }>()
  const sundaysEarly: string[] = []
  const allDates = new Set<string>()

  for (const o of rows) {
    const p = watParts(o.created_at)
    allDates.add(p.date)
    if (p.day === 'Thu') {
      const e = thursdays.get(p.date) ?? { n: 0, first: p.hhmm, last: p.hhmm }
      e.n++
      if (p.hhmm < e.first) e.first = p.hhmm
      if (p.hhmm > e.last) e.last = p.hhmm
      thursdays.set(p.date, e)
    }
    if (p.day === 'Sun' && p.minute < 9 * 60 + 15) sundaysEarly.push(`${p.date} ${p.hhmm}`)
  }

  say(`${rows.length} offers, from ${rows[0]?.created_at.slice(0, 10)} to ` +
      `${rows[rows.length - 1]?.created_at.slice(0, 10)}\n`)

  say('EVERY THURSDAY THAT SAW AN OFFER (WAT):')
  if (thursdays.size === 0) say('  none')
  for (const [date, e] of [...thursdays.entries()].sort()) {
    say(`  ${date}   ${String(e.n).padStart(3)} offers   ${e.first} to ${e.last}`)
  }

  /** Which Thursdays fell inside the data's range but saw nothing? */
  const dates = [...allDates].sort()
  const firstDay = new Date(`${dates[0]}T12:00:00Z`)
  const lastDay = new Date(`${dates[dates.length - 1]}T12:00:00Z`)
  const quietThursdays: string[] = []
  for (let d = new Date(firstDay); d <= lastDay; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() !== 4) continue
    const iso = d.toISOString().slice(0, 10)
    if (!thursdays.has(iso)) quietThursdays.push(iso)
  }
  say(`\nTHURSDAYS IN RANGE WITH NO OFFER AT ALL: ${quietThursdays.join(', ') || 'none'}`)

  say(`\nSUNDAY OFFERS BEFORE 09:15, which BOTH rules forbid: ${sundaysEarly.length}`)
  for (const s of sundaysEarly.slice(0, 5)) say(`  ${s}`)

  say('\nREADING IT:')
  if (thursdays.size === 0) {
    say('  no Thursday activity -- 035 is what is live, and 076 adds Thursday.')
  } else if (quietThursdays.length > 0) {
    say(`  Thursday offers begin on ${[...thursdays.keys()].sort()[0]} and the earlier`)
    say('  Thursdays are empty. That is a RULE CHANGE on a date, not a leak:')
    say('  the live transfer_window_open() almost certainly already has')
    say('  Thursday 18:00-22:00, and migration 035 is stale.')
  } else {
    say('  Thursday offers throughout -- consistent with the live rule')
    say('  having had Thursday for as long as this data goes back.')
  }
  say('\n  Either way the live source must be read before 076 is applied.')
})()
