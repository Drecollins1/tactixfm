'use client'

/**
 * Tactix FM — turning on kick-off reminders (chat 42, rebuilt chat 43)
 *
 * WHY IT WAS REBUILT
 *
 * Two managers out of fourteen had reminders on, and one of those was probably
 * a test phone. The machinery was never the problem -- it handles iPhone, a
 * blocked permission, and Chrome quietly refusing to ask again. The ASK was
 * the problem: a grey button low on the dashboard reading "Remind me before
 * kick-off", giving no reason to tap it and no sense that anything was at
 * stake.
 *
 * So the ask now does three things it did not.
 *
 * It names the match. "Port Harcourt away, 12:00" is a reason; a standing
 * setting is not. Reminders are still a standing setting -- it is the asking
 * that is tied to a moment when it obviously matters.
 *
 * It says what is lost. The team talk is worth up to fifteen morale, and the
 * harness put a rating point at three league points a season, so missing it is
 * not a missed notification but dropped points.
 *
 * It takes no for an answer. "Not now" puts it away for three days rather than
 * leaving it there to be ignored forever, which is what a permanent quiet
 * button amounts to.
 *
 * Once reminders are on it collapses to one line, which is all it ever needed
 * to be after the question is settled.
 *
 * It renders NOTHING when there is nothing useful to say -- no VAPID keys set
 * on the server, or a browser with no push at all -- rather than offering a
 * button that cannot work.
 *
 * iOS is the awkward one: Safari will not even offer the permission prompt
 * until the app has been added to the home screen, so an iPhone that is not
 * installed gets the instructions for doing that instead of a dead button.
 */

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { kickoffText } from '../lib/matchClock'
import { useDeviceZone } from '../lib/useDeviceZone'

/**
 * The VAPID public key arrives base64url and the browser wants bytes.
 *
 * Built on an ArrayBuffer it is handed explicitly: `new Uint8Array(length)`
 * types as Uint8Array<ArrayBufferLike>, which pushManager.subscribe will not
 * take because that could be a SharedArrayBuffer.
 */
function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = window.atob(base64)
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

/**
 * `dismissed` exists because of a real dead end (chat 42).
 *
 * Notification.requestPermission() answers one of three things, and only one
 * of them is "no": 'denied'. The third, 'default', means the manager never
 * answered -- he dismissed the prompt, or his browser has stopped showing it
 * at all, which Chrome does after a dismissal or two and then returns
 * 'default' instantly without putting anything on screen.
 *
 * The first version lumped 'default' in with 'off' and simply put the button
 * back, so Ola tapped it, nothing happened, and nothing explained why. That is
 * the second time silence has been the bug here.
 */
type State =
  | 'checking'
  | 'unsupported'
  | 'needs-install'
  | 'off'
  | 'on'
  | 'blocked'
  | 'dismissed'

/** three days, after a manager has said not now */
const SNOOZE_MS = 3 * 24 * 60 * 60 * 1000
const SNOOZE_KEY = 'tactix.remind.snoozed'

/**
 * Browser storage throws in a private window and comes back empty when site
 * data is cleared, so both ways through here are wrapped and the component
 * works the same if it never succeeds -- it simply asks again.
 */
function snoozedUntil(): number {
  try {
    return Number(window.localStorage.getItem(SNOOZE_KEY)) || 0
  } catch {
    return 0
  }
}

function snooze() {
  try {
    window.localStorage.setItem(SNOOZE_KEY, String(Date.now() + SNOOZE_MS))
  } catch {
    /* a manager who cannot be snoozed is asked again: not worth handling */
  }
}

