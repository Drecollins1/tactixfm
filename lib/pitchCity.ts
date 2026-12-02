/**
 * Tactix FM — the advertising precinct the ground stands in
 *
 * WHAT THIS IS NOW, AND WHAT IT WAS. The first version of this file was a
 * bright miniature town: pale lime grass, cream houses with coloured roofs,
 * a blue sky. Ola rejected it, and the reason is worth keeping written down:
 * the reference he gave was a lesson in DIMENSION -- objects with sides,
 * supports and shadows, seen from one consistent camera -- and it was taken
 * as a lesson in colour. Tactix FM is deep green, charcoal and warm gold.
 * A cream town belongs to somebody else's game.
 *
 * And there are no houses. Nobody comes to a football ground to look at
 * housing. What stands round the pitch is what would stand round a pitch
 * that sells advertising: framed screens, raised boards and advertising
 * towers, a few of them, each big enough to read as a structure -- not a
 * scattering of signs too small to be anything.
 *
 * WHAT IS DRAWN, FROM THE BACK FORWARDS
 *
 *   sky  ->  distant skyline  ->  the apron  ->  the precinct and its kerb
 *   ->  the advertising structures, planting and trees  ->  the main
 *   hoardings' posts and shadows
 *
 * and then the caller paints the hoarding faces, the turf, the markings, the
 * goals, the players and the ball on top of all of it.
 *
 * TWO RULES, AND THEY ARE NOT NEGOTIABLE
 *
 * 1. Nothing here may cover the football. Every shape is drawn BEFORE the
 *    turf, so even a mistake in the geometry ends up underneath the playing
 *    surface rather than over a player. That is a property of the paint
 *    order, not of how carefully the numbers were chosen.
 * 2. It is scenery. Nothing in it moves, nothing in it is as bright as the
 *    ball, and the only green allowed to be vivid is the pitch.
 *
 * THE ONE GOLD LINE. The kerb round the playing surface is the single warm
 * gold stroke in the picture. It is what makes the ground read as a Tactix
 * ground rather than a dark field: everything else outside the touchline is
 * charcoal and deep green, so the eye goes to the gold ring and then to the
 * turf inside it.
 *
 * It is deterministic: one fixture id gives one precinct, every time. Scenery
 * that rearranged itself between refreshes would be worse than no scenery.
 */

import { STAGE_W, STAGE_H } from './pitchView'
import { type Weather } from './pitchWeather'

export type Corners = {
  farLeft: { x: number; y: number }
  farRight: { x: number; y: number }
  nearLeft: { x: number; y: number }
  nearRight: { x: number; y: number }
}

/** a tiny deterministic generator, so one seed gives one precinct */
function rng(seed: number) {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13; s >>>= 0
    s ^= s >> 17
    s ^= s << 5; s >>>= 0
    return s / 4294967296
  }
}

