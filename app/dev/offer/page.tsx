/**
 * Tactix FM — the Buy-or-Loan fixtures page, closed on the live site.
 *
 * Gated exactly as /dev/loans is, and for the same reason: it shows invented
 * business between real-looking names, which anyone who found it on
 * www.tactixfm.com would read as news.
 *
 * VERCEL_ENV rather than NODE_ENV: NODE_ENV is 'production' for any built
 * copy, `next start` on this machine included, which would shut the page in
 * the one place it is meant to be looked at.
 */

import { notFound } from 'next/navigation'
import DevOffer from './DevOffer'

export default function Page() {
  if (process.env.VERCEL_ENV === 'production') notFound()
  return <DevOffer />
}