export default function EnableAlerts({
  nextMatch = null,
  why = 'kickoff',
  pretend,
}: {
  /** the fixture to point at while asking; a standing setting either way */
  nextMatch?: { opponent: string; atHome: boolean; kickoff: string | null } | null
  /**
   * What is being argued, which depends on where this is standing.
   *
   * 'kickoff' is the dashboard: there is a match coming and a talk to be
   * given. 'after-talk' is the match page at half time, when the manager has
   * just given one -- the argument there is not what a team talk is worth,
   * because he has this minute seen it, but that he had to be sitting here to
   * catch it. That is the moment the answer is most likely to be yes, and it
   * is why the ask is in two places rather than one.
   */
  why?: 'kickoff' | 'after-talk'
  /**
   * Skip the detection and show one state, for /dev/ask.
   *
   * Which state this component shows is decided by the browser -- whether
   * notifications are allowed, whether it is an uninstalled iPhone -- and a
   * browser that has already blocked the site will only ever show the one
   * message. That made the card whose entire job is to persuade somebody the
   * one piece of the game nobody could look at. Never passed in the app.
   */
  pretend?: State
}) {
  const [state, setState] = useState<State>('checking')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [putAway, setPutAway] = useState(false)
  /** the manager's own clock, once the page is alive; null on the server.
   *  Up here with the rest, because the kick-off line it feeds sits after
   *  three early returns and a hook cannot. */
  const zone = useDeviceZone()

  const look = useCallback(async () => {
    try {
      // the snooze is read first: `pretend` stands in for what the BROWSER
      // says, and has no business overriding what the manager said
      setPutAway(Date.now() < snoozedUntil())
      if (pretend) {
        setState(pretend)
        return
      }

      const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
      if (!key) {
        setState('unsupported')
        return
      }

      // iOS FIRST, before anything else is looked at. Safari gives an
      // uninstalled page neither PushManager nor Notification, so every later
      // check would read as "this browser cannot do it" when the truth is
      // "add it to the home screen and it can". Told the wrong thing, a
      // manager just sees nothing and assumes it is broken.
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
      const installed =
        window.matchMedia('(display-mode: standalone)').matches ||
        (window.navigator as { standalone?: boolean }).standalone === true
      if (isIOS && !installed) {
        setState('needs-install')
        return
      }

      if (
        !('serviceWorker' in navigator) ||
        !('PushManager' in window) ||
        typeof Notification === 'undefined'
      ) {
        // `Notification` missing is the one that bit: reading
        // Notification.permission where it does not exist throws, the catch
        // below calls it unsupported, and the manager is shown nothing at all.
        setState(isIOS ? 'needs-install' : 'unsupported')
        return
      }

      if (Notification.permission === 'denied') {
        setState('blocked')
        return
      }

      const registration = await navigator.serviceWorker.register('/sw.js', {
        scope: '/',
        updateViaCache: 'none',
      })
      const existing = await registration.pushManager.getSubscription()
      setState(existing ? 'on' : 'off')
    } catch {
      setState('unsupported')
    }
  }, [pretend])

  useEffect(() => {
    // deferred rather than called straight out of the effect body, the same
    // way TeamTalk does it (react-hooks/set-state-in-effect)
    const first = setTimeout(look, 0)
    return () => clearTimeout(first)
  }, [look])

  async function turnOn() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const permission = await Notification.requestPermission()
      if (permission === 'denied') {
        setState('blocked')
        return
      }
      if (permission !== 'granted') {
        // 'default': dismissed, or the browser has stopped asking at all
        setState('dismissed')
        return
      }

      const registration = await navigator.serviceWorker.ready
      const sub = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(
          process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY as string,
        ),
      })

      const { data: session } = await supabase.auth.getSession()
      const token = session.session?.access_token
      if (!token) {
        setError('Your session has expired. Sign in again.')
        return
      }

      const res = await fetch('/api/push', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: sub.toJSON() }),
      })
      const body = await res.json()
      if (!body.ok) {
        setError(body.error ?? 'Could not switch reminders on.')
        return
      }
      setState('on')
    } catch {
      setError('Could not switch reminders on just now.')
    } finally {
      setBusy(false)
    }
  }

  async function turnOff() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const registration = await navigator.serviceWorker.ready
      const sub = await registration.pushManager.getSubscription()
      if (sub) {
        const { data: session } = await supabase.auth.getSession()
        const token = session.session?.access_token
        if (token) {
          await fetch('/api/push', {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ endpoint: sub.endpoint }),
          })
        }
        await sub.unsubscribe()
      }
      setState('off')
    } catch {
      setError('Could not switch reminders off just now.')
    } finally {
      setBusy(false)
    }
  }

  if (state === 'checking' || state === 'unsupported') return null

  /**
   * Put away for three days, and nothing shown at all -- not even a quiet
   * line. A manager who said not now has answered; leaving a trace of the
   * question behind is just the old version again.
   */
  if (putAway && (state === 'off' || state === 'dismissed' || state === 'needs-install')) {
    return null
  }

  /**
   * THE ONE THE SWEEP MISSED (chat 91).
   *
   * This line reads "Maiduguri FC away, 12:00" in the prompt that exists to
   * get a manager to kick-off on time -- and it was the last bare Lagos
   * time left in anything a manager sees. It is the worst possible place
   * for one: the whole point of the panel is the hour.
   *
   * Same instant, same formatter as every other kick-off now, so it says
   * "12:00 WAT · 11:00 your time" to a British manager in winter and
   * "12:00 WAT" to one in Lagos.
   */
  const when = nextMatch?.kickoff ? kickoffText(nextMatch.kickoff, zone) : null

  /** the reason to say yes, in the manager's own terms */
  const heading = why === 'after-talk' ? 'Catch the next one' : 'Be there for kick-off'

  const pitch =
    why === 'after-talk' ? (
      <>
        You were here to give that one. The talk only opens for a few minutes
        either side of the whistle, so the matches you are not watching are
        played without it. A reminder means you do not have to be watching.
      </>
    ) : nextMatch ? (
      <>
        <b>
          {nextMatch.opponent}
          {nextMatch.atHome ? ' at home' : ' away'}
          {when ? `, ${when}` : ''}
        </b>
        . The team talk opens shortly before kick-off and is worth up to fifteen
        morale &mdash; points, in practice. Miss it and you play without it.
      </>
    ) : (
      <>
        The team talk opens shortly before kick-off and is worth up to fifteen
        morale &mdash; points, in practice. Miss it and you play without it.
      </>
    )

  const putItAway = () => {
    snooze()
    setPutAway(true)
  }

  return (
    <div className="ce-alerts">
      {state === 'off' && (
        <div className="ce-askcard">
          <h3>{heading}</h3>
          <p>{pitch}</p>
          <div className="ce-askrow">
            <button className="ce-askyes" onClick={turnOn} disabled={busy}>
              {busy ? 'Just a moment' : 'Remind me'}
            </button>
            <button className="ce-askno" onClick={putItAway} disabled={busy}>
              Not now
            </button>
          </div>
        </div>
      )}

      {state === 'on' && (
        <p className="ce-alertnote">
          You will be told when the team talk opens.{' '}
          <button className="ce-alertlink" onClick={turnOff} disabled={busy}>
            Stop
          </button>
        </p>
      )}

      {state === 'needs-install' && (
        <div className="ce-askcard">
          <h3>{heading}</h3>
          <p>{pitch}</p>
          <p className="ce-alertnote">
            On iPhone, reminders only work once Tactix is on your home screen: tap Share, then
            <b> Add to Home Screen</b>, and open it from there.
          </p>
          <div className="ce-askrow">
            <button className="ce-askno" onClick={putItAway}>
              Not now
            </button>
          </div>
        </div>
      )}

      {state === 'dismissed' && (
        <div className="ce-askcard">
          <h3>{heading}</h3>
          <p className="ce-alertnote">
            You were not asked, or the question was closed. If tapping again shows nothing, your
            browser has stopped asking: open its settings for this site, turn Notifications on, and
            come back.
          </p>
          <div className="ce-askrow">
            <button className="ce-askyes" onClick={turnOn} disabled={busy}>
              {busy ? 'Just a moment' : 'Try again'}
            </button>
            <button className="ce-askno" onClick={putItAway} disabled={busy}>
              Not now
            </button>
          </div>
        </div>
      )}

      {state === 'blocked' && (
        <p className="ce-alertnote">
          Reminders are blocked for this site in your browser settings. Allow notifications there
          and come back.
        </p>
      )}

      {error && <p className="ce-alerterr">{error}</p>}

      <style>{css}</style>
    </div>
  )
}

