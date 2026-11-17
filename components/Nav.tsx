'use client'

/**
 * Tactix FM — Navigation
 *
 * A bottom bar, because this is a phone-first product and the bottom of the
 * screen is where a thumb actually reaches.
 *
 * Hidden on the pages where it would be wrong: the front door, signup, login,
 * and the two onboarding steps. Someone halfway through creating a club should
 * be finishing that, not wandering into an empty fixtures list -- and the front
 * door is a door, not a page of the game (chat 40).
 *
 * It checks the session directly rather than through /api/me, so it does not
 * add a second server round trip to every page load.
 */

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { supabase } from '../lib/supabase'

/*
 * ALSO HIDDEN ON THE GUEST PREVIEW. /look-around is a door like the front
 * page is -- it carries its own four tabs along the foot of the screen, and
 * a signed-in manager who wanders in would otherwise get two fixed bars
 * arguing over the same inch of phone.
 */
const HIDE_ON = ['/', '/login', '/signup', '/setup', '/squad/select', '/look-around']

/**
 * A drawing above each word (chat 42, Ola, from a mock-up with icons). Line
 * art, drawn in the current colour, so the bar needs no image files and
 * nothing to download -- and a tab that is on simply turns gold.
 */
const LINKS = [
  { href: '/dashboard', label: 'Club', icon: 'M12 3 4 6.5v5c0 4.4 3.2 8.2 8 9.5 4.8-1.3 8-5.1 8-9.5v-5L12 3Z' },
  { href: '/squad', label: 'Squad', icon: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm0 2c-3.3 0-6 1.8-6 4v3h12v-3c0-2.2-2.7-4-6-4Zm8.5-2a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm.5 2c-.8 0-1.6.1-2.3.4 1.1.9 1.8 2.1 1.8 3.6v3h5v-3c0-2.2-2.4-4-4.5-4Z' },
  { href: '/fixtures', label: 'Fixtures', icon: 'M7 3v2m10-2v2M4 8h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm3 7h3v3H8v-3Z' },
  { href: '/table', label: 'Table', icon: 'M4 20V10h4v10H4Zm6 0V4h4v16h-4Zm6 0v-7h4v7h-4Z' },
  { href: '/market', label: 'Market', icon: 'M4 5h2l2.2 9.2a2 2 0 0 0 2 1.5h6.9a2 2 0 0 0 1.9-1.4L21 8H7m2 12.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm8 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z' },
]

export default function Nav() {
  const pathname = usePathname()
  const [signedIn, setSignedIn] = useState(false)
  const [checked, setChecked] = useState(false)

  useEffect(() => {
    let cancelled = false

    supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return
      setSignedIn(Boolean(data.session))
      setChecked(true)
    })

    // keep the bar in step if the session changes in another tab
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setSignedIn(Boolean(session))
    })

    return () => {
      cancelled = true
      sub.subscription.unsubscribe()
    }
  }, [])

  // the class is what creates the space at the foot of the page
  useEffect(() => {
    const show = checked && signedIn && !HIDE_ON.includes(pathname)
    document.body.classList.toggle('ce-has-nav', show)
    return () => document.body.classList.remove('ce-has-nav')
  }, [checked, signedIn, pathname])

  if (!checked || !signedIn) return null
  if (HIDE_ON.includes(pathname)) return null

  return (
    <>
      <nav className="ce-nav" aria-label="Main">
        <style>{css}</style>
        {LINKS.map((l) => (
          <a
            key={l.href}
            href={l.href}
            className={pathname === l.href ? 'on' : ''}
            aria-current={pathname === l.href ? 'page' : undefined}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d={l.icon} />
            </svg>
            <span>{l.label}</span>
          </a>
        ))}
      </nav>
    </>
  )
}

const css = `
/* Keeps the last row of any page clear of the fixed bar. Applied to the
   body so it works no matter what height an individual page sets. */
body.ce-has-nav {
  /* 4rem was the bar itself with nothing to spare, so the last card on a page
     sat against it, and on a phone with a gesture bar the bar sat under the
     phone's own (chat 42, from Ola's screenshots). Room for both. */
  padding-bottom: calc(5.25rem + env(safe-area-inset-bottom, 0px));
}

.ce-nav {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 10;
  display: flex;
  background: #0B1712;
  border-top: 1px solid #26372D;
  /* clear of the phone's own bar at the foot of the screen */
  padding-bottom: env(safe-area-inset-bottom, 0px);
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  /* ON ITS OWN LAYER (chat 42). Safari on iOS, and an installed app most of
     all, will let a fixed bar drift up the page during momentum scrolling and
     snap back when it stops -- it repaints the bar with the document rather
     than with the viewport. Promoting it to its own compositing layer is the
     standard way round that, and costs nothing where the bug does not happen.
     The transform is on the bar itself, never on an ancestor: a transformed
     ANCESTOR would become the containing block and break position:fixed
     outright, which is the usual cause of exactly this symptom.
     (No backticks in here -- this whole block is a template literal.) */
  transform: translateZ(0);
  will-change: transform;
  /* belt and braces for older iOS, which honours this spelling */
  -webkit-backface-visibility: hidden;
}

.ce-nav a,
.ce-nav button {
  flex: 1;
  padding: 0.7rem 0.5rem 0.85rem;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.2rem;
  font-family: inherit;
  font-weight: 600;
  font-size: 0.85rem;
  color: #869A8D;
  background: transparent;
  border: 0;
  border-top: 2px solid transparent;
  text-decoration: none;
  cursor: pointer;
}

.ce-nav a svg {
  width: 1.35rem;
  height: 1.35rem;
  display: block;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.ce-nav a.on {
  color: #E9A13B;
  border-top-color: #E9A13B;
}

.ce-nav a:focus-visible,
.ce-nav button:focus-visible {
  outline: 2px solid #E9A13B;
  outline-offset: -2px;
}
`
