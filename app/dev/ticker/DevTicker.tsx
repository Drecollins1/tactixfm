'use client'

/**
 * Tactix FM — the ticker fixtures page, closed on the live site.
 *
 * WHY IT EXISTS. The announcement has a cutoff, and the claim being made is
 * "it disappears by itself on a page nobody reloaded". That cannot be tested
 * by waiting until Monday morning, and it cannot be tested by reloading --
 * reloading is the thing it is supposed to not need. So the bar takes a
 * `clock` it does not control, and this page moves it.
 *
 * ?case= picks the clock and the news beside it:
 *
 *   before    two minutes before the cutoff -- the line is there   (default)
 *   after     one minute after it           -- the line is gone
 *   crossing  twelve seconds before it, running at REAL SPEED, so the page
 *             crosses the cutoff while it is open and the one-shot timer
 *             fires on the cutoff itself. Real speed matters: a scaled clock
 *             would make the component arm a timer in real milliseconds for a
 *             distance measured in scaled ones, and the test would be of the
 *             scaling rather than of the cutoff.
 *   fast      thirty seconds before it, running 120x. The one-shot is armed
 *             for a distance measured in SCALED milliseconds, so it cannot
 *             fire at the right real moment -- which makes this case the
 *             thirty-second fallback on its own, the laptop-woke-up case.
 *   busy      before the cutoff, with a championship, a notice and league
 *             news all present, so the rotation can be watched keeping them
 *   plain     before the cutoff with NO other news at all
 *
 * The real /dashboard passes no clock and gets Date.now, exactly as the bar
 * has always used.
 */

import { useEffect } from 'react'
import { useSearchParams } from 'next/navigation'
import TransferWindowBar from '../../../components/TransferWindow'
import type { NewsItem } from '../../../components/TransferWindow'
import { ANNOUNCE_ID, ANNOUNCE_TEXT, ANNOUNCE_UNTIL } from '../../../lib/announcement'

/**
 * THE BAR'S OWN CUTOFF, imported rather than copied.
 *
 * It used to be a second copy of the date written out here, which made this
 * fixture a test of the copy: change the announcement and every case below
 * would go on measuring the old moment and still pass. Now the only date in
 * the release is the one in lib/announcement.ts.
 */
const CUTOFF = ANNOUNCE_UNTIL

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
 * THE ANNOUNCEMENT AS THE SERVER SENDS IT, so the `busy` case can prove the
 * bar does NOT say it twice.
 *
 * This is the real id and the real words. The bar has its own teal turn for
 * them; if the filter in TransferWindow ever came off, this item would also
 * ride the purple NOTICE turn and the LATEST line, and `busy` would show it
 * three times in one rotation.
 */
const ANNOUNCEMENT: NewsItem[] = [
  { id: ANNOUNCE_ID, kind: 'notice', at: null, mine: true, text: ANNOUNCE_TEXT },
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
  } else if (which === 'fast') {
    const from = CUTOFF - 30_000
    let startedAt: number | null = null
    made = () => {
      if (startedAt === null) startedAt = Date.now()
      return from + (Date.now() - startedAt) * 120
    }
  } else if (which === 'crossing') {
    // REAL SPEED, offset so the first read is three seconds short of the
    // cutoff: the bar's one-shot timer is armed in real milliseconds, so the
    // clock it is measuring has to advance in real milliseconds too.
    let offset: number | null = null
    made = () => {
      if (offset === null) offset = CUTOFF - 12_000 - Date.now()
      return Date.now() + offset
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

  /**
   * The fixture hands its own clock to the page that is testing it, so a
   * measurement of WHEN the line went can be stated against the same clock
   * the bar read rather than against the wall.
   */
  useEffect(() => {
    ;(window as unknown as { __tickerClock?: () => number }).__tickerClock = clock
  }, [clock])

  const news =
    which === 'plain'
      ? []
      : which === 'busy'
        ? [...ANNOUNCEMENT, ...CHAMPIONS, ...NOTICE, ...NEWS]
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
          crossing case the announcement goes within 30 seconds of real time without a reload.
        </p>
      </div>
    </main>
  )
}
