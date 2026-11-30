/**
 * Tactix FM — the city the stadium stands in
 *
 * Ola's reference is a bright miniature city seen from above: flat green
 * ground, small buildings with coloured roofs and two visible walls, trees,
 * landscaped plots, and big advertising hoardings standing on their own posts.
 * The first attempt at this put dark terracing down either side of the pitch
 * and he was right to reject it -- it read as two roads in the dark, not as a
 * place.
 *
 * WHAT IS DRAWN, FROM THE BACK FORWARDS
 *
 *   sky  ->  distant skyline  ->  landscaped ground  ->  stadium precinct
 *   ->  buildings, trees and plots  ->  the hoardings' posts and shadows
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
 * 2. It is scenery. It may be colourful -- Ola asked for colourful -- but
 *    nothing in it moves, and nothing in it is as bright as the ball.
 *
 * THE PRECINCT is the pale ring just outside the touchlines: a concourse with
 * a kerb round it. It is what separates the playing surface from the city, so
 * the ground reads as a stadium standing in a place rather than a pitch lying
 * in a park. Every piece of city is kept outside it by `edgeAt`, which is the
 * only thing that decides how much room there is at a given depth.
 *
 * It is deterministic: one fixture id gives one city, every time. A town that
 * rearranged itself between refreshes would be worse than no town.
 */

import { STAGE_W, STAGE_H } from './pitchView'
import { type Weather } from './pitchWeather'

export type Corners = {
  farLeft: { x: number; y: number }
  farRight: { x: number; y: number }
  nearLeft: { x: number; y: number }
  nearRight: { x: number; y: number }
}

/** a tiny deterministic generator, so one seed gives one city */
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
 * THE PALETTE.
 *
 * Daylight is the one Ola is judging, so it is the one that is tuned: light
 * sky, warm walls, saturated roofs. Rain is the same town under cloud --
 * every colour is the daylight one pulled towards a cold grey, rather than a
 * second set of colours that could drift away from the first.
 */
type Palette = {
  skyTop: string; skyLow: string
  far: string; mid: string
  ground: string; groundAlt: string
  concourse: string; kerb: string
  wallFront: string; wallLit: string; wallShade: string
  roofs: string[]
  canopy: string; canopyShade: string; trunk: string
  post: string; frame: string; frameLip: string
  shadow: string
  window: string
}

const DAY: Palette = {
  skyTop: '#4FA9E0', skyLow: '#C6E6F5',
  far: '#A9C4D4', mid: '#8FB0C4',
  ground: '#8CBE62', groundAlt: '#9BCC70',
  concourse: '#DED8C8', kerb: '#B6AF9D',
  wallFront: '#EFE2CB', wallLit: '#F8EFDC', wallShade: '#C9B695',
  roofs: ['#C8553D', '#3D7EA6', '#4E9D6B', '#D9A441', '#8E6FB0', '#D06E8A'],
  canopy: '#45985B', canopyShade: '#347046', trunk: '#6E4C30',
  post: '#4A5059', frame: '#2F343A', frameLip: '#8B939C',
  shadow: 'rgba(44,64,36,0.22)',
  window: 'rgba(86,132,158,0.55)',
}

const WET: Palette = {
  skyTop: '#5B6B78', skyLow: '#A6B4BE',
  far: '#93A5B0', mid: '#7F919D',
  ground: '#6F9458', groundAlt: '#789E5F',
  concourse: '#B4B2AB', kerb: '#908D85',
  wallFront: '#C3BCAF', wallLit: '#CFC8BA', wallShade: '#A1978A',
  roofs: ['#9E4C3C', '#3A6A89', '#447F5C', '#AE8743', '#73608D', '#A55F74'],
  canopy: '#3A7A4C', canopyShade: '#2C5B39', trunk: '#584030',
  post: '#434850', frame: '#2A2E33', frameLip: '#6E767E',
  shadow: 'rgba(30,44,26,0.26)',
  window: 'rgba(120,140,155,0.40)',
}

function paletteFor(weather: Weather): Palette {
  return weather === 'rain' ? WET : DAY
}

/**
 * How far out the city has to stay, at a given depth down the screen.
 *
 * The precinct is the pitch quad pushed outwards a little. This returns the
 * x of its left-hand edge at screen row `y`; the right-hand edge is the
 * mirror of it. Every building, tree and hoarding post is placed against
 * this, which is why nothing has to be checked by eye to know it is off the
 * playing surface.
 */
