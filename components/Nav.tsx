'use client'

/**
 * Tactix FM — Navigation
 *
 * A RAIL DOWN THE LEFT, because the game is played sideways now (December
 * 2026). It was a bottom bar while Tactix was a portrait phone game, where
 * the foot of the screen is where a thumb reaches; held sideways, a thumb
 * rests on the left edge instead, and the bottom of a 390px-tall screen is
 * the one place there is no room to spare.
 *
 * The five destinations it always had come first, then the three that used
 * to be reachable only from the club page (Training, Academy, Inbox), which
 * have room now.
 *
 * Hidden on the pages where it would be wrong: the front door, signup, login,
 * the onboarding steps -- someone halfway through creating a club should be
 * finishing that -- and the live match, which fills the screen and carries its
 * own way back.
 *
 * It checks the session directly rather than through /api/me, so it does not
 * add a second server round trip to every page load. The inbox count is the
 * one request it makes, and only once the rail is showing.
 */

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { supabase } from '../lib/supabase'

/*
 * ALSO HIDDEN ON THE GUEST PREVIEW. /look-around is a door like the front
 * page is -- it carries its own tabs, and a signed-in manager who wanders in
 * would otherwise get two menus arguing over the same inch of phone.
 */
const HIDE_ON = ['/', '/login', '/signup', '/setup', '/squad/select', '/look-around']
/** Whole sections without the rail: the live match draws edge to edge. */
const HIDE_UNDER = ['/match/', '/admin']

/**
 * A drawing above each word (chat 42, Ola, from a mock-up with icons). Line
 * art, drawn in the current colour, so the rail needs no image files.
 */
const LINKS = [
  { href: '/dashboard', label: 'Club', icon: 'M12 3 4 6.5v5c0 4.4 3.2 8.2 8 9.5 4.8-1.3 8-5.1 8-9.5v-5L12 3Z' },
  { href: '/squad', label: 'Squad', icon: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 9v-1c0-2.8 2.7-5 6-5s6 2.2 6 5v1M16 4.5a3 3 0 0 1 0 6M18 14c2 .5 3.5 2.2 3.5 4.5V20' },
  { href: '/fixtures', label: 'Fixtures', icon: 'M7 3v2m10-2v2M4 8h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm3 7h3v3H8v-3Z' },
  { href: '/table', label: 'Table', icon: 'M4 20V10h4v10H4Zm6 0V4h4v16h-4Zm6 0v-7h4v7h-4Z' },
  { href: '/market', label: 'Market', icon: 'M4 5h2l2.2 9.2a2 2 0 0 0 2 1.5h6.9a2 2 0 0 0 1.9-1.4L21 8H7m2 12.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm8 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z' },
  { href: '/training', label: 'Training', icon: 'M6 8v8M18 8v8M3 10v4M21 10v4M6 12h12' },
  { href: '/academy', label: 'Academy', icon: 'M12 4 2 9l10 5 10-5-10-5ZM6 11v5c0 1.5 2.7 3 6 3s6-1.5 6-3v-5' },
  { href: '/inbox', label: 'Inbox', icon: 'M4 6h16v12H4zM4 7l8 6 8-6' },
]

/** The section a page belongs to, so /club/123 still lights Club. */
function sectionOf(pathname: string): string {
  if (pathname.startsWith('/club/')) return '/dashboard'
  const hit = LINKS.find((l) => pathname === l.href || pathname.startsWith(l.href + '/'))
  return hit ? hit.href : ''
}

export default function Nav() {
  const pathname = usePathname()
  const [signedIn, setSignedIn] = useState(false)
  const [checked, setChecked] = useState(false)
  const [unread, setUnread] = useState(0)

  useEffect(() => {
    let cancelled = false

    supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return
      setSignedIn(Boolean(data.session))
      setChecked(true)
    })

    // keep the rail in step if the session changes in another tab
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setSignedIn(Boolean(session))
    })

    return () => {
      cancelled = true
      sub.subscription.unsubscribe()
    }
  }, [])

  const show =
    checked &&
    signedIn &&
    !HIDE_ON.includes(pathname) &&
    !HIDE_UNDER.some((p) => pathname.startsWith(p))

  // the class is what makes room for the rail at the left of the page
  useEffect(() => {
    document.body.classList.toggle('ce-has-nav', show)
    return () => document.body.classList.remove('ce-has-nav')
  }, [show])

  // The unread count, refreshed on every page change: reading the inbox marks
  // things read, and the badge should agree the moment he leaves it.
  useEffect(() => {
    if (!show) return
    let cancelled = false
    ;(async () => {
      try {
        const { data } = await supabase.auth.getSession()
        const token = data.session?.access_token
        if (!token) return
        const res = await fetch('/api/notifications', { headers: { Authorization: `Bearer ${token}` } })
        const body = await res.json()
        if (!cancelled && body?.ok) setUnread(Number(body.unread) || 0)
      } catch {
        // a missing badge is not worth an error on every page
      }
    })()
    return () => { cancelled = true }
  }, [show, pathname])

  if (!show) return null
  const here = sectionOf(pathname)

  return (
    <nav className="ce-nav" aria-label="Main">
      <style>{css}</style>
      <a className="ce-navmark" href="/dashboard" aria-label="Tactix FM, your club">TX</a>
      {LINKS.map((l) => {
        const on = here === l.href
        const badge = l.href === '/inbox' && unread > 0 ? unread : 0
        return (
          <a
            key={l.href}
            href={l.href}
            className={on ? 'on' : ''}
            aria-current={on ? 'page' : undefined}
            aria-label={badge ? `${l.label}, ${badge} unread` : undefined}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d={l.icon} />
            </svg>
            <span>{l.label}</span>
            {badge ? <b className="ce-navbadge" aria-hidden="true">{badge > 99 ? '99+' : badge}</b> : null}
          </a>
        )
      })}
    </nav>
  )
}