export function seedOf(id: string | null | undefined): number {
  let h = 0x811c9dc5
  const s = id || 'tactix'
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/**
 * THE PALETTE, which is the match screen's own.
 *
 *   --pitch  #0B1712   --raised #132019   --rule #26372D
 *   --cream  #EDE7D9   --muted  #869A8D   --lamp #E9A13B
 *
 * Daylight keeps the sky lit -- deep green-blue overhead down to a warm gold
 * band at the horizon, which is what puts light into the scene without
 * putting a different game's colours into it. The structures are charcoal
 * with gold frames, so they stand against that band as shapes with edges.
 *
 * Rain is the same precinct under cloud: every colour is the daylight one
 * pulled towards a cold grey and the gold taken down, rather than a second
 * set of colours that could drift away from the first.
 */
type Palette = {
  skyTop: string; skyMid: string; skyLow: string
  far: string; mid: string
  apron: string; apronAlt: string; apronDeep: string; apronPatch: string
  concourse: string; kerb: string
  faceDark: string; faceFlash: string
  bodyFront: string; bodyLit: string; bodyShade: string
  gold: string; goldLow: string
  post: string
  canopy: string; canopyShade: string; trunk: string
  hedge: string
  shadow: string
}

const DAY: Palette = {
  skyTop: '#235C67', skyMid: '#8FBBB4', skyLow: '#E8D2A8',
  far: '#2E4F49', mid: '#213C37',
  apron: '#1B3326', apronAlt: '#2A5038', apronDeep: '#1A2E20', apronPatch: 'rgba(188,226,150,0.07)',
  concourse: '#242E2A', kerb: '#C08A33',
  faceDark: '#0F1915', faceFlash: 'rgba(233,161,59,0.26)',
  bodyFront: '#1E2A24', bodyLit: '#2A3830', bodyShade: '#141D18',
  gold: '#E9A13B', goldLow: '#A9762B',
  post: '#121A16',
  canopy: '#2F6B44', canopyShade: '#215032', trunk: '#2A2219',
  hedge: '#2C5E3C',
  shadow: 'rgba(6,14,10,0.34)',
}

const WET: Palette = {
  skyTop: '#3A4A50', skyMid: '#6F8086', skyLow: '#9AA39C',
  far: '#36443F', mid: '#2A3732',
  apron: '#1C2A22', apronAlt: '#243A2C', apronDeep: '#141F19', apronPatch: 'rgba(170,196,180,0.05)',
  concourse: '#262C29', kerb: '#8A7340',
  faceDark: '#121A17', faceFlash: 'rgba(200,170,120,0.16)',
  bodyFront: '#1F2824', bodyLit: '#28322D', bodyShade: '#161D19',
  gold: '#B8894A', goldLow: '#7E6232',
  post: '#141A17',
  canopy: '#2A5A3B', canopyShade: '#1F442C', trunk: '#272019',
  hedge: '#22442F',
  shadow: 'rgba(6,12,9,0.40)',
}

/**
 * OVERCAST. The blue is drained out of the sky and the warm band at the
 * horizon cools off, but nothing goes dark: this is a flat grey afternoon,
 * not dusk. The gold on the hoardings is left alone -- it is the one thing in
 * the scene that is lit from within rather than by the sun.
 */
const CLOUD: Palette = {
  skyTop: '#3F4C55', skyMid: '#828F96', skyLow: '#B6BCB5',
  far: '#2F4A45', mid: '#223B36',
  apron: '#1C3327', apronAlt: '#294C37', apronDeep: '#1A2E21', apronPatch: 'rgba(188,218,160,0.06)',
  concourse: '#262E2B', kerb: '#A88342',
  faceDark: '#111A16', faceFlash: 'rgba(224,170,90,0.20)',
  bodyFront: '#1F2A25', bodyLit: '#293630', bodyShade: '#151D19',
  gold: '#D5964A', goldLow: '#9B6F2E',
  post: '#131A17',
  canopy: '#2C6440', canopyShade: '#204B30', trunk: '#292118',
  hedge: '#2A573A',
  shadow: 'rgba(6,13,10,0.26)',
}

/**
 * HARMATTAN. Dust, so everything warms and -- more tellingly -- everything
 * DISTANT pales towards the colour of the sky. The far band and the skyline
 * are lifted most, the near apron least, which is what gives the ground its
 * depth under haze. Shadows go weak because there is no hard sun to cast
 * them.
 */
const HAZE: Palette = {
  skyTop: '#8A7E63', skyMid: '#BCA981', skyLow: '#D9C49A',
  far: '#4A5742', mid: '#35422F',
  apron: '#26341F', apronAlt: '#36502F', apronDeep: '#1F2B1B', apronPatch: 'rgba(222,208,150,0.07)',
  concourse: '#2F3129', kerb: '#BE9247',
  faceDark: '#19190F', faceFlash: 'rgba(236,196,120,0.22)',
  bodyFront: '#2A2E20', bodyLit: '#373B29', bodyShade: '#1D2017',
  gold: '#E2A94F', goldLow: '#A87C33',
  post: '#1A1A11',
  canopy: '#3C6440', canopyShade: '#2C4C30', trunk: '#332818',
  hedge: '#355A3A',
  shadow: 'rgba(30,22,8,0.22)',
}

function paletteFor(weather: Weather): Palette {
  switch (weather) {
    case 'rain': return WET
    case 'cloudy': return CLOUD
    case 'harmattan': return HAZE
    default: return DAY
  }
}

/**
 * How far out the scenery has to stay, at a given depth down the screen.
 *
 * The precinct is the pitch quad pushed outwards a little. This returns the
 * x of its left-hand edge at screen row `y`; the right-hand edge is the
 * mirror of it. Every structure, post, tree and hedge is placed against this,
 * which is why nothing has to be checked by eye to know it is off the
 * playing surface.
 */
export function edgeAt(c: Corners, y: number): number {
  const topX = c.farLeft.x - 16, topY = c.farLeft.y - 6
  const botX = c.nearLeft.x - 22, botY = c.nearLeft.y + 10
  const t = Math.max(0, Math.min(1, (y - topY) / (botY - topY)))
  return topX + (botX - topX) * t
}

/* ------------------------------------------------------------------ *
 * WHERE THE FREESTANDING STRUCTURES STAND, AND WHERE THEIR FACES ARE
 *
 * This is the ONE source for it. The body of each structure is drawn from
 * these numbers, the advertising face on it is painted from these numbers by
 * the board code, the gold frame is stroked round these numbers and the thumb
 * lands on these numbers. Four things that must agree, agreeing because they
 * are reading the same function rather than four copies of the same
 * arithmetic.
 *
 * THE ARITHMETIC IS NOT NEGOTIABLE, and it is worth writing down because it
 * is what decides how big these faces can ever be. The strip between the
 * touchline and the edge of the picture is about sixty-five units wide where
 * they stand; a structure needs its own width plus the depth of the side you
 * can see; and the pitch's width is not for sale. So each face is PORTRAIT
 * and about thirty-six units across -- roughly seventeen CSS pixels on a
 * phone. Height is the one dimension the perspective is not charging for,
 * which is why both of them are tall, and why the top of each is held just
 * below the hoardings' feet rather than reaching up behind them.
 * ------------------------------------------------------------------ */

/** both structures stand on this row, where the precinct is still deep enough */
const BASE = 272
/**
 * Tall, but not tall enough to reach y=170.
 *
 * The hoardings' posts are painted AFTER the precinct, because a post is
 * nearer the camera than the ground behind it. Their feet are at y=170. A
 * structure whose cap or lip climbs above that line gets a post foot painted
 * across it -- the near thing in front of the far thing, which is backwards,
 * since a structure standing at y=272 is nearer the camera than a hoarding
 * standing at y=144. So both of these are held below it, cap and all.
 */
const TOWER_H = 94
const SCREEN_H = 62
/** how far the raised screen is held off the ground by its legs */
const SCREEN_LIFT = 30

export type StructureSlot = 'tower-left' | 'screen-right'

export type Structure = {
  slot: StructureSlot
  kind: 'tower' | 'raised'
  cx: number
  groundY: number
  w: number
  h: number
  /** which way the visible side faces: always towards the middle of the picture */
  dir: 1 | -1
  /** the advertising face, axis aligned, clockwise from the top left */
  face: [number, number][]
  /** the whole structure, which is what a thumb may land on */
  hit: [number, number][]
  /** the highest row anything on this structure is actually PAINTED on */
  top: number
}

const rect = (x: number, y: number, w: number, h: number): [number, number][] =>
  [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]

export function structures(c: Corners): Structure[] {
  const room = edgeAt(c, BASE)
  const out: Structure[] = []

  /*
    The widest face that fits. The visible side of a structure sticks out
    towards the middle by a fraction of its width -- 0.34 for the tower, 0.22
    for the raised screen -- and THAT has to be inside the edge too. A
    structure whose body clears the precinct but whose visible side does not
    is still a structure standing on the pitch. Below 24 units wide there is
    nothing worth standing there, and the side gets planting instead.
  */
  const tw = Math.min(42, (room - 10) / 1.34)
  if (tw >= 24) {
    const cx = 4 + tw / 2
    const topY = BASE - TOWER_H
    const sw = tw * 0.34, sh = TOWER_H * 0.07
    out.push({
      slot: 'tower-left', kind: 'tower', cx, groundY: BASE, w: tw, h: TOWER_H, dir: 1,
      // inset 3 either side, 11 off the top to clear the gold crown band
      face: rect(cx - tw / 2 + 3, topY + 11, tw - 6, TOWER_H - 20),
      hit: rect(cx - tw / 2 - 2, topY - sh - 2, tw + sw + 4, TOWER_H + sh + 6),
      top: topY - sh,   // the back edge of the cap
    })
  }

  const sw2 = Math.min(42, (room - 10) / 1.22)
  if (sw2 >= 24) {
    const cx = STAGE_W - (4 + sw2 / 2)
    const bottom = BASE - SCREEN_LIFT
    const topY = bottom - SCREEN_H
    const side = sw2 * 0.22, sh = SCREEN_H * 0.16
    out.push({
      slot: 'screen-right', kind: 'raised', cx, groundY: BASE, w: sw2, h: SCREEN_H, dir: -1,
      face: rect(cx - sw2 / 2 + 3, topY + 3, sw2 - 6, SCREEN_H - 6),
      // the legs are part of the structure, so the hit area runs to the ground
      hit: rect(cx - sw2 / 2 - side - 2, topY - sh - 4, sw2 + side + 4, BASE - topY + sh + 6),
      top: Math.min(topY - sh, topY - 3),   // the back of the side, or the gold lip
    })
  }

  return out
}

/** the sky, and the light in it */
export function drawSky(ctx: CanvasRenderingContext2D, weather: Weather, horizon: number) {
  const p = paletteFor(weather)
  const g = ctx.createLinearGradient(0, 0, 0, horizon)
  g.addColorStop(0, p.skyTop)
  g.addColorStop(0.62, p.skyMid)
  g.addColorStop(1, p.skyLow)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, STAGE_W, horizon)

  /*
    THE SUN, AND HOW MUCH OF IT GETS THROUGH.

    Sunny keeps the hard little halo it always had -- it is the reason every
    shadow below falls down and to the left, so softening it would leave the
    shadows unexplained. Rain and cloud have no visible sun at all. The
    harmattan has the most characteristic one: a disc you can look straight
    at, wide and weak, because the dust spreads it right across that corner
    of the sky instead of hiding it.
  */
  const sx = STAGE_W * 0.82, sy = 16
  if (weather === 'sunny') {
    const halo = ctx.createRadialGradient(sx, sy, 0, sx, sy, 150)
    halo.addColorStop(0, 'rgba(255,238,198,0.62)')
    halo.addColorStop(1, 'rgba(255,238,198,0)')
    ctx.fillStyle = halo
    ctx.fillRect(sx - 150, sy - 150, 300, 300)
  } else if (weather === 'harmattan') {
    const halo = ctx.createRadialGradient(sx, sy, 0, sx, sy, 230)
    halo.addColorStop(0, 'rgba(255,232,176,0.40)')
    halo.addColorStop(0.45, 'rgba(252,224,168,0.16)')
    halo.addColorStop(1, 'rgba(250,220,164,0)')
    ctx.fillStyle = halo
    ctx.fillRect(sx - 230, sy - 230, 460, 460)
  }
}

