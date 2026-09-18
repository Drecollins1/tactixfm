/**
 * Tactix FM — telling two sides apart  (lib/kits.ts)
 *
 * Da Newbreed play in #0000ff at home. BamiTa's away kit is #0000ff. On the
 * pitch that was 22 identical blue dots and no way to follow the match
 * (chat 41, Ola's phone test).
 *
 * Real football solves this the same way: the visiting side changes. So the
 * away club's kits are tried in turn against the home colour, and if neither
 * is far enough away, a neutral is used. The home side never changes -- a
 * manager should always see his own club in its own colour at home.
 *
 * "Far enough" is measured in plain RGB distance. It is not a perceptual
 * colour model, but it does not need to be: it only has to answer "could a
 * person tell these apart on a small green pitch?".
 */

/** Anything closer than this reads as the same colour at dot size. */
const TOO_CLOSE = 110

/** Neutrals to fall back on, tried in order. */
const NEUTRALS = ['#EDE7D9', '#14100A', '#E9A13B']

function rgb(hex: string): [number, number, number] {
  const h = (hex ?? '').replace('#', '').trim()
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
  const n = Number.parseInt(full, 16)
  if (!Number.isFinite(n) || full.length !== 6) return [0, 0, 0]
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** How far apart two colours look. 0 is identical, ~441 is black to white. */
export function colourGap(a: string, b: string): number {
  const [r1, g1, b1] = rgb(a)
  const [r2, g2, b2] = rgb(b)
  return Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2)
}

/**
 * What the visiting side should wear against this home colour.
 *
 * Their own away kit first, then their home kit, then a neutral. The result is
 * always something a person can tell apart from the home side.
 */
export function awayKitAgainst(
  homeKit: string,
  awayAway: string | null | undefined,
  awayHome: string | null | undefined,
): string {
  const tries = [awayAway, awayHome, ...NEUTRALS].filter(Boolean) as string[]
  for (const kit of tries) {
    if (colourGap(homeKit, kit) >= TOO_CLOSE) return kit
  }
  // nothing fits: pick whichever of the neutrals is furthest away
  return NEUTRALS.reduce((best, k) =>
    colourGap(homeKit, k) > colourGap(homeKit, best) ? k : best,
  )
}
