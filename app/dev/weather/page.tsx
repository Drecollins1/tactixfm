/**
 * Tactix FM — the four weather conditions, closed on the live site.
 *
 * Same rule as /dev/readiness, /dev/match and the rest: this route is not
 * there on the live deployment. It is gated on VERCEL_ENV rather than
 * NODE_ENV deliberately -- NODE_ENV is 'production' for any built app,
 * including the Preview, and the Preview is where this is worth looking at.
 */

import { notFound } from 'next/navigation'
import DevWeather from './DevWeather'

export default function Page() {
  if (process.env.VERCEL_ENV === 'production') notFound()
  return <DevWeather />
}
