/**
 * Tactix FM — sending a push (chat 42)
 *
 * Wraps web-push so the routes do not each have to know about VAPID, and so a
 * device that has gone for good is cleaned up rather than retried for ever.
 *
 * THE KEYS ARE NOT IN THE REPO. Generate them once with
 *
 *   npx web-push generate-vapid-keys
 *
 * and set NEXT_PUBLIC_VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY on Vercel. The
 * private one is a secret: it must never be pasted into a chat, the way
 * CRON_SECRET once was and had to be replaced.
 *
 * With no keys set, every function here does nothing and says so. That is on
 * purpose -- the game must work exactly as before for anyone who has not
 * turned reminders on, and a missing key must never stop a match being played.
 */

import webpush from 'web-push'
import { supabaseAdmin } from './supabaseAdmin'

const PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ''
const PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY ?? ''

export const pushConfigured = Boolean(PUBLIC_KEY && PRIVATE_KEY)

if (pushConfigured) {
  webpush.setVapidDetails('mailto:hello@tactixfm.com', PUBLIC_KEY, PRIVATE_KEY)
}

export interface PushMessage {
  title: string
  body: string
  /** where tapping it should land; defaults to the dashboard */
  url?: string
  /** one notification per tag, so a second replaces the first instead of stacking */
  tag?: string
}

interface Subscription {
  id: string
  endpoint: string
  p256dh: string
  auth: string
}

/**
 * Send one message to every device a manager has allowed.
 *
 * Returns how many actually went. A device that answers 404 or 410 is gone for
 * good -- the browser was reinstalled, or the manager cleared his site data --
 * so it is deleted rather than retried before every match for ever.
 */
export async function pushToManagers(
  managerIds: string[],
  message: PushMessage,
): Promise<{ sent: number; failed: number; removed: number }> {
  const out = { sent: 0, failed: 0, removed: 0 }
  if (!pushConfigured || managerIds.length === 0) return out

  const { data, error } = await supabaseAdmin
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .in('manager_id', managerIds)
    .is('failed_at', null)

  if (error || !data || data.length === 0) return out

  const payload = JSON.stringify({
    title: message.title,
    body: message.body,
    url: message.url ?? '/dashboard',
    tag: message.tag ?? 'tactix',
  })

  const dead: string[] = []

  await Promise.all(
    (data as Subscription[]).map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload,
        )
        out.sent++
      } catch (err) {
        const status = (err as { statusCode?: number })?.statusCode
        if (status === 404 || status === 410) {
          dead.push(sub.id)
          out.removed++
        } else {
          out.failed++
        }
      }
    }),
  )

  if (dead.length > 0) {
    await supabaseAdmin.from('push_subscriptions').delete().in('id', dead)
  }

  return out
}
