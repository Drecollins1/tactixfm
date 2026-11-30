/**
 * Tactix FM — the advertising boards round the pitch
 *
 * ONE CONFIGURATION SOURCE. The boards already had a server side --
 * /api/adverts calls `take_adverts` and counts an impression per viewing --
 * and that is reused unchanged. What was missing was everything the boards
 * need to be CLICKABLE: where each board physically is, what its accessible
 * name should be, and where it sends somebody. That lives here, so the canvas
 * that draws a board and the link that sits over it are working from the same
 * geometry and can never drift apart.
 *
 * This file builds no payment or advertiser-management system, and is not a
 * place to put one.
 *
 * A VACANT BOARD IS NOT A LINK. A slot with no advert in it paints "Advertise
 * here" and is rendered as plain text with no href and no tab stop. Sending
 * somebody to an invented destination because a space happened to be empty
 * would be worse than leaving it blank.
 */

import { STAGE_W, STAGE_H } from './pitchView'

/** What the server already returns, plus the two fields a link needs. */
export type Advert = {
  id: string
  /** the advertiser's name: the readable label, and the accessible name */
  sponsor: string
  /** the words painted across the board */
  body: string
  bg: string
  fg: string
  /** where it sends somebody. Absent or empty means the board is not a link. */
  href?: string | null
  /** optional artwork, drawn to fill the board instead of the flat colour */
  image?: string | null
}

export type SlotId = 'far' | 'near' | 'city-left' | 'city-right'

export type Board = {
  slot: SlotId
  /** the shape painted on the stage, clockwise from the top left */
  quad: [number, number][]
  /** the axis-aligned box that covers it, which is what the link sits on */
  box: { x: number; y: number; w: number; h: number }
  /** null when the slot is vacant */
  ad: Advert | null
}

/** What a vacant board says. It is never a link. */
export const VACANT = 'ADVERTISE HERE'

/**
 * WHERE A BOARD SENDS SOMEBODY — the one place a destination is configured.
 *
 * The `adverts` table (migration 047) holds a sponsor, the words and the
 * colours; it has no column for a link or for artwork, and adding one is a
 * migration and a production advertising change, neither of which belongs in
 * this piece of work. So the destination lives here instead, keyed by the
 * sponsor the server already returns, and the server side is reused exactly
 * as it is.
 *
 * IT SHIPS EMPTY, AND THAT IS DELIBERATE. Every board therefore renders as it
 * always did and none of them is a link until somebody puts a real
 * destination in this map. Inventing one so that the feature had something to
 * point at would be worse than shipping it switched off.
 *
 *   'Acme Bank': { href: 'https://example.com', image: '/ads/acme.png' },
 */
export const LINKS: Record<string, { href?: string; image?: string }> = {}

const box = (quad: [number, number][]) => {
  const xs = quad.map((q) => q[0])
  const ys = quad.map((q) => q[1])
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}

/**
 * WHERE THE BOARDS ARE.
 *
 * The far board used to run from one corner flag to the other, which is 484
 * of the stage's 820 units -- so on a phone it read as a short sign parked in
 * the middle of the picture rather than as the hoarding behind a goal. It now
 * runs past both corners to where the stands begin, and it is a trapezoid
 * rather than a rectangle: its lower edge is nearer the camera and therefore
 * wider, which is what makes it sit in the same world as the pitch instead of
 * floating on top of it.
 *
 * The near board is new. It spans the near touchline across the bottom of the
 * stage, below the turf and above everything the page puts underneath, and it
 * flares the other way for the same reason.
 *
 * The two city boards stand in the wedges either side of the pitch, clear of
 * the playing surface at every depth -- the pitch's left edge runs from
 * x=168 at the far line to x=12 at the near one, so a panel that ends at
 * x=140 by the time it reaches y=106 cannot overlap it.
 */
export function slots(): { slot: SlotId; quad: [number, number][] }[] {
  return [
    /*
      THE FAR BOARD, the full length of the far touchline and a little wider,
      sitting on the line rather than up in the sky: the strip above it is
      where the city shows.
    */
    {
      slot: 'far',
      quad: [[112, 22], [708, 22], [716, 56], [104, 56]],
    },
    /* THE NEAR BOARD, the full width of the near edge */
    {
      slot: 'near',
      quad: [[16, 458], [804, 458], [816, 502], [4, 502]],
    },
    /*
      THE TWO HOARDINGS, which Ola wants as the main feature.

      Each is a large face on its own posts, standing on the landscaped
      ground OUTSIDE the precinct -- the top half of each side, which is the
      only part wide enough to hold one. The inner edge is raised slightly so
      the face turns towards the camera the way the rest of the picture does.

      The numbers are checked against lib/pitchCity.ts's `edgeAt`, which is
      what decides where the playing surface ends: the inner edge of each
      face, and both posts beneath it, stay outside it at every depth they
      occupy. drawBoard clips to this quad, the clickable layer measures from
      it, and the frame is drawn round it, so the three can never disagree.
    */
    {
      slot: 'city-left',
      quad: [[6, 50], [102, 46], [102, 140], [6, 144]],
    },
    {
      slot: 'city-right',
      quad: [[STAGE_W - 102, 46], [STAGE_W - 6, 50], [STAGE_W - 6, 144], [STAGE_W - 102, 140]],
    },
  ]
}

/**
 * Put the adverts the server gave us into the slots.
 *
 * The far board is the biggest and the most watched, so it gets the first
 * advert. Whatever is left over fills the near board and then the two city
 * boards. Slots with nothing to show come back with `ad: null` and are
 * painted as vacant.
 *
 * Deterministic in the order the server returned, so the same viewing shows
 * the same board in the same place rather than shuffling under the viewer.
 */
export function boardsFor(adverts: Advert[] | undefined | null): Board[] {
  const list = (Array.isArray(adverts) ? adverts.filter(Boolean) : []).map((a) => {
    // the destination and the artwork come from the one config source; an
    // advert may also carry them itself, and its own values win
    const extra = LINKS[(a.sponsor || '').trim()] || {}
    return { ...a, href: a.href ?? extra.href ?? null, image: a.image ?? extra.image ?? null }
  })
  return slots().map((s, i) => ({
    slot: s.slot,
    quad: s.quad,
    box: box(s.quad),
    ad: list[i] ?? null,
  }))
}

/** Is this advert safe to turn into a link? */
export function linkOf(ad: Advert | null): string | null {
  if (!ad) return null
  const href = (ad.href || '').trim()
  if (!href) return null
  // only ever an ordinary web address: no javascript:, no data:, no mailto:
  if (!/^https?:\/\//i.test(href)) return null
  // a board inviting advertisers is not itself an advert, whatever is
  // configured against it: it must not carry somebody off to a destination
  if ((ad.body || '').trim().toUpperCase() === VACANT) return null
  return href
}

/** What a screen reader should say for a board. */
export function labelOf(ad: Advert | null): string {
  if (!ad) return `${VACANT}. This advertising board is empty.`
  const name = (ad.sponsor || '').trim() || 'an advertiser'
  return linkOf(ad)
    ? `Advertisement: ${name}. Opens in a new tab.`
    : `Advertisement: ${name}.`
}

export { STAGE_W, STAGE_H }
