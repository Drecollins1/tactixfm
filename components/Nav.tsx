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

const HIDE_ON = ['/', '/login', '/signup', '/setup', '/squad/select']

const LINKS = [
  { href: '/dashboard', label: 'Club' },
  { href: '/squad', label: 'Squad' },
  { href: '/fixtures', label: 'Fixtures' },
  { href: '/table', label: 'Table' },
  { href: '/market', label: 'Market' },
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
            {l.label}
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
}

.ce-nav a,
.ce-nav button {
  flex: 1;
  padding: 1rem 0.5rem;
  text-align: center;
  font-family: inherit;
  font-weight: 600;
  font-size: 1rem;
  color: #869A8D;
  background: transparent;
  border: 0;
  border-top: 2px solid transparent;
  text-decoration: none;
  cursor: pointer;
}

.ce-nav a.on {
  color: #EDE7D9;
  border-top-color: #E9A13B;
}

.ce-nav a:focus-visible,
.ce-nav button:focus-visible {
  outline: 2px solid #E9A13B;
  outline-offset: -2px;
}
`