/**
 * THE DISTANT SKYLINE, above the far board.
 *
 * Two bands of towers in deep green-charcoal, dark against the warm band at
 * the horizon. They are the only thing in the picture allowed to be a
 * silhouette: close up a structure has a side and a frame, but at this
 * distance a shape is all a tower is.
 */
export function drawSkyline(
  ctx: CanvasRenderingContext2D, weather: Weather, seed: number, horizon: number,
) {
  const p = paletteFor(weather)
  const bands = [
    { colour: p.far, min: 10, max: 26, step: 44 },
    { colour: p.mid, min: 6, max: 16, step: 30 },
  ]
  bands.forEach((band, bi) => {
    const r = rng(seed + bi * 7919)
    ctx.fillStyle = band.colour
    let x = -20
    while (x < STAGE_W + 20) {
      const w = band.step * (0.55 + r() * 0.9)
      const h = band.min + r() * (band.max - band.min)
      ctx.fillRect(x, horizon - h, w, h + 4)
      if (r() < 0.3 && w > 20) ctx.fillRect(x + w * 0.4, horizon - h - 5, 3, 5)
      x += w + 3 + r() * 7
    }
  })
}

/**
 * THE APRON AND THE PRECINCT.
 *
 * Deep green apron everywhere below the horizon with a few lighter patches so
 * it is not one flat colour, then the concourse: the pitch quad pushed
 * outwards, filled charcoal and kerbed in gold. The turf goes over the middle
 * of it afterwards, which is what leaves the ring and the gold line showing.
 */
