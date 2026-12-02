/**
 * Tactix FM — the sample advertisers, for judging the advertising faces
 *
 * THIS FILE IS NOT PRODUCTION ADVERTISING AND MUST NEVER BECOME IT.
 *
 * Everything in here is invented: the names are "Sample Advertiser N", every
 * face carries the word SAMPLE in the advertiser's own colours, and every
 * destination is example.com -- the address reserved by the IETF for exactly
 * this. Nothing is copied from the reference recording, nothing here is or
 * becomes a real advertiser, and `lib/pitchAds.ts` still ships with no
 * destinations and no artwork in it.
 *
 * WHY IT IS A MODULE OF ITS OWN rather than a block inside the development
 * pitch page. The rotation and the panel have to be judged on the real match
 * screen -- with the real 1x/2x/4x controls, the real stylesheet and a real
 * simulation underneath -- and that screen cannot import a page. So the
 * samples live here, and both the development pitch and the match page's
 * `?sampleads=1` hook read them from one place.
 *
 * It cannot reach a production build. The only import of it outside app/dev is
 * a dynamic one behind `process.env.NODE_ENV !== 'production'`, which the
 * bundler folds to a constant and drops. See app/match/[id]/page.tsx.
 */

import type { Advert, SlotId } from './pitchAds'

const art = (w: number, h: number, body: string) =>
  'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`,
  )

/** the artwork is XML, and an advertiser is allowed an ampersand in its name */
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export type Sample = {
  id: string
  sponsor: string
  line1: string
  line2: string
  cta: string
  bg: string
  deep: string
  strip: string
  label: string
  accent: string
  shape: 'disc' | 'wedge' | 'bars'
}

/**
 * One sample advert as artwork the shape of the HOARDING face.
 *
 * 240x255 is that face's own proportion, so the board's cover-crop has
 * nothing to crop and the whole advert is on the board.
 */
export function hoardingAd(s: Sample): Advert {
  const flash =
    s.shape === 'disc' ? `<circle cx="192" cy="198" r="48" fill="${s.accent}"/>`
      : s.shape === 'wedge'
        ? `<path d="M126 0 L182 0 L82 255 L26 255 Z" fill="${s.accent}" opacity="0.55"/>`
          + `<path d="M204 0 L260 0 L160 255 L104 255 Z" fill="${s.accent}" opacity="0.35"/>`
        : `<rect x="150" y="176" width="22" height="62" fill="${s.accent}"/>`
          + `<rect x="182" y="152" width="22" height="86" fill="${s.accent}" opacity="0.75"/>`
          + `<rect x="214" y="196" width="22" height="42" fill="${s.accent}" opacity="0.55"/>`

  return {
    id: s.id,
    sponsor: s.sponsor,
    body: `SAMPLE ADVERT · ${s.line1} ${s.line2}`,
    bg: s.bg,
    fg: '#FFFFFF',
    href: 'https://example.com',
    cta: s.cta,
    image: art(240, 255, `
      <rect width="240" height="255" fill="${s.bg}"/>
      <path d="M0 196 L240 172 L240 255 L0 255 Z" fill="${s.deep}"/>
      ${flash}
      <rect x="0" y="14" width="240" height="34" fill="${s.strip}"/>
      <text x="13" y="40" font-family="system-ui, sans-serif" font-size="21"
        font-weight="700" letter-spacing="2" fill="${s.label}">SAMPLE ADVERT</text>
      <text x="15" y="112" font-family="system-ui, sans-serif" font-size="52"
        font-weight="800" fill="#FFFFFF">${xml(s.line1)}</text>
      <text x="15" y="162" font-family="system-ui, sans-serif" font-size="36"
        font-weight="700" fill="${s.accent}">${xml(s.line2)}</text>
    `),
  }
}

/**
 * One sample advert as artwork the shape of a FREESTANDING STRUCTURE's face.
 *
 * The tower and the raised screen stand in the strip between the touchline
 * and the edge of the picture, which is about sixty-five units wide -- so
 * their faces are PORTRAIT, and artwork drawn for the landscape hoardings
 * would be cropped to a slice down the middle of itself. These are drawn at
 * the face's own proportion instead: a brand colour, a SAMPLE band, the name
 * stacked, and the call to action along the bottom where a real totem puts it.
 *
 * Everything is sized from the width, because width is what legibility
 * depends on and width is what the perspective is charging for.
 */
