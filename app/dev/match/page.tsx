/**
 * Tactix FM — the substitution planner, closed on the live site.
 *
 * Same rule as /dev/market and /dev/offers: invented team news under real
 * club names would be read as fact by anyone who found it on
 * www.tactixfm.com, so on the live deployment this route is not there.
 *
 * It exists because the planner only appears during the first half of a live
 * match, to the manager whose match it is. That is a hard thing to stand in
 * front of on demand, and a design nobody can look at is a design nobody can
 * correct.
 */

import { notFound } from 'next/navigation'
import DevMatch from './DevMatch'

export default function Page() {
  if (process.env.VERCEL_ENV === 'production') notFound()
  return <DevMatch />
}
