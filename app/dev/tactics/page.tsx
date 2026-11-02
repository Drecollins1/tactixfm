/**
 * Tactix FM — the tactical pitch, standing still, closed on the live site.
 *
 * Same rule as /dev/match, /dev/market and /dev/offers: invented players
 * under what looks like a real club would be read as fact by anyone who
 * found it on www.tactixfm.com, so on the live deployment this route is
 * not there.
 *
 * It exists because the tactical pitch only appears to the manager whose
 * match is live, and because the Preview shares the PRODUCTION database --
 * so the only way to try a formation change on the Preview is to make one
 * for real, in somebody's actual match. Ola, chat 92: "give me a safe
 * interactive Preview where I can personally test formation changes...
 * without touching production data."
 */

import { notFound } from 'next/navigation'
import DevTactics from './DevTactics'

export default function Page() {
  if (process.env.VERCEL_ENV === 'production') notFound()
  return <DevTactics />
}