export function edgeAt(c: Corners, y: number): number {
  const topX = c.farLeft.x - 16, topY = c.farLeft.y - 6
  const botX = c.nearLeft.x - 22, botY = c.nearLeft.y + 10
  const t = Math.max(0, Math.min(1, (y - topY) / (botY - topY)))
  return topX + (botX - topX) * t
}

/** the sky, and the light behind it */
export function drawSky(ctx: CanvasRenderingContext2D, weather: Weather, horizon: number) {
  const p = paletteFor(weather)
  const g = ctx.createLinearGradient(0, 0, 0, horizon)
  g.addColorStop(0, p.skyTop)
  g.addColorStop(1, p.skyLow)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, STAGE_W, horizon)

  if (weather !== 'rain') {
    // a high sun off to one side, well away from the middle of the picture
    const sx = STAGE_W * 0.82, sy = 14
    const halo = ctx.createRadialGradient(sx, sy, 0, sx, sy, 120)
    halo.addColorStop(0, 'rgba(255,248,222,0.70)')
    halo.addColorStop(1, 'rgba(255,248,222,0)')
    ctx.fillStyle = halo
    ctx.fillRect(sx - 120, sy - 120, 240, 240)
  }
}

/**
 * THE DISTANT SKYLINE, above the far board.
 *
 * Two hazy bands of towers, pale because they are far away. They are the only
 * thing in the picture allowed to be a silhouette: close up the city has
 * roofs and walls, but at this distance a shape is all a tower is.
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
 * THE GROUND AND THE PRECINCT.
 *
 * Landscaped green everywhere below the horizon, a few lighter patches so it
 * is not one flat colour, then the concourse: the pitch quad pushed outwards,
 * filled pale and kerbed. The turf goes over the middle of it afterwards,
 * which is what leaves a ring showing.
 */
export function drawGroundAndPrecinct(
  ctx: CanvasRenderingContext2D, weather: Weather, seed: number, c: Corners,
) {
  const p = paletteFor(weather)
  const horizon = c.farLeft.y - 6

  ctx.fillStyle = p.ground
  ctx.fillRect(0, horizon, STAGE_W, STAGE_H - horizon)

  // landscaped patches, kept out of the precinct by the same edge everything
  // else uses
  const r = rng(seed + 55021)
  ctx.fillStyle = p.groundAlt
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
 * ONE BUILDING: a front wall, one side wall and a coloured roof slab.
 *
 * `dir` is which way the visible side wall faces -- always towards the middle
 * of the picture, so both sides of the ground are seen from the same camera.
 * The side facing right catches the sun and the side facing left does not,
 * which is the whole of the lighting model and is enough at this size.
 */
function building(
  ctx: CanvasRenderingContext2D, p: Palette, r: () => number,
  cx: number, groundY: number, w: number, h: number, roof: string, dir: 1 | -1,
) {
  const sw = w * 0.36, sh = h * 0.28
  const left = cx - w / 2, right = cx + w / 2
  const topY = groundY - h

  shadow(ctx, p, cx + dir * sw * 0.4, groundY + 2, w * 0.9, 5)

  // the side wall, towards the middle
  const sx = dir === 1 ? right : left
  ctx.fillStyle = dir === 1 ? p.wallLit : p.wallShade
  ctx.beginPath()
  ctx.moveTo(sx, topY)
  ctx.lineTo(sx + dir * sw, topY - sh)
  ctx.lineTo(sx + dir * sw, groundY - sh)
  ctx.lineTo(sx, groundY)
  ctx.closePath()
  ctx.fill()

  // the front wall
  ctx.fillStyle = p.wallFront
  ctx.fillRect(left, topY, w, h)

  // windows: two or three columns, stopping short of the roof
  ctx.fillStyle = p.window
  const cols = w > 34 ? 3 : 2
  const rows = Math.max(1, Math.floor(h / 13))
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      if (r() < 0.22) continue
      const ww = w / (cols * 2.2)
      const hh = Math.min(6, h / (rows * 2.1))
      ctx.fillRect(left + (w / cols) * (i + 0.32), topY + (h / rows) * (j + 0.3), ww, hh)
    }
  }

  // the roof slab, seen from above
  ctx.fillStyle = roof
  ctx.beginPath()
  ctx.moveTo(left, topY)
  ctx.lineTo(right, topY)
  ctx.lineTo(right + dir * sw, topY - sh)
  ctx.lineTo(left + dir * sw, topY - sh)
  ctx.closePath()
  ctx.fill()
  // the eave, so the roof is not flush with the wall
  ctx.strokeStyle = 'rgba(0,0,0,0.16)'
  ctx.lineWidth = 1
  ctx.stroke()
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

