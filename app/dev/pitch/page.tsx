/**
 * Tactix FM — the pitch on its own, closed on the live site.
 *
 * Same rule as /dev/weather, /dev/readiness and the rest. This route was the
 * one exception -- it shipped to production unlisted so the advertising faces
 * could be judged on a real phone (#39) -- and it is an exception no longer:
 * it carries a weather toggle, and weather review controls do not belong on
 * www.tactixfm.com.
 *
 * VERCEL_ENV rather than NODE_ENV, deliberately. NODE_ENV is 'production' for
 * any built app, the Preview included, and the Preview is exactly where this
 * is worth looking at.
 */

import { notFound } from 'next/navigation'
import DevPitch from './DevPitch'

export default function Page() {
  if (process.env.VERCEL_ENV === 'production') notFound()
  return <DevPitch />
}