const css = `
.ce-alerts { margin-top: 0; }

/* the ask, while it is still a question (chat 43). Night, December 2026:
   a violet edge where it was gold, and the game's one gradient on "yes". */
.ce-askcard {
  border: 1px solid var(--tx-rule, #34334D);
  border-left: 3px solid var(--tx-accent, #A78BFA);
  border-radius: 0.75rem;
  background: var(--tx-panel, #1B1A2E);
  padding: 0.85rem 0.95rem;
  margin: 0;
}
.ce-askcard h3 {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1rem;
  letter-spacing: 0.02em;
  margin: 0 0 0.3rem;
  color: var(--tx-accent, #A78BFA);
}
.ce-askcard p { margin: 0 0 0.7rem; font-size: 0.875rem; line-height: 1.45; color: var(--tx-muted, #ABA9C3); }
.ce-askcard p:last-of-type { margin-bottom: 0.7rem; }
.ce-askrow { display: flex; gap: 0.5rem; }
.ce-askyes {
  flex: 1;
  min-height: 2.75rem;
  border: 0;
  border-radius: 0.625rem;
  background: linear-gradient(90deg, #D6246E, #8B3DF0);
  color: #FFFFFF;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  cursor: pointer;
}
.ce-askno {
  min-height: 2.75rem;
  padding: 0 0.9rem;
  border: 1px solid var(--tx-rule, #34334D);
  border-radius: 0.625rem;
  background: var(--tx-panel2, #25243B);
  color: var(--tx-text, #F1F0F7);
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.875rem;
  cursor: pointer;
}
.ce-askyes:disabled, .ce-askno:disabled { opacity: 0.55; }
.ce-alertnote { margin: 0; font-size: 0.8125rem; color: var(--tx-muted, #ABA9C3); line-height: 1.4; }
.ce-alertlink {
  background: none;
  border: 0;
  padding: 0;
  color: var(--tx-accent, #A78BFA);
  text-decoration: underline;
  font: inherit;
  cursor: pointer;
}
.ce-alerterr { margin: 0.4rem 0 0; font-size: 0.8rem; color: var(--tx-low, #FB923C); }
`
