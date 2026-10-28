/**
 * Tactix FM — do the computer clubs actually obey the window?
 *
 *   npx --yes tsx sim/ai-offers-window.ts
 *
 * READ ONLY against production.
 *
 * WHY. ai_offers_round is hand-made in the database and NOT in this
 * repository (migration 071 says so). My audit claimed it gates on
 * transfer_window_open(), and the evidence was two migration COMMENTS:
 *
 *   063: "ai_offers_round on the minute cron. So nothing arrived out of
 *         window."
 *   065: "make_offer and ai_offers_round both refuse before they insert"
 *
 * Comments are what someone believed when they wrote them. The offers
 * table is what actually happened: every row carries created_at, and the
 * window has been Sunday 09:15 to the end of Tuesday (WAT) since 035. If
 * the computer clubs ever bid outside that, there is a row here saying so
 * -- and the claim that redefining one function moves them too is wrong.
 *
 * This proves behaviour, not source. A clean result means no offer has
 * ever been created out of window; it cannot prove the gate is the
 * reason. The source itself is one SQL-editor query away and worth
 * asking for before deployment.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

const say = (s = '') => console.log(s)

/** Was the OLD rule (035) open at this instant? Sun 09:15 -> end of Tue. */
function oldWindowOpen(at: Date): boolean {
  const l = new Date(at.getTime() + 60 * 60 * 1000) // WAT = UTC+1
  const dow = l.getUTCDay() // 0 Sun .. 6 Sat
  const minute = l.getUTCHours() * 60 + l.getUTCMinutes()
  if (dow === 0) return minute >= 9 * 60 + 15
  return dow === 1 || dow === 2
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const inWat = (at: Date) => {
  const l = new Date(at.getTime() + 60 * 60 * 1000)
  return `${DAYS[l.getUTCDay()]} ${String(l.getUTCHours()).padStart(2, '0')}:` +
         `${String(l.getUTCMinutes()).padStart(2, '0')}`
}

;(async () => {
  const { data, error } = await db
    .from('offers')
    .select('id, created_at, from_club_id, to_club_id, status')
    .order('created_at', { ascending: false })
    .limit(1000)
  if (error) {
    say(`could not read offers: ${error.code ?? ''} ${error.message}`)
    process.exit(1)
  }

  const rows = (data ?? []) as { id: string; created_at: string }[]
  say(`${rows.length} offers read (newest first)\n`)
  if (rows.length === 0) {
    say('no offers in the table, so nothing to conclude')
    process.exit(0)
  }

  const outside: { id: string; created_at: string }[] = []
  const byDay = new Map<string, number>()
  for (const o of rows) {
    const at = new Date(o.created_at)
    const l = new Date(at.getTime() + 60 * 60 * 1000)
    const day = DAYS[l.getUTCDay()]
    byDay.set(day, (byDay.get(day) ?? 0) + 1)
    if (!oldWindowOpen(at)) outside.push(o)
  }

  say('WHEN OFFERS WERE CREATED, by WAT weekday:')
  for (const day of DAYS) {
    const n = byDay.get(day) ?? 0
    say(`  ${day}  ${'#'.repeat(Math.min(n, 60))}${n ? ` ${n}` : ' 0'}`)
  }

  say(`\noldest read: ${inWat(new Date(rows[rows.length - 1].created_at))}` +
      `  (${rows[rows.length - 1].created_at.slice(0, 16)})`)
  say(`newest read: ${inWat(new Date(rows[0].created_at))}` +
      `  (${rows[0].created_at.slice(0, 16)})`)

  say(`\nOUTSIDE the window as 035 defined it: ${outside.length}`)
  for (const o of outside.slice(0, 10)) {
    say(`  ${o.id.slice(0, 8)}  ${inWat(new Date(o.created_at))}  ${o.created_at.slice(0, 16)}`)
  }
  if (outside.length === 0) {
    say('  -- not one. Consistent with every writer, the computer clubs')
    say('     included, refusing before it inserts.')
  } else {
    say('  -- so SOMETHING creates offers out of window, and redefining')
    say('     transfer_window_open() will not move it.')
  }
})()
