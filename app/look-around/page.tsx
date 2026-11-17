/**
 * Tactix FM — have a look around  (/look-around)
 *
 * THE PUBLIC DOOR, and it stays public. /dev/market, /dev/tactics and
 * /dev/match are closed on the live deployment because invented business
 * under a real club's name reads as news. This page is the opposite case
 * and is open on purpose: every club, player, result and price in it is
 * invented and labelled, which is what makes it safe to show a stranger.
 *
 * Nothing is fetched here. The page is static, the preview is a client
 * component, and the club it lends out is a constant -- so a visitor
 * arrives on a running match without waiting for a database.
 */

import type { Metadata } from 'next'
import LookAround from './LookAround'

export const metadata: Metadata = {
  title: 'Have a look around · Tactix FM',
  description:
    'Take a demo club for a few minutes: watch a live match, change your '
    + 'shape, read the league and go shopping. No account needed.',
}

export default function Page() {
  return <LookAround />
}