/**
 * THE CITY EITHER SIDE OF THE GROUND.
 *
 * The room available narrows the nearer the camera you get -- that is simply
 * what the perspective does to the strip between the touchline and the edge
 * of the picture -- so the buildings sit in the top half, where there is
 * space for them, and the bottom corners are left as landscaping. Crowding
 * the near corners is exactly the "two roads" Ola rejected.
 *
 * Every footprint is measured against `edgeAt` and clamped, so no amount of
 * fiddling with the numbers below can walk a building onto the pitch.
 */
export function drawCity(
  ctx: CanvasRenderingContext2D, weather: Weather, seed: number, c: Corners,
) {
  const p = paletteFor(weather)

  /*
    The plots, by depth down the screen.

    They start BELOW the hoardings rather than behind them. The widest part
    of the strip either side is at the far end, which is where the hoardings
    have to stand to be any size at all -- so the town sits in front of them,
    getting lower as the strip narrows towards the camera, and the last of
    the room by the near corners is left as grass and trees. That is the
    arrangement that reads as a precinct with a town round it instead of the
    two roads Ola rejected.
  */
  const plots = [
    { y: 196, w: 52, h: 34 },
    { y: 236, w: 46, h: 28 },
    { y: 278, w: 38, h: 22 },
    { y: 326, w: 30, h: 17 },
  ]

  for (const side of [-1, 1] as const) {
    const r = rng(seed + (side === -1 ? 104729 : 224737))
    for (const plot of plots) {
      const room = edgeAt(c, plot.y)              // left-hand room at this depth
      if (room < plot.w * 0.8) continue           // not enough space: leave it green
      const w = Math.min(plot.w, room - 10)
      // pushed against the outside of the picture, never against the pitch
      const cxLeft = Math.max(6 + w / 2, room - 14 - w / 2 - r() * 10)
      const cx = side === -1 ? cxLeft : STAGE_W - cxLeft
      const roof = p.roofs[Math.floor(r() * p.roofs.length)]
      building(ctx, p, r, cx, plot.y, w, plot.h, roof, side === -1 ? 1 : -1)
    }

    // trees between the plots, and down the near corners where a building
    // would not fit
    for (let i = 0; i < 7; i++) {
      const y = 120 + r() * 300
      const room = edgeAt(c, y)
      if (room < 26) continue
      const xLeft = 8 + r() * (room - 22)
      const x = side === -1 ? xLeft : STAGE_W - xLeft
      tree(ctx, p, x, y, 7 + r() * 5)
    }
  }
}

/**
 * THE HOARDINGS' STRUCTURE.
 *
 * The face itself is painted by the board code, from the same quad the
 * clickable layer uses -- there is one source for where a board is. What is
 * here is everything around it: the shadow it throws, the two posts holding
 * it up, the frame round it and the lip along the top.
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
    const footY = Math.max(bl[1], br[1]) + 46
    const a = bl[0] + (br[0] - bl[0]) * 0.22
    const b = bl[0] + (br[0] - bl[0]) * 0.78

    shadow(ctx, p, (a + b) / 2, footY + 2, Math.abs(b - a) * 1.1, 5)
    ctx.fillStyle = p.post
    for (const x of [a, b]) {
      const topY = bl[1] + ((br[1] - bl[1]) * (x - bl[0])) / Math.max(1, br[0] - bl[0])
      ctx.fillRect(x - 3, topY - 2, 6, footY - topY + 2)
    }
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
    ctx.strokeStyle = p.frame
    ctx.lineWidth = 5
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(tl[0], tl[1]); ctx.lineTo(tr[0], tr[1])
    ctx.lineTo(br[0], br[1]); ctx.lineTo(bl[0], bl[1])
    ctx.closePath()
    ctx.stroke()
    // the lip along the top, where the lamps would be
    ctx.strokeStyle = p.frameLip
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(tl[0] - 1, tl[1] - 4); ctx.lineTo(tr[0] + 1, tr[1] - 4)
    ctx.stroke()
  }
}