export function drawGroundAndPrecinct(
  ctx: CanvasRenderingContext2D, weather: Weather, seed: number, c: Corners,
) {
  const p = paletteFor(weather)
  const horizon = c.farLeft.y - 6

  /*
    THE APRON, lit. A flat fill reads as dusk however bright the sky above it
    is, because nothing in it says where the light is coming from. The
    gradient does: open ground catching the low sun at the far end, falling
    away into shade by the near touchline. It is also what keeps the deep
    green from swallowing the structures standing on it.
  */
  const g = ctx.createLinearGradient(0, horizon, 0, STAGE_H)
  g.addColorStop(0, p.apronAlt)
  g.addColorStop(0.55, p.apron)
  g.addColorStop(1, p.apronDeep)
  ctx.fillStyle = g
  ctx.fillRect(0, horizon, STAGE_W, STAGE_H - horizon)

  // landscaped patches, kept out of the precinct by the same edge everything
  // else uses
  const r = rng(seed + 55021)
  ctx.fillStyle = p.apronPatch
  for (let i = 0; i < 14; i++) {
    const y = horizon + r() * (STAGE_H - horizon - 40)
    const left = r() < 0.5
    const limit = edgeAt(c, y)
    const w = 30 + r() * 70
    const h = 14 + r() * 26
    const x = left
      ? Math.max(-20, limit - w - r() * 40)
      : Math.min(STAGE_W + 20, STAGE_W - limit + r() * 40)
    ctx.fillRect(x, y, w, h)
  }

  // the concourse: the pitch pushed out, so a ring of it shows round the turf
  const out: [number, number][] = [
    [c.farLeft.x - 16, c.farLeft.y - 6],
    [c.farRight.x + 16, c.farRight.y - 6],
    [c.nearRight.x + 22, c.nearRight.y + 10],
    [c.nearLeft.x - 22, c.nearLeft.y + 10],
  ]
  ctx.beginPath()
  ctx.moveTo(out[0][0], out[0][1])
  for (let i = 1; i < out.length; i++) ctx.lineTo(out[i][0], out[i][1])
  ctx.closePath()
  ctx.fillStyle = p.concourse
  ctx.fill()
  // the one gold line in the picture
  ctx.strokeStyle = p.kerb
  ctx.lineWidth = 2
  ctx.stroke()
}