export function structureAd(s: Sample, w: number, h: number): Advert {
  const k = w / 160
  const stripY = 24 * k, stripH = 30 * k
  const l1 = stripY + stripH + 52 * k
  const l2 = l1 + 38 * k
  const ctaH = 36 * k
  const ctaY = h - ctaH - 14 * k
  const ctaW = Math.min(w - 20 * k, 132 * k)
  const flash =
    s.shape === 'disc'
      ? `<circle cx="${w * 0.72}" cy="${h * 0.63}" r="${w * 0.3}" fill="${s.accent}" opacity="0.85"/>`
      : s.shape === 'wedge'
        ? `<path d="M${w * 0.5} 0 L${w} 0 L${w * 0.44} ${h} L0 ${h} Z" fill="${s.accent}" opacity="0.26"/>`
        : `<rect x="${w * 0.14}" y="${h * 0.58}" width="${w * 0.14}" height="${h * 0.16}" fill="${s.accent}"/>`
          + `<rect x="${w * 0.36}" y="${h * 0.52}" width="${w * 0.14}" height="${h * 0.22}" fill="${s.accent}" opacity="0.75"/>`
          + `<rect x="${w * 0.58}" y="${h * 0.62}" width="${w * 0.14}" height="${h * 0.12}" fill="${s.accent}" opacity="0.55"/>`

  return {
    id: s.id,
    sponsor: s.sponsor,
    body: `SAMPLE ADVERT · ${s.line1} ${s.line2}`,
    bg: s.bg,
    fg: '#FFFFFF',
    href: 'https://example.com',
    cta: s.cta,
    image: art(w, h, `
      <rect width="${w}" height="${h}" fill="${s.bg}"/>
      <path d="M0 ${h * 0.74} L${w} ${h * 0.68} L${w} ${h} L0 ${h} Z" fill="${s.deep}"/>
      ${flash}
      <rect x="0" y="${stripY}" width="${w}" height="${stripH}" fill="${s.strip}"/>
      <text x="${10 * k}" y="${stripY + stripH * 0.74}" font-family="system-ui, sans-serif"
        font-size="${20 * k}" font-weight="700" letter-spacing="${2.5 * k}"
        fill="${s.label}">SAMPLE</text>
      <text x="${10 * k}" y="${l1}" font-family="system-ui, sans-serif"
        font-size="${34 * k}" font-weight="800" fill="#FFFFFF">${xml(s.line1)}</text>
      <text x="${10 * k}" y="${l2}" font-family="system-ui, sans-serif"
        font-size="${26 * k}" font-weight="700" fill="${s.accent}">${xml(s.line2)}</text>
      <rect x="${10 * k}" y="${ctaY}" width="${ctaW}" height="${ctaH}" rx="${4 * k}" fill="${s.accent}"/>
      <text x="${10 * k + ctaW / 2}" y="${ctaY + ctaH * 0.72}" text-anchor="middle"
        font-family="system-ui, sans-serif" font-size="${21 * k}" font-weight="800"
        fill="${s.bg}">${s.cta.toUpperCase()}</text>
    `),
  }
}

/* ------------------------------------------------------------------ *
 * THE ADVERTISERS. Twelve of them, three to every advertising face.
 *
 * Three a face is what makes a playlist worth looking at: enough to watch it
 * come round rather than take somebody's word that it does. The names are
 * short on the structures because a portrait face thirty-five units wide has
 * room for a word, not a sentence.
 * ------------------------------------------------------------------ */

const HOARDING_LEFT: Sample[] = [
  { id: 'sample-1', sponsor: 'Sample Advertiser One', line1: 'ZOBO', line2: '& CHILL',
    cta: 'Shop', bg: '#0F6B4F', deep: '#0B5540', strip: '#083F30', label: '#9FE0C2',
    accent: '#F2C14E', shape: 'disc' },
  { id: 'sample-3', sponsor: 'Sample Advertiser Three', line1: 'OKADA', line2: 'PARTS',
    cta: 'Visit', bg: '#8C3A1E', deep: '#6E2C15', strip: '#4E1E0E', label: '#F2C4A8',
    accent: '#F2A33C', shape: 'bars' },
  { id: 'sample-5', sponsor: 'Sample Advertiser Five', line1: 'SUYA', line2: 'ROYALE',
    cta: 'Shop', bg: '#1F2A44', deep: '#172034', strip: '#101729', label: '#AFC0E8',
    accent: '#E9A13B', shape: 'wedge' },
]

