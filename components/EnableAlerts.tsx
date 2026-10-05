'use client'

/**
 * Tactix FM — turning on kick-off reminders (chat 42)
 *
 * Sits on the dashboard. It asks once, quietly, and then gets out of the way:
 * once a manager has allowed or refused, it shows a single line he can use to
 * change his mind and nothing more.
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

export default function EnableAlerts() {
  const [state, setState] = useState<State>('checking')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const look = useCallback(async () => {
    try {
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
  }, [])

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

  return (
    <div className="ce-alerts">
      {state === 'off' && (
        <button className="ce-alertbtn" onClick={turnOn} disabled={busy}>
          {busy ? 'Just a moment' : 'Remind me before kick-off'}
        </button>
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
        <p className="ce-alertnote">
          To be reminded before kick-off, add Tactix to your home screen: tap Share, then
          <b> Add to Home Screen</b>, and open it from there.
        </p>
      )}

      {state === 'dismissed' && (
        <>
          <button className="ce-alertbtn" onClick={turnOn} disabled={busy}>
            {busy ? 'Just a moment' : 'Try again'}
          </button>
          <p className="ce-alertnote">
            You were not asked, or the question was closed. If tapping again shows nothing, your
            browser has stopped asking: open its settings for this site, turn Notifications on, and
            come back.
          </p>
        </>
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
.ce-alerts { margin-top: 0.75rem; }
.ce-alertbtn {
  width: 100%;
  min-height: 44px;
  padding: 0.6rem 0.8rem;
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 0.6rem;
  background: rgba(255, 255, 255, 0.06);
  color: inherit;
  font-size: 0.86rem;
  cursor: pointer;
}
.ce-alertbtn:disabled { opacity: 0.55; }
.ce-alertnote { margin: 0; font-size: 0.78rem; opacity: 0.8; line-height: 1.4; }
.ce-alertlink {
  background: none;
  border: 0;
  padding: 0;
  color: inherit;
  text-decoration: underline;
  font: inherit;
  cursor: pointer;
}
.ce-alerterr { margin: 0.4rem 0 0; font-size: 0.76rem; color: #ffb4a8; }
`
