'use client'

/**
 * Tactix FM — the ticker fixtures page, closed on the live site.
 *
 * WHY IT EXISTS. The academy line has a cutoff, and the claim being made is
 * "it disappears by itself on a page nobody reloaded". That cannot be tested
 * by waiting until Monday morning, and it cannot be tested by reloading --
 * reloading is the thing it is supposed to not need. So the bar takes a
 * `clock` it does not control, and this page moves it.
 *
 * ?case= picks the clock and the news beside it:
 *
 *   before    two minutes before the cutoff -- the line is there   (default)
 *   after     one minute after it           -- the line is gone
 *   crossing  thirty seconds before it, running 120x, so the page crosses
 *             the cutoff WHILE IT IS OPEN. The bar re-reads its clock every
 *             30 seconds, so the line goes within 30 seconds of real time,
 *             with no reload and nothing else in the bar disturbed.
 *   busy      before the cutoff, with a championship, a notice and league
 *             news all present, so the rotation can be watched keeping them
 *   plain     before the cutoff with NO other news at all
 *
 * The real /dashboard passes no clock and gets Date.now, exactly as the bar
 * has always used.
 */

import { useSearchParams } from 'next/navigation'
import TransferWindowBar from '../../../components/TransferWindow'
import type { NewsItem } from '../../../components/TransferWindow'

/** the cutoff the bar itself uses: Monday 16 November 2026, 09:00 WAT */
const CUTOFF = Date.parse('2026-11-16T08:00:00Z')

const NEWS: NewsItem[] = [
  { id: 'signing-1', kind: 'signing', at: null, mine: false, text: 'Abidjan Sharks sign W. Diallo for 41,000' },
  { id: 'result-1', kind: 'result', at: null, mine: false, text: 'Owerri City 0-1 Bamako Lions' },
  { id: 'top-1', kind: 'top', at: null, mine: true, text: 'Da Newbreed FC go second in Bronze League 1' },
  { id: 'retirement-1', kind: 'retirement', at: null, mine: false, text: 'P. Boateng announces he will retire' },
]

const CHAMPIONS: NewsItem[] = [
  { id: 'champions-1', kind: 'top', at: null, mine: true, text: 'Da Newbreed FC are champions of Bronze League 1' },
  { id: 'up-1', kind: 'top', at: null, mine: false, text: 'Abidjan Sharks are promoted to Silver' },
]

const NOTICE: NewsItem[] = [
  { id: 'notice-1', kind: 'notice', at: null, mine: false, text: 'Matches now finish only once their minutes are counted' },
]

/**
 * One clock per case, built on first use and kept, so a re-render hands the
 * bar the SAME function rather than a new one -- a new one would restart the
 * crossing case's elapsed time on every render and it would never cross.
 *
 * Date.now() is called only when the clock is CALLED, never while rendering.
 */
const CLOCKS = new Map<string, () => number>()

function clockFor(which: string): () => number {
  const had = CLOCKS.get(which)
  if (had) return had
  let made: () => number
  if (which === 'after') {
    made = () => CUTOFF + 60_000
  } else if (which === 'crossing') {
    const from = CUTOFF - 30_000
    let startedAt: number | null = null
    // 120x, so one 30-second tick of the bar is an hour of its clock
    made = () => {
      if (startedAt === null) startedAt = Date.now()
      return from + (Date.now() - startedAt) * 120
    }
  } else {
    made = () => CUTOFF - 120_000
  }
  CLOCKS.set(which, made)
  return made
}

export default function DevTicker() {
  const which = useSearchParams().get('case') ?? 'before'
  const clock = clockFor(which)

  const news =
    which === 'plain'
      ? []
      : which === 'busy'
        ? [...CHAMPIONS, ...NOTICE, ...NEWS]
        : NEWS

  return (
    <main style={{ background: '#050A08', minHeight: '100vh', padding: '12px 14px 40px' }}>
      <div style={{ maxWidth: 560, margin: '0 auto' }}>
        <TransferWindowBar news={news} clock={clock} />
        <p
          style={{
            color: '#87A296',
            fontFamily: "'Barlow Semi Condensed', system-ui, sans-serif",
            fontSize: 13,
            lineHeight: 1.5,
            marginTop: 18,
          }}
        >
          FIXTURE, not the live bar. case=<b style={{ color: '#EAF2EC' }}>{which}</b>. The cutoff is{' '}
          {new Date(CUTOFF).toISOString()}. The bar re-reads its clock every 30 seconds, so in the
          crossing case the academy line goes within 30 seconds of real time without a reload.
        </p>
      </div>
    </main>
  )
}
