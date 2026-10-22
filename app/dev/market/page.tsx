/**
 * Tactix FM — the market fixtures page, closed on the live site.
 *
 * Same rule as /dev/offers: invented transfer business under real club names
 * would be read as news by anyone who found it on www.tactixfm.com, so on the
 * live deployment this route simply is not there.
 *
 * VERCEL_ENV rather than NODE_ENV: NODE_ENV is 'production' for any built
 * copy, including `next start` on this machine, which would shut the page in
 * the one place it is meant to be open. VERCEL_ENV is 'production' only on
 * the live deployment, undefined locally, and 'preview' on a preview build,
 * where the page stays reachable on purpose.
 */

import { Suspense } from 'react'
import { notFound } from 'next/navigation'
import DevMarket from './DevMarket'

export default function Page() {
  if (process.env.VERCEL_ENV === 'production') notFound()
  // ?half=clubs and ?pos=DEF are read by MarketScreen itself, the same way
  // the real market reads them, so this page exercises that handling too.
  // MarketScreen reads ?half and ?pos, so this needs the same boundary the
  // real market needs: a static page that calls useSearchParams must have one.
  return (
    <Suspense fallback={null}>
      <DevMarket />
    </Suspense>
  )
}
