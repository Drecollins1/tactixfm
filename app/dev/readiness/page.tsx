/**
 * Tactix FM — the squad-readiness panel, every state, closed on the live site.
 *
 * Same rule as /dev/match, /dev/tactics and the rest: invented players under
 * what looks like a real club would be read as fact by anyone who found it on
 * www.tactixfm.com, so on the live deployment this route is not there.
 *
 * It exists because the panel only shows to a manager who is actually about
 * to lose players, and the Preview shares the PRODUCTION database -- so the
 * only way to see the urgent states on the Preview would be to break
 * somebody's real squad. sim/readiness-note.ts proves the copy; this is for
 * looking at it.
 */

import { notFound } from 'next/navigation'
import DevReadiness from './DevReadiness'

export default function Page() {
  if (process.env.VERCEL_ENV === 'production') notFound()
  return <DevReadiness />
}
