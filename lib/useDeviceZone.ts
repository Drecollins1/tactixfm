'use client'

/**
 * Tactix FM — what clock is this manager actually looking at?
 *
 * THE SERVER MUST NOT GUESS. These pages are pre-rendered on a server in
 * Vercel's London region, which is not where the manager is. Read the zone
 * while rendering and the server would put one time in the HTML and the
 * browser another -- a hydration mismatch, which React resolves by throwing
 * the markup away, so every match screen would flicker.
 *
 * useSyncExternalStore is built for exactly this shape: a value that lives
 * outside React, with one snapshot for the server and another for the
 * browser. The server snapshot is null, which lib/matchClock.ts reads as
 * "not known yet" and answers with the Nigerian time alone. So the first
 * paint is never wrong, only less complete, and a tick later anyone outside
 * Nigeria has their own clock beside it.
 *
 * (The obvious version of this sets state in an effect. That works, but it
 * renders twice on every mount and React's own lint rule says not to.)
 */

import { useSyncExternalStore } from 'react'

/** The zone never changes while the page is open, so there is nothing to
 *  subscribe to. Returning the unsubscribe function is the whole contract. */
const subscribe = () => () => {}

/**
 * Worked out once and kept. getSnapshot is called on every render and must
 * return a stable value, or React re-renders for ever comparing them.
 */
let cached: string | null | undefined

function deviceZone(): string | null {
  if (cached !== undefined) return cached
  try {
    const found = Intl.DateTimeFormat().resolvedOptions().timeZone
    // some older browsers answer with an empty string rather than a name
    cached = found || null
  } catch {
    // no Intl worth the name: WAT alone, exactly as before
    cached = null
  }
  return cached
}

/** Null on the server and on the first paint; the IANA zone after that. */
const onServer = (): string | null => null

export function useDeviceZone(): string | null {
  return useSyncExternalStore(subscribe, deviceZone, onServer)
}
