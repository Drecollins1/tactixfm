/**
 * Tactix FM — the advert playlists, and the clock that turns them
 *
 * An advertising face holds a PLAYLIST, not an advert: a list that takes
 * turns, roughly fifteen seconds each. This file owns the turning of it, and
 * only the turning -- where a board is and what it links to stays in
 * pitchAds.ts, and what a board looks like stays in the canvas.
 *
 * THE CLOCK IS REAL TIME, AND IT IS NOT THE MATCH CLOCK. A replay at 4x
 * compresses ninety minutes of football into a few minutes of watching, and
 * the sixty seconds an advertiser is shown for must not compress with it. So
 * the rotation is driven from wall-clock milliseconds and never from the
 * simulation's clock, which is why 1x, 2x and 4x all turn the boards at the
 * same rate.
 *
 * IT STOPS WHEN NOBODY IS LOOKING. A hidden tab accumulates nothing, so an
 * advertiser is not billed a turn -- and, as far as the viewer is concerned,
 * is not shown one -- while the phone is in a pocket. Coming back resumes the
 * same advert where it was rather than jumping to wherever a free-running
 * clock would have reached. That is the difference between elapsed VISIBLE
 * time and elapsed time, and it is the whole reason this is a module of its
 * own rather than a `Date.now()` call at each use.
 *
 * ONE CLOCK, TWO READERS. The canvas paints the faces and React lays the
 * clickable buttons over them; both read `elapsed()` and both run the same
 * `showing()`, so the advert that is painted and the advert a tap opens can
 * never be two different adverts.
 *
 * A PLAYLIST OF ONE DOES NOT ROTATE. No timer, no transition, nothing that
 * changes -- a single advert is a static board, exactly as it was before any
 * of this existed. An empty playlist is a vacant board: it says "advertise
 * here" and it is not a link.
 */

import type { Advert } from './pitchAds'

/** how long one advert holds the face. Ola's starting figure. */
export const SLOT_MS = 15000

/**
 * The transition between two adverts: a short dissolve, deliberately dull.
 * It is scenery at the edge of a football match, so it must not pull the eye
 * away from the ball. Anybody who has asked for less motion gets none of it.
 */
export const FADE_MS = 420

/* ------------------------------------------------------------------ *
 * the clock: milliseconds this page has actually been visible for
 * ------------------------------------------------------------------ */

let banked = 0
/** when the current visible stretch began; 0 while the page is hidden */
let since = 0
let wired = false

const listeners = new Set<() => void>()

function hidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden'
}

function wire() {
  if (wired || typeof document === 'undefined') return
  wired = true
  since = hidden() ? 0 : Date.now()
  document.addEventListener('visibilitychange', () => {
    if (hidden()) {
      // bank what was watched and stop the clock
      if (since) banked += Date.now() - since
      since = 0
    } else if (!since) {
      since = Date.now()
    }
    for (const fn of listeners) fn()
  })
}

/** milliseconds of visible time since this page was opened */
export function elapsed(): number {
  wire()
  return since ? banked + (Date.now() - since) : banked
}

/**
 * Tell me when the boards turn.
 *
 * Every face turns on the same boundary, so there is one thing to wait for:
 * the end of the current fifteen seconds. The timer is re-armed each time,
 * and again whenever the page is shown or hidden, because a hidden page's
 * timers are throttled and its clock is not running anyway.
 */
export function subscribe(fn: () => void): () => void {
  wire()
  listeners.add(fn)
  let timer: ReturnType<typeof setTimeout> | null = null
  const arm = () => {
    if (timer) clearTimeout(timer)
    const left = SLOT_MS - (elapsed() % SLOT_MS)
    timer = setTimeout(() => { fn(); arm() }, Math.max(50, left))
  }
  arm()
  listeners.add(arm)
  return () => {
    listeners.delete(fn)
    listeners.delete(arm)
    if (timer) clearTimeout(timer)
  }
}

/* ------------------------------------------------------------------ *
 * which advert is up
 * ------------------------------------------------------------------ */

export type Showing = {
  /** the advert on the face now, or null for a vacant board */
  ad: Advert | null
  /** its place in the playlist, for "2 of 3" */
  index: number
  /** how many take turns here */
  count: number
  /** the advert being dissolved out from under it, if any */
  out: Advert | null
  /** 0..1 -- how far in `ad` is. 1 means settled, and `out` is irrelevant. */
  mix: number
}

/**
 * What is on this face at this moment.
 *
 * Pure: the same playlist and the same millisecond always give the same
 * answer, on the canvas and in React alike.
 */
export function showing(ads: Advert[], at: number, reduced = false): Showing {
  const count = ads.length
  if (count === 0) return { ad: null, index: 0, count: 0, out: null, mix: 1 }
  if (count === 1) return { ad: ads[0], index: 0, count: 1, out: null, mix: 1 }

  const turns = Math.floor(at / SLOT_MS)
  const into = at - turns * SLOT_MS
  const index = ((turns % count) + count) % count
  const prev = ((index - 1) % count + count) % count

  /*
    A dissolve only at the start of a turn, never for reduced motion, and
    never on the FIRST turn -- a board that has not changed yet has nothing
    to change from, and fading in from the last advert in the playlist is a
    transition the viewer did not miss anything by not seeing.
  */
  const mix = reduced || turns === 0 || into >= FADE_MS ? 1 : into / FADE_MS
  return {
    ad: ads[index],
    index,
    count,
    out: mix < 1 ? ads[prev] : null,
    mix,
  }
}
