import type { MetadataRoute } from 'next'

/**
 * Tactix FM — the web app manifest (chat 42)
 *
 * This is what lets a manager keep Tactix on his home screen instead of
 * remembering a URL, and it is not optional for notifications: iOS will not
 * accept web push at all until the app has been installed to the home screen.
 * Android will, but an installed app is still what gets opened.
 *
 * `display: standalone` drops the browser chrome, which matters more here than
 * in most web apps.
 *
 * `orientation: landscape` (December 2026): the game is played sideways, the
 * way FM Touch is. An installed Android app opens turned; components/
 * OrientationGate.tsx does the rest, including letting login and signup turn
 * upright again. iOS ignores this key entirely, which is why the gate exists.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Tactix FM',
    short_name: 'Tactix',
    description: 'Take over a club and build an empire.',
    start_url: '/dashboard',
    display: 'standalone',
    orientation: 'landscape',
    // the backdrop the game already uses on a wide screen, so the splash
    // screen and the app do not flash white at each other on opening
    background_color: '#0D0B1E',
    theme_color: '#0D0B1E',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      // Android crops an icon to its launcher's shape; this one keeps the mark
      // well inside the circle so it cannot be cut off
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