/** a soft shadow on the ground, always falling the same way: sun up and right */
function shadow(
  ctx: CanvasRenderingContext2D, p: Palette,
  x: number, y: number, w: number, h: number,
) {
  ctx.fillStyle = p.shadow
  ctx.beginPath()
  ctx.ellipse(x - w * 0.12, y + h * 0.18, w * 0.62, h, 0, 0, Math.PI * 2)
  ctx.fill()
}

/**
 * AN UNSOLD ADVERTISING FACE, in the plane of the front of a structure.
 *
 * This is what a structure shows when NOTHING IS BOOKED ON IT: a dark face, a
 * diagonal flash of light across it and a gold frame -- unmistakably an
 * advertising face with nobody on it. It is drawn before the boards are
 * painted, so a face that does have a playlist gets the artwork laid straight
 * over this and none of it shows.
 *
 * It carries no words on purpose. "ADVERTISE HERE" autofitted into thirty-six
 * units of width comes out at seven pixels on a phone, which is the "many
 * tiny unreadable signs" Ola threw out, arrived at by being literal rather
 * than by looking at it.
 */
function face(
  ctx: CanvasRenderingContext2D, p: Palette,
  x: number, y: number, w: number, h: number,
) {
  ctx.fillStyle = p.faceDark
  ctx.fillRect(x, y, w, h)

  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()
  ctx.fillStyle = p.faceFlash
  ctx.beginPath()
  ctx.moveTo(x - w * 0.1, y + h)
  ctx.lineTo(x + w * 0.55, y)
  ctx.lineTo(x + w * 0.95, y)
  ctx.lineTo(x + w * 0.3, y + h)
  ctx.closePath()
  ctx.fill()
  ctx.restore()

  ctx.strokeStyle = p.gold
  ctx.lineWidth = 2
  ctx.strokeRect(x + 1, y + 1, w - 2, h - 2)
}

/**
 * AN ADVERTISING TOWER: a tall charcoal slab with a visible side, a gold
 * crown band near the top and a screen down the front of it.
 *
 * `dir` is which way the visible side faces -- always towards the middle of
 * the picture, so both sides of the ground are seen from the same camera. The
 * side facing right catches the sun and the side facing left does not, which
 * is the whole of the lighting model and is enough at this size.
 */
