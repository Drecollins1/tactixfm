/**
 * Tactix FM — the loans fixtures page, closed on the live site.
 *
 * Gated exactly as /dev/offers is, and for the same reason: the page below
 * shows invented loan business between real club names, which anyone who
 * found it on www.tactixfm.com would read as news.
 *
 * VERCEL_ENV rather than NODE_ENV, deliberately. NODE_ENV is 'production' for
 * any built copy, including `next start` on this machine, which would make the
 * page impossible to look at in the one place it is meant to be looked at.
 * VERCEL_ENV is set by Vercel and is 'production' only on the live deployment;
 * it is undefined locally and reads 'preview' on a preview deployment, where
 * the page stays reachable on purpose.
 */

import { notFound } from 'next/navigation'
import DevLoans from './DevLoans'

export default function Page() {
  if (process.env.VERCEL_ENV === 'production') notFound()
  return <DevLoans />
}
