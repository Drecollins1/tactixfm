/**
 * Tactix FM — telling the owner when something breaks (chat 42)
 *
 * Season 7 would not roll over. The scheduler answered HTTP 400 every five
 * minutes for most of a day and the error went nowhere; it was found by
 * noticing the season had not turned. With a hundred managers that is the
 * whole game stopped while nobody knows.
 *
 * So the crons now say so. ALERT_MANAGER_ID on Vercel is the manager whose
 * devices get told -- the owner's. With it unset, every call here does
 * nothing and says so, which is deliberate: an alert that cannot be sent must
 * never be the reason a match fails to kick off.
 *
 * NOT ONE PER MINUTE. /api/simulate-due runs every minute, so a fault lasting
 * a day is 1,440 notifications unless something stops it. claim_alert gives
 * out one per kind per window and false the rest of the time, by claiming
 * before sending -- the same insert-first guard push_sent uses.
 */

import { supabaseAdmin } from './supabaseAdmin'
import { pushConfigured, pushToManagers } from './push'

/** how long one kind of alert stays quiet after firing */
const QUIET_FOR = '2 hours'

const OWNER = process.env.ALERT_MANAGER_ID ?? ''

/**
 * Tell the owner something has gone wrong, at most once every couple of hours
 * per kind. Never throws: a failing alert must not take a cron down with it.
 */
export async function alertOwner(kind: string, title: string, body: string): Promise<boolean> {
  try {
    /**
     * RECORD FIRST, SEND SECOND (chat 45).
     *
     * This used to give up before claiming when there was nobody to push
     * to, so with ALERT_MANAGER_ID unset a fault left no trace anywhere.
     * And even with it set, the detail lived only in the notification:
     * Ola had one saying a match failed to play, could not find it two
     * hours later, and the table held nothing but a count.
     *
     * claim_alert now writes the title and body on every call and still
     * rations the sending, so the row answers "what broke" whether or not
     * a phone ever lit up. 067 has the columns.
     */
    const { data: claimed, error } = await supabaseAdmin.rpc('claim_alert', {
      p_kind: kind,
      p_every: QUIET_FOR,
      p_title: title,
      p_body: body,
    })
    if (error || claimed !== true) return false
    if (!OWNER || !pushConfigured) return false

    const sent = await pushToManagers([OWNER], {
      title,
      body,
      url: '/dashboard',
      // one tag for all of them, so a second alert replaces the first rather
      // than stacking up on the lock screen
      tag: 'tactix-alert',
    })
    return sent.sent > 0
  } catch {
    return false
  }
}