function tower(ctx: CanvasRenderingContext2D, p: Palette, s: Structure) {
  const { cx, groundY, w, h, dir } = s
  const sw = w * 0.34, sh = h * 0.07
  const left = cx - w / 2, right = cx + w / 2
  const topY = groundY - h

  shadow(ctx, p, cx + dir * sw * 0.5, groundY + 2, w * 1.1, 5)

  // the side, towards the middle
  const sx = dir === 1 ? right : left
  ctx.fillStyle = dir === 1 ? p.bodyLit : p.bodyShade
  ctx.beginPath()
  ctx.moveTo(sx, topY)
  ctx.lineTo(sx + dir * sw, topY - sh)
  ctx.lineTo(sx + dir * sw, groundY - sh)
  ctx.lineTo(sx, groundY)
  ctx.closePath()
  ctx.fill()

  // the front
  ctx.fillStyle = p.bodyFront
  ctx.fillRect(left, topY, w, h)

  // the cap, seen from above
  ctx.fillStyle = p.bodyLit
  ctx.beginPath()
  ctx.moveTo(left, topY)
  ctx.lineTo(right, topY)
  ctx.lineTo(right + dir * sw, topY - sh)
  ctx.lineTo(left + dir * sw, topY - sh)
  ctx.closePath()
  ctx.fill()

  // the crown band, where the lamps would be
  ctx.fillStyle = p.gold
  ctx.fillRect(left, topY + 4, w, 2.5)
  ctx.fillStyle = p.goldLow
  ctx.fillRect(sx, topY + 4, dir * sw, 2.5)

  // the screen down the front -- at the quad `structures()` reported, not at
  // numbers worked out again here -- and a plinth under it
  const f = s.face
  face(ctx, p, f[0][0], f[0][1], f[1][0] - f[0][0], f[2][1] - f[0][1])
  ctx.fillStyle = p.bodyShade
  ctx.fillRect(left - 2, groundY - 4, w + 4, 4)
}

/**
 * A RAISED SCREEN: a framed face up on two legs, with its own shadow.
 *
 * This is the shape the reference used and the shape Ola asked for -- a face
 * that is clearly held UP by something, rather than a rectangle lying on the
 * grass.
 */
function raised(ctx: CanvasRenderingContext2D, p: Palette, s: Structure) {
  const { cx, groundY, w, h, dir } = s
  const bottom = groundY - SCREEN_LIFT
  const topY = bottom - h
  const sw = w * 0.22, sh = h * 0.16

  shadow(ctx, p, cx + dir * 3, groundY + 1, w * 0.9, 4)

  // the legs
  ctx.fillStyle = p.post
  for (const t of [0.24, 0.76]) {
    const x = cx - w / 2 + w * t
    ctx.fillRect(x - 2.5, bottom - 2, 5, groundY - bottom + 2)
  }

  // the side of the frame, towards the middle
  const sx = dir === 1 ? cx + w / 2 : cx - w / 2
  ctx.fillStyle = dir === 1 ? p.bodyLit : p.bodyShade
  ctx.beginPath()
  ctx.moveTo(sx, topY)
  ctx.lineTo(sx + dir * sw, topY - sh)
  ctx.lineTo(sx + dir * sw, bottom - sh)
  ctx.lineTo(sx, bottom)
  ctx.closePath()
  ctx.fill()

  // the frame, and the face in it at the quad `structures()` reported
  ctx.fillStyle = p.bodyFront
  ctx.fillRect(cx - w / 2, topY, w, h)
  const f = s.face
  face(ctx, p, f[0][0], f[0][1], f[1][0] - f[0][0], f[2][1] - f[0][1])

  // the lip along the top
  ctx.fillStyle = p.gold
  ctx.fillRect(cx - w / 2 - 1, topY - 3, w + 2, 2)
}

