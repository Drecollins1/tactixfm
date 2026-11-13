/**
 * Tactix FM — the ticker fixtures page, closed on the live site.
 *
 * Same rule as /dev/academy, /dev/training and /dev/market: invented news
 * under a real club's name would be read as the game by anyone who found it
 * on www.tactixfm.com, so on the live deployment this route simply is not
 * there.
 *
 * VERCEL_ENV rather than NODE_ENV: NODE_ENV is 'production' for any built
 * copy, including `next start` on this machine, which would shut the page in
 * the one place it is meant to be open.
 */

import { Suspense } from 'react'
import { notFound } from 'next/navigation'
import DevTicker from './DevTicker'

export default function Page() {
  if (process.env.VERCEL_ENV === 'production') notFound()
  // DevTicker reads ?case= with useSearchParams, and a static page that calls
  // it must have a Suspense boundary above it or the build fails.
  return (
    <Suspense fallback={null}>
      <DevTicker />
    </Suspense>
  )
}
