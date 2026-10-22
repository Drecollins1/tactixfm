/**
 * Tactix FM — the offers fixtures page, closed on the live site.
 *
 * Ola, chat 69: "Ensure /dev/offers and its invented test transactions are
 * not publicly accessible in production."
 *
 * The page below it shows seven invented deals between invented clubs. None
 * of it is real and none of its buttons do anything -- `onAct` is not passed
 * -- but invented transfer business sitting on www.tactixfm.com under a club
 * name would still be read as news by anyone who found it. So on the live
 * deployment this route is simply not there: notFound() gives the same 404 as
 * a URL nobody ever wrote.
 *
 * VERCEL_ENV rather than NODE_ENV, deliberately. NODE_ENV is 'production' for
 * any built copy, including `next start` on this machine, which would make
 * the page impossible to look at in the one place it is meant to be looked
 * at. VERCEL_ENV is set by Vercel and is 'production' only on the live
 * deployment; it is undefined locally, and a preview deployment reads
 * 'preview', where the page stays reachable on purpose.
 *
 * /dev/pitch and /dev/ask are left as they are. /dev/pitch says in its own
 * header that it stays reachable in production on purpose, so that the match
 * screen can be judged on a phone; that was a decision, not an oversight, and
 * it shows no invented transfers.
 */

import { notFound } from 'next/navigation'
import DevOffers from './DevOffers'

export default function Page() {
  if (process.env.VERCEL_ENV === 'production') notFound()
  return <DevOffers />
}
