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

import { STAGE_W, STAGE_H, corners } from './pitchView'
import { structures } from './pitchCity'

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
  /**
   * The word on the button in the advert panel: 'Visit' unless the advertiser
   * is selling something, in which case 'Shop'. It is only ever a word -- the
   * destination is `href` and nothing here can change it.
   */
  cta?: string | null
}

/**
 * SIX ADVERTISING FACES.
 *
 * Four of them are boards in the ground: the full-length far and near boards
 * and the two big hoardings on their posts. The other two are the faces on
 * the freestanding structures either side -- the tower and the raised screen
 * -- whose geometry comes from lib/pitchCity.ts, because that is what draws
 * the things they are the front of.
 */
export type SlotId = 'far' | 'near' | 'city-left' | 'city-right' | 'tower-left' | 'screen-right'

export type Board = {
  slot: SlotId
  /** the shape painted on the stage, clockwise from the top left */
  quad: [number, number][]
  /** the axis-aligned box the face is painted into */
  box: { x: number; y: number; w: number; h: number }
  /**
   * WHAT A THUMB LANDS ON, which is not always the face.
   *
   * On a board it is the face. On a structure it is the WHOLE STRUCTURE --
   * body, visible side, legs and all -- because the face itself is about
   * seventeen CSS pixels across on a phone and a seventeen-pixel target is a
   * mis-tap waiting to happen. The artwork is painted into `box`; the tap is
   * taken on this.
   */
  hit: { x: number; y: number; w: number; h: number }
  /**
   * THE PLAYLIST ON THIS FACE, in the order it takes turns. Empty means the
   * slot is vacant; one entry means a static board that never changes. The
   * turning of it belongs to lib/adRotation.ts -- this is only the list.
   */
  ads: Advert[]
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
 * THE PITCH'S OWN EDGES, at any row down the screen.
 *
 * The playing surface is a quad: its left edge runs from `farLeft` to
 * `nearLeft` and its right edge from `farRight` to `nearRight`, and both are
 * straight lines, which is the whole of this projection's perspective. So the
 * x of either edge at screen row `y` is one interpolation, and `t` is allowed
 * to go NEGATIVE -- above the far line there is no pitch, but the lines that
 * define it carry on, and that is exactly where a board standing behind the
 * far touchline has to put its top edge if it is to sit in the same world.
 *
 * Anything that must line up with the pitch measures itself with these rather
 * than carrying its own copy of the numbers.
 */
function pitchLeftAt(c: ReturnType<typeof corners>, y: number): number {
  const t = (y - c.farLeft.y) / (c.nearLeft.y - c.farLeft.y)
  return c.farLeft.x + (c.nearLeft.x - c.farLeft.x) * t
}

function pitchRightAt(c: ReturnType<typeof corners>, y: number): number {
  const t = (y - c.farRight.y) / (c.nearRight.y - c.farRight.y)
  return c.farRight.x + (c.nearRight.x - c.farRight.x) * t
}

/**
 * WHERE THE BOARDS ARE.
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
export function slots(): { slot: SlotId; quad: [number, number][]; hit?: [number, number][] }[] {
  const c = corners()
  /*
    THE FAR BOARD, BETWEEN THE TWO FAR CORNERS AND NOT A UNIT PAST THEM.

    It used to be written out as four hand-set numbers -- 112, 708, 716, 104
    -- which had it overhanging the corner flags by about sixty-four units a
    side, sticking out into the precinct at both ends like a sign resting on
    top of the picture (Ola's screenshot, both ends circled).

    Now its bottom edge IS the far touchline: `pitchLeftAt`/`pitchRightAt` at
    the corners' own row, which returns the corners themselves. Its top edge
    is the same two lines carried 34 units further away, so the board narrows
    with the pitch instead of flaring against it. No width of its own to drift
    out of step -- move the pitch and the board moves with it.
  */
  const FAR_TOP = 22
  const farBase = c.farLeft.y
  return [
    {
      slot: 'far',
      quad: [
        [pitchLeftAt(c, FAR_TOP), FAR_TOP],
        [pitchRightAt(c, FAR_TOP), FAR_TOP],
        [c.farRight.x, farBase],
        [c.farLeft.x, farBase],
      ],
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
    /*
      THE TWO FREESTANDING STRUCTURES' FACES.

      Not written out here, because they are the front of something another
      file draws. `structures()` in lib/pitchCity.ts decides where the tower
      and the raised screen stand and how big they are -- measured against the
      same `edgeAt` as everything else in the precinct -- and hands back both
      the face to paint into and the whole structure to take the tap on. Two
      copies of that arithmetic would be two chances for the advert and the
      thumb to end up in different places.
    */
    ...structures(corners()).map((s) => ({ slot: s.slot as SlotId, quad: s.face, hit: s.hit })),
  ]
}

/**
 * The order slots are dealt into, best board first.
 *
 * THE STRUCTURES ARE NOT IN IT, and that is deliberate. Their faces are
 * portrait and about thirty-six units across, so what works on them is
 * ARTWORK -- a tall totem drawn for that shape -- and `public.adverts` has no
 * column for artwork today (see ADVERT-SCHEMA-PROPOSAL.md). An advert that is
 * four words and two colours dealt onto a face that size autofits down to
 * about seven pixels on a phone, which is exactly the unreadable sign this
 * whole piece of work was a reaction to. So until there is artwork to put on
 * them, the structures show their unsold face and nothing is dealt there.
 * They carry a playlist only when one is handed in explicitly.
 */
const DEAL: SlotId[] = ['far', 'city-left', 'city-right', 'near']

function dressed(adverts: Advert[] | undefined | null): Advert[] {
  return (Array.isArray(adverts) ? adverts.filter(Boolean) : []).map((a) => {
    // the destination and the artwork come from the one config source; an
    // advert may also carry them itself, and its own values win
    const extra = LINKS[(a.sponsor || '').trim()] || {}
    return { ...a, href: a.href ?? extra.href ?? null, image: a.image ?? extra.image ?? null }
  })
}

/**
 * Put the adverts the server gave us into the slots, as PLAYLISTS.
 *
 * A face holds a list that takes turns rather than one advert, so the dealing
 * goes round the four slots and then round again: the far board is the
 * biggest and the most watched so it takes the first advert, the two
 * hoardings take the next two, the near board the fourth, and a fifth advert
 * starts a second turn on the far board. `take_adverts` already returns
 * least-shown first, so the dealing spreads the least-shown adverts across
 * the best faces instead of burying them behind a longer playlist.
 *
 * Deterministic in the order the server returned, so the same viewing shows
 * the same advert on the same face at the same moment rather than shuffling
 * under the viewer.
 *
 * `playlists` overrides a slot outright, and is how the development pitch
 * shows a rotation without any of it touching production advertising. It is
 * not read anywhere in the live path.
 */
export function boardsFor(
  adverts: Advert[] | undefined | null,
  playlists?: Partial<Record<SlotId, Advert[]>>,
): Board[] {
  const list = dressed(adverts)
  const dealt: Record<string, Advert[]> = {}
  for (const d of DEAL) dealt[d] = []
  list.forEach((a, i) => { dealt[DEAL[i % DEAL.length]].push(a) })

  return slots().map((s) => ({
    slot: s.slot,
    quad: s.quad,
    box: box(s.quad),
    hit: box(s.hit ?? s.quad),
    ads: playlists?.[s.slot] ? dressed(playlists[s.slot]) : (dealt[s.slot] ?? []),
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

/**
 * Where in the ground this face is, in words.
 *
 * The advert panel says it under the advertiser's name, and it has to be
 * true: calling the tower a hoarding in the one place a manager reads the
 * advert properly is a small lie that makes the whole panel feel generated.
 */
export function placeOf(slot: SlotId): string {
  switch (slot) {
    case 'far': return 'The board behind the far goal'
    case 'near': return 'The board along the near touchline'
    case 'tower-left': return 'The advertising tower'
    case 'screen-right': return 'The raised screen'
    default: return 'A pitch-side hoarding'
  }
}

/** The advertiser's name, or something honest when there isn't one. */
export function nameOf(ad: Advert | null): string {
  return (ad?.sponsor || '').trim() || 'an advertiser'
}

/**
 * Is there anything in the advert panel this board has not already shown?
 *
 * Artwork there is room to see properly, or a destination to offer. An advert
 * that is a colour and four words going nowhere is not worth a tap -- and on
 * production today that is every advert, because `adverts` has no column for
 * either. Those boards therefore stay exactly as they have always been: paint
 * on a canvas, announced but not interactive.
 */
export function openable(ad: Advert | null): boolean {
  return !!ad && !!(ad.image || linkOf(ad))
}

/**
 * What a screen reader should say for a board.
 *
 * Tapping an openable board opens the advert's own panel rather than leaving
 * the game, so that is what the label promises -- and a board that is not
 * openable promises nothing, because a label that says "opens the advert" on
 * something with no tab stop and no handler is a lie told to exactly the
 * people least able to check it.
 */
export function labelOf(ad: Advert | null, count = 1, index = 0, slot?: SlotId): string {
  if (!ad) {
    /*
      A vacant BOARD has the words ADVERTISE HERE painted across it, so that
      is what it is read as. A vacant STRUCTURE has no words on it at all --
      see `face` in lib/pitchCity.ts, which leaves the panel blank because
      four words on a face that size come out at seven pixels -- so reading
      it out a sign that is not there would be describing the wrong picture.
    */
    const wordless = slot === 'tower-left' || slot === 'screen-right'
    return wordless
      ? `${placeOf(slot!)}: an empty advertising face.`
      : `${VACANT}. This advertising board is empty.`
  }
  const of = count > 1 ? `, ${index + 1} of ${count} taking turns` : ''
  return `Advertisement: ${nameOf(ad)}${of}.${openable(ad) ? ' Opens the advert.' : ''}`
}

export { STAGE_W, STAGE_H }