const HOARDING_RIGHT: Sample[] = [
  { id: 'sample-2', sponsor: 'Sample Advertiser Two', line1: 'ALAKE', line2: 'FABRICS',
    cta: 'Shop', bg: '#5B2A7A', deep: '#47205F', strip: '#3F1C55', label: '#E6C2F5',
    accent: '#F2A1C4', shape: 'wedge' },
  { id: 'sample-4', sponsor: 'Sample Advertiser Four', line1: 'HARMATTAN', line2: 'RADIO',
    cta: 'Visit', bg: '#0E5566', deep: '#0A4150', strip: '#073340', label: '#A6DCE8',
    accent: '#5FD4E8', shape: 'bars' },
  { id: 'sample-6', sponsor: 'Sample Advertiser Six', line1: 'KICK', line2: '& TURN',
    cta: 'Shop', bg: '#2F4A1E', deep: '#243A17', strip: '#1A2B10', label: '#C2E0A6',
    accent: '#C8E85F', shape: 'disc' },
]

const TOWER: Sample[] = [
  { id: 'sample-7', sponsor: 'Sample Advertiser Seven', line1: 'GARRI', line2: 'CO',
    cta: 'Shop', bg: '#7A2E2E', deep: '#5C2222', strip: '#431818', label: '#F0BEBE',
    accent: '#F2C14E', shape: 'disc' },
  { id: 'sample-8', sponsor: 'Sample Advertiser Eight', line1: 'IJEBU', line2: 'WATER',
    cta: 'Visit', bg: '#14557A', deep: '#0E405C', strip: '#0A3047', label: '#A9D8F0',
    accent: '#5FD4E8', shape: 'bars' },
  { id: 'sample-9', sponsor: 'Sample Advertiser Nine', line1: 'ANKARA', line2: 'LANE',
    cta: 'Shop', bg: '#6B2B6B', deep: '#521F52', strip: '#3D163D', label: '#EEC2EE',
    accent: '#F2A1C4', shape: 'wedge' },
]

const SCREEN: Sample[] = [
  { id: 'sample-10', sponsor: 'Sample Advertiser Ten', line1: 'PALM', line2: 'OIL',
    cta: 'Shop', bg: '#8A5A12', deep: '#68430D', strip: '#4D3109', label: '#F0D8A8',
    accent: '#F2E05F', shape: 'wedge' },
  { id: 'sample-11', sponsor: 'Sample Advertiser Eleven', line1: 'DANFO', line2: 'TYRES',
    cta: 'Visit', bg: '#2B3A5A', deep: '#1F2B44', strip: '#162032', label: '#B8C6E6',
    accent: '#E9A13B', shape: 'bars' },
  { id: 'sample-12', sponsor: 'Sample Advertiser Twelve', line1: 'CHOP', line2: 'LIFE',
    cta: 'Shop', bg: '#2E6B2E', deep: '#225222', strip: '#173B17', label: '#BEE8BE',
    accent: '#C8E85F', shape: 'disc' },
]

/** the house boards 047 seeds, so the preview shows what a real board carries */
export const HOUSE: Advert[] = [
  { id: 'house-1', sponsor: 'Tactix FM', body: 'TACTIX FM · MANAGE YOUR CLUB', bg: '#0B1712', fg: '#E9A13B' },
  { id: 'house-2', sponsor: 'Tactix FM', body: 'BRING A FRIEND · TACTIX FM', bg: '#0B1712', fg: '#EDE7D9' },
  { id: 'house-3', sponsor: 'Tactix FM', body: 'THE WINDOW IS OPEN · MAKE AN OFFER', bg: '#132019', fg: '#7CF2A8' },
  { id: 'house-4', sponsor: 'Tactix FM', body: 'TEAM TALKS WIN POINTS', bg: '#132019', fg: '#EDE7D9' },
  { id: 'house-5', sponsor: 'Tactix FM', body: 'ADVERTISE HERE', bg: '#E9A13B', fg: '#0B1712' },
  { id: 'house-6', sponsor: 'Tactix FM', body: 'TRAIN HARD · PLAY SUNDAY', bg: '#0B1712', fg: '#5FB3F2' },
]

