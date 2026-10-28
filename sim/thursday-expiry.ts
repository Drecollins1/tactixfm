/**
 * Tactix FM — do Thursday offers outlive the Thursday window?
 *
 *   npx --yes tsx sim/thursday-expiry.ts
 *
 * READ ONLY.
 *
 * The live transfer_window_open() has a Thursday window, 18:00 to 22:00
 * WAT. The live transfer_window_closes_at() does not know about it: it
 * returns the next Wednesday 00:00, because when 063 wrote it there was
 * only one window.
 *
 * offer_dies_with_the_window caps an offer at least(now() + 24 hours,
 * transfer_window_closes_at()). On a Thursday evening the next Wednesday
 * is six days away, so the cap does nothing and the offer gets its full
 * twenty-four hours -- living until Friday evening, when the window has
 * been shut since 22:00 on Thursday.
 *
 * Which is exactly the fault 063 was written to remove: "an inbox item
 * with two buttons that both return 'The transfer window is shut'."
 *
 * This looks for it in the data rather than reasoning about it.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

const say = (s = '') => console.log(s)
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** WAT is UTC+1, always. */
const wat = (iso: string) => new Date(new Date(iso).getTime() + 60 * 60 * 1000)
const label = (iso: string) => {
  const l = wat(iso)
  return `${DAYS[l.getUTCDay()]} ${String(l.getUTCHours()).padStart(2, '0')}:` +
         `${String(l.getUTCMinutes()).padStart(2, '0')}`
}

/** The live rule: Sun from 09:15, all Mon, all Tue, Thu 18:00-22:00. */
function liveWindowOpen(at: Date): boolean {
  const l = new Date(at.getTime() + 60 * 60 * 1000)
  const dow = l.getUTCDay()
  const m = l.getUTCHours() * 60 + l.getUTCMinutes()
  if (dow === 0) return m >= 555
  if (dow === 1 || dow === 2) return true
  if (dow === 4) return m >= 1080 && m < 1320
  return false
}

;(async () => {
  const { data, error } = await db
    .from('offers')
    .select('id, created_at, expires_at, status')
    .order('created_at', { ascending: false })
    .limit(1000)
  if (error) { say(`could not read offers: ${error.message}`); process.exit(1) }
  const rows = (data ?? []) as
    { id: string; created_at: string; expires_at: string | null; status: string }[]

  let thursday = 0
  let outlived = 0
  const examples: string[] = []

  for (const o of rows) {
    const made = new Date(o.created_at)
    const l = wat(o.created_at)
    if (l.getUTCDay() !== 4) continue
    thursday++
    if (!o.expires_at) continue
    const dies = new Date(o.expires_at)
    // did it still exist at a moment when the window was shut?
    if (dies > made && !liveWindowOpen(new Date(dies.getTime() - 60_000))) {
      outlived++
      if (examples.length < 8) {
        examples.push(`  ${o.id.slice(0, 8)}  made ${label(o.created_at)}  ` +
                      `expires ${label(o.expires_at)}  (${o.status})`)
      }
    }
  }

  say(`${rows.length} offers read, ${thursday} of them made on a Thursday\n`)
  say(`THURSDAY OFFERS WHOSE EXPIRY FALLS OUTSIDE ANY WINDOW: ${outlived}`)
  for (const e of examples) say(e)

  if (outlived > 0) {
    say('\n  So a Thursday bid stays in the inbox after 22:00 and through')
    say('  Friday, when nothing can be done with it but reject or withdraw.')
    say('  transfer_window_closes_at() still returns "the next Wednesday",')
    say('  which is six days away from a Thursday evening, so the cap that')
    say('  063 added never bites on the window 035 never knew about.')
  } else {
    say('\n  None -- the cap is biting after all, or Thursday offers are')
    say('  being cleared another way.')
  }
})()
