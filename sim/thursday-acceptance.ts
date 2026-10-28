/**
 * Tactix FM — WHEN were Thursday offers actually decided?
 *
 *   npx --yes tsx sim/thursday-acceptance.ts
 *
 * READ ONLY.
 *
 * I claimed that two Thursday offers marked 'accepted' with a Friday
 * expiry meant respond_offer had let a transfer through outside the
 * window. Ola pulled me up on it, correctly: expires_at is a cap, not a
 * record of when anything happened. An offer made Thursday 18:10 and
 * accepted Thursday 18:12 still carries a Friday expiry.
 *
 * offers.decided_at is the field that actually answers it. This reads it
 * against the live window rule -- Sunday from 09:15, all Monday and
 * Tuesday, Thursday 18:00 to 22:00 -- and reports every decision taken
 * while the window was shut, if there are any.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

const say = (s = '') => console.log(s)
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const watOf = (iso: string) => new Date(new Date(iso).getTime() + 60 * 60 * 1000)
const label = (iso: string) => {
  const l = watOf(iso)
  return `${DAYS[l.getUTCDay()]} ${String(l.getUTCHours()).padStart(2, '0')}:` +
         `${String(l.getUTCMinutes()).padStart(2, '0')}`
}

/** The LIVE rule, read from pg_get_functiondef on 28 October. */
function liveWindowOpen(iso: string): boolean {
  const l = watOf(iso)
  const dow = l.getUTCDay()
  const m = l.getUTCHours() * 60 + l.getUTCMinutes()
  if (dow === 0) return m >= 555          // Sunday from 09:15
  if (dow === 1 || dow === 2) return true // Monday, Tuesday
  if (dow === 4) return m >= 1080 && m < 1320 // Thursday 18:00-22:00
  return false
}

;(async () => {
  const { data, error } = await db
    .from('offers')
    .select('id, created_at, expires_at, decided_at, status')
    .order('created_at', { ascending: false })
    .limit(1000)
  if (error) { say(`could not read offers: ${error.message}`); process.exit(1) }
  const rows = (data ?? []) as {
    id: string; created_at: string; expires_at: string | null
    decided_at: string | null; status: string
  }[]

  const decided = rows.filter((o) => o.decided_at)
  const outside = decided.filter((o) => !liveWindowOpen(o.decided_at as string))

  const byStatus = new Map<string, number>()
  for (const o of rows) byStatus.set(o.status, (byStatus.get(o.status) ?? 0) + 1)

  say(`${rows.length} offers: ` +
      [...byStatus.entries()].map(([k, v]) => `${v} ${k}`).join(', '))
  say(`${decided.length} of them carry a decided_at\n`)

  say('THURSDAY OFFERS -- made, decided, and expiring:')
  const thu = rows.filter((o) => watOf(o.created_at).getUTCDay() === 4)
  for (const o of thu.slice(0, 10)) {
    say(`  ${o.id.slice(0, 8)}  made ${label(o.created_at)}` +
        `  decided ${o.decided_at ? label(o.decided_at) : '--'}` +
        `  expires ${o.expires_at ? label(o.expires_at) : '--'}` +
        `  (${o.status})`)
  }

  say(`\nDECISIONS TAKEN WHILE THE WINDOW WAS SHUT: ${outside.length}`)
  for (const o of outside.slice(0, 15)) {
    say(`  ${o.id.slice(0, 8)}  decided ${label(o.decided_at as string)}  (${o.status})`)
  }

  /**
   * decided_at IS NOT ONLY A MANAGER'S DECISION. The expiry sweep stamps
   * it too when it marks an offer 'expired', and an expiry moves nothing
   * -- no player, no coins. My first pass counted those as decisions
   * taken out of window and reported 180 of them, which was the same
   * mistake twice: reading a timestamp as an event it does not describe.
   *
   * These three are what respond_offer gates on, and the only ones that
   * move a player or money:
   */
  const MOVES = new Set(['accepted', 'paid', 'countered'])
  /** 063 deliberately allows these two while the window is shut. */
  const ALLOWED_SHUT = new Set(['rejected', 'withdrawn'])

  const kinds = new Map<string, number>()
  for (const o of outside) kinds.set(o.status, (kinds.get(o.status) ?? 0) + 1)
  say(`  by status: ${[...kinds.entries()].map(([k, v]) => `${v} ${k}`).join(', ') || 'none'}`)

  const moving = outside.filter((o) => MOVES.has(o.status))
  const expired = outside.filter((o) => o.status === 'expired')
  const allowed = outside.filter((o) => ALLOWED_SHUT.has(o.status))

  say(`\n  of those ${outside.length}:`)
  say(`    ${expired.length} are EXPIRIES -- the sweep stamping decided_at, moving nothing`)
  say(`    ${allowed.length} are rejects or withdrawals -- allowed out of window by 063`)
  say(`    ${moving.length} MOVED a player or money out of window`)

  if (moving.length === 0) {
    say('\n  So the gate held. Not one accept, payment or counter happened')
    say('  while the window was shut, and my claim of an enforcement')
    say('  defect was wrong on both counts: a Friday expires_at is a cap')
    say('  that was never reached, and a Friday decided_at on an expired')
    say('  offer is the sweep, not a transfer.')
  } else {
    for (const o of moving.slice(0, 10)) {
      say(`      ${o.id.slice(0, 8)}  ${label(o.decided_at as string)}  ${o.status}`)
    }
  }
})()
