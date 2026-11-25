/**
 * Tactix FM — the match-finance fixtures page, closed on the live site.
 *
 * Same rule as /dev/ticker, /dev/academy and the rest: these are invented
 * figures under invented names, and a page of invented wage statements found
 * on www.tactixfm.com would be read as somebody's real finances.
 *
 * AND THERE IS A SECOND REASON HERE. The preview deployment shares
 * production's Supabase, so the only safe way to look at the wage pop-up on
 * a phone before wages exist anywhere is a page that renders the component
 * from fixtures and touches no database at all. Nothing on this page reads
 * or writes a row.
 *
 * VERCEL_ENV rather than NODE_ENV: NODE_ENV is 'production' for any built
 * copy, including `next start` on this machine, which would shut the page in
 * the one place it is meant to be open.
 */
import { Suspense } from 'react'
import { notFound } from 'next/navigation'
import DevFinances from './DevFinances'

export default function Page() {
  if (process.env.VERCEL_ENV === 'production') notFound()
  return (
    <Suspense fallback={null}>
      <DevFinances />
    </Suspense>
  )
}
