import { notFound } from 'next/navigation'

/**
 * Tactix FM — which database is this server talking to? (chat 60)
 *
 * /dev/host — NEVER ON PRODUCTION. Gated exactly as /dev/readiness is.
 *
 * WHY IT EXISTS. Running the app against the bench to look at a page, I
 * set the Supabase variables in the dev server's environment and opened
 * it. The browser signed in to the bench -- NEXT_PUBLIC_* are inlined at
 * compile time and took the injected values -- and the server rejected
 * that session as expired, because the server runtime had read .env.local
 * instead. And .env.local is production.
 *
 * So for a few page loads the app in front of me held a bench session in
 * the browser and a production connection on the server, and the only
 * reason that cost nothing is that none of the pages I opened writes
 * anything. The mistake was invisible: both halves looked fine on their
 * own, and the single symptom was a 401 that read like an expired login.
 *
 * This makes it visible in one glance, before anybody clicks anything.
 * It prints the project ref -- the public part of the URL, which is in
 * every request the browser makes anyway -- and whether the secret key is
 * present, never any part of its value.
 */
export const dynamic = 'force-dynamic'

const PRODUCTION_REF = 'wsqkmdopnqsipteswngx'
const BENCH_REF = 'zmbyehqbmvbooxrhxhkw'

function refOf(url: string): string {
  const host = url.replace(/^https?:\/\//, '').split('/')[0]
  return host.split('.')[0] || '(none)'
}

export default function DevHostPage() {
  if (process.env.VERCEL_ENV === 'production') notFound()

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  const ref = refOf(url)
  const secret = process.env.SUPABASE_SECRET_KEY ?? ''
  const which = ref === PRODUCTION_REF
    ? 'PRODUCTION'
    : ref === BENCH_REF ? 'the bench' : 'somewhere unrecognised'
  const danger = ref === PRODUCTION_REF

  return (
    <main
      style={{
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        padding: '2rem 1rem',
        maxWidth: '40rem',
        margin: '0 auto',
        lineHeight: 1.6,
      }}
    >
      <h1 style={{ fontSize: '1.1rem', margin: '0 0 1rem' }}>
        This server is talking to{' '}
        <strong style={{ color: danger ? '#C0563E' : '#2E7D52' }}>{which}</strong>
      </h1>

      <table style={{ borderCollapse: 'collapse', width: '100%' }}>
        <tbody>
          {[
            ['project ref', ref],
            ['NEXT_PUBLIC_SUPABASE_URL', url || '(not set)'],
            ['SUPABASE_SECRET_KEY', secret ? `present, ${secret.length} characters` : 'NOT SET'],
            ['publishable key', process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ? 'present' : 'NOT SET'],
            ['TACTIX_ENFORCE_SHORT_SIDES', process.env.TACTIX_ENFORCE_SHORT_SIDES ?? '(unset)'],
            ['cwd', process.cwd()],
          ].map(([k, v]) => (
            <tr key={k}>
              <td style={{ padding: '.25rem .75rem .25rem 0', verticalAlign: 'top', opacity: 0.7 }}>
                {k}
              </td>
              <td style={{ padding: '.25rem 0', wordBreak: 'break-all' }}>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <p style={{ marginTop: '1.5rem', opacity: 0.7, fontSize: '.85rem' }}>
        No part of any key is shown. The project ref is the public half of
        the URL and travels in every request the browser already makes.
      </p>

      {danger && (
        <p style={{ marginTop: '1rem', color: '#C0563E' }}>
          <strong>Stop.</strong> If you meant to work against the bench, this
          server is not it. Use <code>node sim/bench-dev.mjs</code>.
        </p>
      )}
    </main>
  )
}