/* ------------------------------------------------------------------ *
 * THE REAL BOOKING, FOR JUDGING THE FRAME LIGHT AGAINST REAL ARTWORK
 *
 * Tolz Kitchen is the first advertiser on the boards, and the light round a
 * tappable board was asked to be judged against it rather than against a
 * generated sample. These values are READ FROM the production record and
 * nothing here writes to it -- the row is untouched, and `image` points at
 * the advertiser's own artwork in public storage, the same file the live
 * board loads.
 *
 * It reproduces the live arrangement exactly, which is the point: Tolz alone
 * on city-left, so it never turns and the pulse happens once when the screen
 * opens; house messages on the faces around it, which must NOT light up; and
 * the tower and raised screen left unbooked, so an unsold face is in the
 * picture too.
 *
 * Development only. /dev/pitch is closed on the live site.
 * ------------------------------------------------------------------ */

export const TOLZ: Advert = {
  id: 'tolz-kitchen',
  sponsor: 'Tolz Kitchen',
  body: 'Tolz Kitchen - Shawarma',
  bg: '#0B1712',
  fg: '#5FB3F2',
  href: 'https://tolzkitchen.co.uk',
  image:
    'https://wsqkmdopnqsipteswngx.supabase.co/storage/v1/object/public/adverts/'
    + '977369b7-4299-46d7-84a1-acc06f26d9fc.jpg',
}

/** the live board, as it stands today: one advertiser among house messages */
export function tolzPlaylists(): Partial<Record<SlotId, Advert[]>> {
  return {
    'city-left': [TOLZ],
    far: [HOUSE[1], HOUSE[4]],
    'city-right': [HOUSE[5]],
    near: [{
      id: 'house-space', sponsor: 'Tactix FM',
      body: 'THIS SPACE AVAILABLE', bg: '#0B1712', fg: '#7CF2A8',
    }],
    // tower-left and screen-right deliberately absent: nothing is booked on
    // them in production either, and an unsold face belongs in the picture
  }
}

/**
 * WHAT GOES ON EVERY FACE, slot by slot.
 *
 *   the two hoardings     three sample advertisers each, taking turns
 *   the tower and screen  three sample advertisers each, portrait artwork
 *   the far board         two house boards, so a long face is seen turning
 *   the near board        ONE house board -- the static case, which must not
 *                         rotate, must not dissolve, and must look exactly
 *                         like a board always did
 *
 * Six faces, every one of them carrying something, which is what Ola asked
 * for: no face in the picture that looks like an empty frame.
 */
export function samplePlaylists(): Partial<Record<SlotId, Advert[]>> {
  return {
    far: [HOUSE[0], HOUSE[2]],
    near: [HOUSE[3]],
    'city-left': HOARDING_LEFT.map(hoardingAd),
    'city-right': HOARDING_RIGHT.map(hoardingAd),
    // the structures' own proportions, measured off `structures()` in
    // lib/pitchCity.ts: the tower's face is 35.2 x 74 stage units (1:2.10)
    // and the raised screen's is 36 x 56 (1:1.56). Drawn at the same ratio,
    // so the board's cover-crop has nothing to crop.
    'tower-left': TOWER.map((s) => structureAd(s, 160, 336)),
    'screen-right': SCREEN.map((s) => structureAd(s, 168, 261)),
  }
}

/**
 * EVERY FACE SOLD, which is the only arrangement that puts the frame light on
 * the FAR and NEAR hoardings.
 *
 * Those two are house boards in `samplePlaylists` on purpose -- they are
 * there to prove a long face turns and a single advert does not -- so this
 * borrows that arrangement and sells the two of them, by giving the house
 * copy somewhere to go. A destination is all `openable` asks for; no artwork
 * is needed to judge where the light falls.
 *
 * It exists because those two are the awkward pair: both have the playing
 * surface on their inside, and the near one is drawn OVER the turf edge, so
 * they are the two boards where the glow's clip is the only thing keeping the
 * light off the grass. If it behaves on these, it behaves.
 */
export function soldPlaylists(): Partial<Record<SlotId, Advert[]>> {
  const sold = (a: Advert): Advert => ({ ...a, href: 'https://example.com' })
  const base = samplePlaylists()
  return {
    ...base,
    far: (base.far ?? []).map(sold),
    near: (base.near ?? []).map(sold),
  }
}