/** one tree: a trunk and three overlapping crowns */
function tree(
  ctx: CanvasRenderingContext2D, p: Palette, x: number, groundY: number, s: number,
) {
  shadow(ctx, p, x, groundY + 1, s * 1.5, 3)
  ctx.fillStyle = p.trunk
  ctx.fillRect(x - s * 0.12, groundY - s * 1.1, s * 0.24, s * 1.1)
  ctx.fillStyle = p.canopyShade
  ctx.beginPath(); ctx.arc(x - s * 0.34, groundY - s * 1.3, s * 0.62, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = p.canopy
  ctx.beginPath(); ctx.arc(x + s * 0.28, groundY - s * 1.42, s * 0.58, 0, Math.PI * 2); ctx.fill()
  ctx.beginPath(); ctx.arc(x, groundY - s * 1.86, s * 0.54, 0, Math.PI * 2); ctx.fill()
}

/** a low clipped hedge, for the narrow ground near the camera */
function hedge(
  ctx: CanvasRenderingContext2D, p: Palette, x: number, groundY: number, w: number,
) {
  shadow(ctx, p, x + w / 2, groundY + 1, w * 0.9, 2.5)
  ctx.fillStyle = p.hedge
  const h = 7
  ctx.beginPath()
  ctx.moveTo(x, groundY)
  ctx.lineTo(x, groundY - h + 3)
  ctx.quadraticCurveTo(x, groundY - h, x + 3, groundY - h)
  ctx.lineTo(x + w - 3, groundY - h)
  ctx.quadraticCurveTo(x + w, groundY - h, x + w, groundY - h + 3)
  ctx.lineTo(x + w, groundY)
  ctx.closePath()
  ctx.fill()
}

/**
 * THE PRECINCT EITHER SIDE OF THE GROUND.
 *
 * A FEW PROPERLY SIZED STRUCTURES, which is the whole brief. The room
 * available narrows the nearer the camera you get -- that is simply what the
 * perspective does to the strip between the touchline and the edge of the
 * picture -- so there is one advertising tower where the strip is still deep
 * enough to hold one, one raised screen below it, and planting for the last
 * of the room by the near corners. Crowding it is exactly the "two roads"
 * that was rejected, and filling it with little signs is the "many tiny
 * unreadable signs" that was rejected after that.
 *
 * Every footprint is measured against `edgeAt` and clamped, so no amount of
 * fiddling with the numbers below can walk a structure onto the pitch.
 */
export function drawCity(
  ctx: CanvasRenderingContext2D, weather: Weather, seed: number, c: Corners,
) {
  const p = paletteFor(weather)

  /*
    ONE STRUCTURE A SIDE, AND IT IS AS BIG AS THE GROUND ALLOWS.

    The first go at this put two on each side and both were too small to read
    -- which is the "many tiny unreadable signs" Ola rejected, arrived at by
    trying to fit more in rather than by choosing. The arithmetic is not
    negotiable: the strip between the touchline and the edge of the picture is
    about 65 units wide where these stand, a structure needs its own width
    plus the depth of the side you can see, and the pitch's width is not for
    sale. So each side gets ONE, as wide as that leaves and as tall as the
    room above it -- a tall structure rather than a wide one, because height
    is the dimension the perspective is not charging for.

    The left gets a tower and the right a raised screen. Two of the same thing
    facing each other looks like a mistake; one of each looks like a ground.
  */
  for (const s of structures(c)) {
    if (s.kind === 'tower') tower(ctx, p, s)
    else raised(ctx, p, s)
  }

  for (const side of [-1, 1] as const) {
    const r = rng(seed + (side === -1 ? 104729 : 224737))
    const place = (xLeft: number) => (side === -1 ? xLeft : STAGE_W - xLeft)

    /*
      LANDSCAPING, not more signs.

      Below the structure the strip is thirty or forty units wide, and a sign
      that size on a phone is four millimetres of unreadable colour -- which
      is exactly what Ola threw out. So the ground that is too narrow to
      advertise on is planted instead: trees while there is room for a crown,
      then clipped hedges down to the corner, which is landscaping doing what
      it does at a real ground and keeping the near corners from reading as a
      hole in the picture.
    */
    for (let i = 0; i < 4; i++) {
      const y = 290 + r() * 90
      const room = edgeAt(c, y)
      if (room < 24) continue
      const xLeft = 7 + r() * (room - 20)
      tree(ctx, p, place(xLeft), y, 7 + r() * 4)
    }

    for (let i = 0; i < 5; i++) {
      const y = 348 + i * 19
      const room = edgeAt(c, y)
      if (room < 10) continue
      const w = Math.min(30, room - 3)
      const xLeft = Math.max(1, room - 2 - w)
      hedge(ctx, p, side === -1 ? xLeft : STAGE_W - xLeft - w, y, w)
    }
  }
}

/**
 * THE MAIN HOARDINGS' STRUCTURE.
 *
 * The face itself is painted by the board code, from the same quad the
 * clickable layer uses -- there is one source for where a board is. What is
 * here is everything around it: the shadow it throws, the two posts holding
 * it up, the gold frame round it and the lit lip along the top.
 *
 * `legs` runs before the face is painted and `frame` after it, so the face is
 * sandwiched in its frame rather than sitting on top of it.
 */
export function drawHoardingLegs(
  ctx: CanvasRenderingContext2D, weather: Weather,
  quads: { slot: string; quad: [number, number][] }[],
) {
  const p = paletteFor(weather)
  for (const q of quads) {
    if (q.slot !== 'city-left' && q.slot !== 'city-right') continue
    const [, , br, bl] = q.quad
    const footY = Math.max(bl[1], br[1]) + 26
    const a = bl[0] + (br[0] - bl[0]) * 0.22
    const b = bl[0] + (br[0] - bl[0]) * 0.78

    shadow(ctx, p, (a + b) / 2, footY + 2, Math.abs(b - a) * 1.1, 5)
    for (const x of [a, b]) {
      const topY = bl[1] + ((br[1] - bl[1]) * (x - bl[0])) / Math.max(1, br[0] - bl[0])
      ctx.fillStyle = p.post
      ctx.fillRect(x - 3.5, topY - 2, 7, footY - topY + 2)
      // a lit edge down one side of each post, so it reads as round
      ctx.fillStyle = p.bodyLit
      ctx.fillRect(x + 1.5, topY - 2, 2, footY - topY + 2)
    }
    // a cross-brace between them
    ctx.fillStyle = p.bodyShade
    ctx.fillRect(Math.min(a, b), footY - 11, Math.abs(b - a), 3.5)
  }
}

/**
 * THE GOLD FRAME BACK ROUND A STRUCTURE'S FACE.
 *
 * An unsold face draws its own frame (see `face`). A face with a playlist on
 * it has the artwork painted over the top of that, edge to edge -- which is
 * what an advertiser is paying for -- so the frame has to go back on
 * afterwards or the structure reads as a coloured rectangle floating in front
 * of a charcoal slab. Called after the boards are painted and before the turf.
 *
 * `filled` is the slots that actually have something on them, so this never
 * strokes a second frame over the one `face` already drew.
 */
export function drawStructureFrames(
  ctx: CanvasRenderingContext2D, weather: Weather, c: Corners, filled: Set<string>,
) {
  const p = paletteFor(weather)
  for (const s of structures(c)) {
    if (!filled.has(s.slot)) continue
    const [tl, , br] = s.face
    ctx.strokeStyle = p.gold
    ctx.lineWidth = 2
    ctx.strokeRect(tl[0] + 1, tl[1] + 1, br[0] - tl[0] - 2, br[1] - tl[1] - 2)
  }
}

export function drawHoardingFrame(
  ctx: CanvasRenderingContext2D, weather: Weather,
  quads: { slot: string; quad: [number, number][] }[],
) {
  const p = paletteFor(weather)
  for (const q of quads) {
    if (q.slot !== 'city-left' && q.slot !== 'city-right') continue
    const [tl, tr, br, bl] = q.quad
    const ring = () => {
      ctx.beginPath()
      ctx.moveTo(tl[0], tl[1]); ctx.lineTo(tr[0], tr[1])
      ctx.lineTo(br[0], br[1]); ctx.lineTo(bl[0], bl[1])
      ctx.closePath()
      ctx.stroke()
    }
    // the body of the frame, charcoal
    ctx.lineJoin = 'round'
    ctx.strokeStyle = p.bodyFront
    ctx.lineWidth = 7
    ring()
    // and the gold line on it, which is what makes it a Tactix hoarding
    ctx.strokeStyle = p.gold
    ctx.lineWidth = 2
    ring()
    // the lip along the top, where the lamps would be
    ctx.strokeStyle = p.goldLow
    ctx.lineWidth = 2.5
    ctx.beginPath()
    ctx.moveTo(tl[0] - 2, tl[1] - 5); ctx.lineTo(tr[0] + 2, tr[1] - 5)
    ctx.stroke()
  }
}
