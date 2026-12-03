'use client'

/**
 * Tactix FM — the game is played sideways (December 2026)
 *
 * The redesign is a landscape game, the way FM Touch is, and Ola's call was
 * that everyone plays it that way: "forget about people that are used to
 * portrait". Login and signup are the exception: a phone held sideways puts
 * the keyboard over most of the screen, so those two stay upright.
 *
 * WHAT A WEB PAGE CAN AND CANNOT DO ABOUT IT, which is why this is three
 * mechanisms and not one:
 *
 *   Android, installed      app/manifest.ts says `landscape`, so the app
 *                           opens sideways. Here we also lock it per page, so
 *                           login and signup can still turn upright.
 *   Android, in Chrome      screen.orientation.lock() only works in full
 *                           screen, and full screen needs a tap. The cover
 *                           below offers that tap.
 *   iPhone, any way         Apple gives a page no way to rotate the phone. The
 *                           cover is all there is: the game does not show
 *                           until the phone is turned.
 *
 * The cover appears only on a touch screen held upright. A desktop window
 * that happens to be tall and narrow is left alone: its owner did not ask to
 * be told to rotate a monitor.
 */

import { useEffect, useState, useSyncExternalStore } from 'react'
import { usePathname } from 'next/navigation'

/** Pages that may be used upright. Everything else is a landscape page. */
const UPRIGHT_OK = ['/login', '/signup']

type Lockable = ScreenOrientation & { lock?: (o: string) => Promise<void> }

function orientation(): Lockable | null {
  if (typeof screen === 'undefined' || !screen.orientation) return null
  return screen.orientation as Lockable
}

/** True where a lock can work without asking: an installed app, or full screen. */
function lockAllowedNow(): boolean {
  if (typeof window === 'undefined') return false
  return (
    !!document.fullscreenElement ||
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches
  )
}

function noSubscribe() { return () => {} }

function fullscreenPossible(): boolean {
  return (
    typeof document.documentElement.requestFullscreen === 'function' &&
    typeof orientation()?.lock === 'function'
  )
}

export default function OrientationGate() {
  const pathname = usePathname()
  const upright = UPRIGHT_OK.includes(pathname)
  // Whether this browser can go full screen at all. iPhone Safari cannot (only
  // a video can), so it never sees the button, only the instruction.
  // Read after hydration (the server answers false), so the first paint on
  // the client matches the server's.
  const canFullscreen = useSyncExternalStore(noSubscribe, fullscreenPossible, () => false)
  const [refused, setRefused] = useState(false)

  // Every page asks for its own orientation where the browser lets it. A
  // refusal is the normal answer in a browser tab and is ignored.
  useEffect(() => {
    const o = orientation()
    if (!o?.lock || !lockAllowedNow()) return
    o.lock(upright ? 'portrait' : 'landscape').catch(() => {})
  }, [upright])

  if (upright) return null

  async function goLandscape() {
    const o = orientation()
    let entered = false
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen({ navigationUI: 'hide' })
        entered = true
      }
      await o?.lock?.('landscape')
    } catch {
      // Full screen without the turn is worse than neither.
      if (entered && document.fullscreenElement) document.exitFullscreen().catch(() => {})
      setRefused(true)
    }
  }

  return (
    <div className="tx-turn" role="dialog" aria-modal="true" aria-labelledby="tx-turn-title">
      <style>{css}</style>
      <svg className="tx-turn-phone" viewBox="0 0 120 120" aria-hidden="true" focusable="false">
        <rect x="42" y="18" width="36" height="64" rx="7" />
        <path d="M34 96a40 40 0 0 0 52 0" />
        <path d="M80 90l6 6-8 3" />
      </svg>
      <h1 id="tx-turn-title">Turn your phone sideways</h1>
      <p>Tactix FM plays in landscape.</p>
      {canFullscreen && !refused ? (
        <button type="button" onClick={goLandscape}>Play in landscape</button>
      ) : null}
      <p className="tx-turn-small">
        {refused
          ? 'Your phone would not turn by itself. Turn it by hand; if nothing happens, switch off rotation lock.'
          : 'Nothing happening? Switch off rotation lock, then turn the phone.'}
      </p>
    </div>
  )
}

const css = `
.tx-turn { display: none; }

@media (orientation: portrait) and (hover: none) and (pointer: coarse) {
  .tx-turn {
    position: fixed;
    inset: 0;
    z-index: 1000;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.75rem;
    padding: 2rem;
    text-align: center;
    background: #0D0B1E;
    color: #F1F0F7;
    font-family: 'Barlow', system-ui, sans-serif;
  }
  /* nothing behind the cover may scroll under a thumb */
  html:has(.tx-turn) body { overflow: hidden; }
}

.tx-turn-phone {
  width: 7rem;
  height: 7rem;
  fill: none;
  stroke: #A78BFA;
  stroke-width: 4;
  stroke-linecap: round;
  stroke-linejoin: round;
  animation: tx-turn-tilt 2.4s ease-in-out infinite;
}
@keyframes tx-turn-tilt {
  0%, 25% { transform: rotate(0deg); }
  55%, 85% { transform: rotate(-90deg); }
  100% { transform: rotate(0deg); }
}
@media (prefers-reduced-motion: reduce) {
  .tx-turn-phone { animation: none; transform: rotate(-90deg); }
}

.tx-turn h1 {
  margin: 0.5rem 0 0;
  font: 700 1.75rem/1.1 'Barlow Semi Condensed', system-ui, sans-serif;
}
.tx-turn p { margin: 0; font-size: 1.05rem; color: #ABA9C3; max-width: 20rem; line-height: 1.4; }
.tx-turn .tx-turn-small { font-size: 0.9rem; }

.tx-turn button {
  margin-top: 0.75rem;
  min-height: 3rem;
  padding: 0 1.75rem;
  border: 0;
  border-radius: 0.75rem;
  background: linear-gradient(90deg, #D6246E, #8B3DF0);
  color: #FFFFFF;
  font: 700 1.05rem 'Barlow', system-ui, sans-serif;
  cursor: pointer;
}
.tx-turn button:focus-visible { outline: 2px solid #F1F0F7; outline-offset: 3px; }
`