const css = `
/* Makes room for the rail. Applied to the body so it works no matter how an
   individual page lays itself out. */
body.ce-has-nav {
  padding-left: calc(var(--tx-rail, 5.75rem) + env(safe-area-inset-left, 0px));
}

.ce-nav {
  position: fixed;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 10;
  width: calc(var(--tx-rail, 5.75rem) + env(safe-area-inset-left, 0px));
  padding: 0.75rem 0 0.75rem env(safe-area-inset-left, 0px);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.2rem;
  overflow-y: auto;
  scrollbar-width: none;
  background: var(--tx-panel, #1B1A2E);
  border-right: 1px solid var(--tx-rule, #34334D);
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  box-sizing: border-box;
  /* ON ITS OWN LAYER (chat 42): iOS lets a fixed bar drift during momentum
     scrolling unless it is composited by itself. */
  transform: translateZ(0);
  will-change: transform;
  -webkit-backface-visibility: hidden;
}
.ce-nav::-webkit-scrollbar { display: none; }

.ce-navmark {
  flex: none;
  width: 2.75rem;
  height: 2.75rem;
  margin-bottom: 0.5rem;
  border-radius: 0.75rem;
  background: var(--tx-hi, #7C3AED);
  color: #FFFFFF;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 1.125rem;
  text-decoration: none;
}

.ce-nav a:not(.ce-navmark) {
  position: relative;
  flex: none;
  width: 4.5rem;
  height: 3.1rem;
  border-radius: 0.75rem;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.2rem;
  color: var(--tx-muted, #ABA9C3);
  text-decoration: none;
  font-weight: 600;
  font-size: 0.6875rem;
  line-height: 1;
}
.ce-nav a:not(.ce-navmark):hover { background: var(--tx-panel2, #25243B); }

.ce-nav a svg {
  width: 1.375rem;
  height: 1.375rem;
  display: block;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.ce-nav a.on {
  color: var(--tx-accent, #A78BFA);
  background: var(--tx-on, #2E2452);
}

.ce-navbadge {
  position: absolute;
  top: 0.25rem;
  right: 0.85rem;
  min-width: 1rem;
  height: 1rem;
  padding: 0 0.25rem;
  border-radius: 0.5rem;
  background: #D6246E;
  color: #FFFFFF;
  font-size: 0.625rem;
  line-height: 1rem;
  text-align: center;
  box-sizing: border-box;
}

.ce-nav a:focus-visible {
  outline: 2px solid var(--tx-accent, #A78BFA);
  outline-offset: -2px;
}
`
