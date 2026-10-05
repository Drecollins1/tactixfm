/**
 * Tactix FM — the service worker (chat 42)
 *
 * Served from /sw.js so it is registered at the site root and can therefore
 * control every page. It does one job: receive a push and show it, and open
 * the right page when it is tapped.
 *
 * It deliberately does NOT cache anything. A football management game whose
 * whole point is live matches and a sixty-minute team talk window must never
 * serve a manager a stale league table or a kick-off time from an hour ago.
 * Offline support is not what the manifest is here for -- being installed to
 * the home screen is, because iOS will not accept web push without it.
 */

self.addEventListener('install', () => {
  // take over straight away rather than waiting for every tab to close, so a
  // fix to this file reaches a manager on his next visit and not next week
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('push', (event) => {
  if (!event.data) return

  let payload = {}
  try {
    payload = event.data.json()
  } catch {
    payload = { title: 'Tactix FM', body: event.data.text() }
  }

  const title = payload.title || 'Tactix FM'
  event.waitUntil(
    self.registration.showNotification(title, {
      body: payload.body || '',
      icon: '/icon-192.png',
      badge: '/badge-96.png',
      vibrate: [90, 50, 90],
      // One reminder per match replaces the last rather than stacking: a
      // manager who left his phone alone should not come back to six of them.
      tag: payload.tag || 'tactix',
      renotify: true,
      data: { url: payload.url || '/dashboard' },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || '/dashboard'

  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      // if the game is already open somewhere, bring that to the front rather
      // than opening a second copy of it
      for (const client of all) {
        if ('focus' in client) {
          await client.focus()
          if ('navigate' in client) {
            try {
              await client.navigate(url)
            } catch {
              // a cross-origin or closing tab; focusing it is enough
            }
          }
          return
        }
      }
      await self.clients.openWindow(url)
    })(),
  )
})
