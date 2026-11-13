/**
 * Tactix FM — the academy fixtures page, closed on the live site.
 *
 * Same rule as /dev/training, /dev/market and /dev/offers: invented players
 * under a real club's name would be read as the game by anyone who found it
 * on www.tactixfm.com, so on the live deployment this route simply is not
 * there.
 *
 * VERCEL_ENV rather than NODE_ENV: NODE_ENV is 'production' for any built
 * copy, including `next start` on this machine, which would shut the page in
 * the one place it is meant to be open. VERCEL_ENV is 'production' only on
 * the live deployment, undefined locally, and 'preview' on a preview build,
 * where the page stays reachable on purpose.
 */

import { Suspense } from 'react'
import { notFound } from 'next/navigation'
import DevAcademy from './DevAcademy'

export default function Page() {
  if (process.env.VERCEL_ENV === 'production') notFound()
  // DevAcademy reads ?case= with useSearchParams, and a static page that
  // calls it must have a Suspense boundary above it or the build fails.
  return (
    <Suspense fallback={null}>
      <DevAcademy />
    </Suspense>
  )
}
