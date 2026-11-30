/**
 * Tactix FM — the city the stadium stands in
 *
 * Ola wanted the ground to sit inside a place rather than float in a black
 * rectangle: buildings and street detail with the feel of Lagos Life Sim, in
 * the wedges either side of the pitch and along the top.
 *
 * TWO RULES, AND THEY ARE NOT NEGOTIABLE
 *
 * 1. Nothing here may cover the football. Every shape is drawn BEFORE the
 *    turf, so even a mistake in the geometry ends up underneath the playing
 *    surface rather than over a player. The pitch, the markings, the goals,
 *    the ball and the twenty-two are painted on top of all of it.
 * 2. It is scenery, so it must not pull the eye. Low contrast, no movement,
 *    nothing bright enough to compete with a white ball.
 *
 * It is deterministic: the same match always gets the same skyline, because a
 * city that reshuffles itself every frame would be worse than no city.
 */

import { STAGE_W } from './pitchView'
import { LOOK, type Weather } from './pitchWeather'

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
 * The sky, and the sun or the overcast behind it. Drawn first, across the
 * whole stage: everything else sits in front.
 */
export function drawSky(ctx: CanvasRenderingContext2D, weather: Weather, horizon: number) {
  const look = LOOK[weather]
  const g = ctx.createLinearGradient(0, 0, 0, horizon * 0.9)
  g.addColorStop(0, look.skyTop)
  g.addColorStop(1, look.skyLow)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, STAGE_W, horizon)

  if (look.sun > 0) {
    // a warm low sun off to one side, kept well away from the middle of the
    // picture so it never sits behind the action
    const sx = STAGE_W * 0.80
    const sy = 26
    const halo = ctx.createRadialGradient(sx, sy, 0, sx, sy, 150)
    halo.addColorStop(0, 'rgba(255,241,205,0.55)')
    halo.addColorStop(1, 'rgba(255,241,205,0)')
    ctx.fillStyle = halo
    ctx.fillRect(sx - 150, sy - 150, 300, 300)
  }
}

/**
 * THE SKYLINE.
 *
 * Three bands, furthest first, so the city has depth without any perspective
 * maths: a pale far band of towers, a mid band of the mid-rise blocks and
 * water tanks that fill a Lagos skyline, and a near band of low roofs with
 * the aerials, dishes and tanks that sit on top of them.
 *
 * It runs the whole width and is only 56 units tall, because that is all the
 * room there is above the far touchline. The far advertising board is drawn
 * over the bottom of it.
 */
export function drawSkyline(
  ctx: CanvasRenderingContext2D,
  weather: Weather,
  seed: number,
  horizon: number,
) {
  const look = LOOK[weather]
  const bands: { colour: string; min: number; max: number; step: number; detail: boolean }[] = [
    { colour: look.city.far, min: 14, max: 40, step: 46, detail: false },
    { colour: look.city.mid, min: 10, max: 30, step: 34, detail: true },
    { colour: look.city.near, min: 6, max: 18, step: 26, detail: true },
  ]

  bands.forEach((band, bi) => {
    const r = rng(seed + bi * 7919)
    ctx.fillStyle = band.colour
    let x = -20
    while (x < STAGE_W + 20) {
      const w = band.step * (0.6 + r() * 0.9)
      const h = band.min + r() * (band.max - band.min)
      const top = horizon - h
      ctx.fillRect(x, top, w, h + 4)

      if (band.detail) {
        // a water tank on legs, a dish, or an aerial: the things that make a
        // roofline in Lagos read as one
        const kind = r()
        if (kind < 0.34 && w > 18) {
          ctx.fillRect(x + w * 0.55, top - 5, 8, 5)
          ctx.fillRect(x + w * 0.57, top - 8, 4, 3)
        } else if (kind < 0.6) {
          ctx.fillRect(x + w * 0.3, top - 6, 1.6, 6)
        }
        // a few lit windows, warm and very faint
        if (weather === 'sunny' && r() < 0.5) {
          ctx.fillStyle = 'rgba(255,226,170,0.16)'
          for (let wy = top + 5; wy < horizon - 4; wy += 7) {
            for (let wx = x + 4; wx < x + w - 4; wx += 9) {
              if (r() < 0.35) ctx.fillRect(wx, wy, 3, 3)
            }
          }
          ctx.fillStyle = band.colour
        }
      }
      x += w + 2 + r() * 6
    }
  })
}

/**
 * THE STANDS AND THE STREET, in the wedges either side of the pitch.
 *
 * The wedge is the triangle between the stage edge and the touchline, widest
 * at the top of the screen. It holds a bank of terracing, and below it a
 * sliver of the street outside: a kerb, a couple of low roofs and a danfo
 * yellow enough to read at this size.
 *
 * Both wedges are drawn from the touchline outwards, so the edge that meets
 * the pitch is always a straight line along the touchline and nothing can
 * creep over it.
 */
export function drawWedges(
  ctx: CanvasRenderingContext2D,
  weather: Weather,
  seed: number,
  far: { x: number; y: number },
  near: { x: number; y: number },
  farRight: { x: number; y: number },
  nearRight: { x: number; y: number },
) {
  const look = LOOK[weather]

  const side = (
    topX: number, topY: number, botX: number, botY: number, edge: number, bi: number,
  ) => {
    const r = rng(seed + bi * 104729)
    ctx.save()
    ctx.beginPath()
    ctx.moveTo(topX, topY)
    ctx.lineTo(botX, botY)
    ctx.lineTo(edge, botY)
    ctx.lineTo(edge, topY)
    ctx.closePath()
    ctx.clip()

    // terracing: rows of seats stepping away from the touchline
    const rows = 7
    for (let i = 0; i < rows; i++) {
      const t = i / rows
      ctx.fillStyle = i % 2 ? 'rgba(34,46,56,0.94)' : 'rgba(46,60,72,0.94)'
      const y = topY + (botY - topY) * t
      const yy = topY + (botY - topY) * ((i + 1) / rows)
      ctx.fillRect(Math.min(edge, topX) - 200, y, 400, yy - y + 1)
    }
    // the crowd, as a dapple rather than people: at this size people would be
    // noise, and a dapple reads as a full stand
    for (let i = 0; i < 230; i++) {
      const y = topY + r() * (botY - topY)
      const t = (y - topY) / Math.max(1, botY - topY)
      const lineX = topX + (botX - topX) * t
      const x = lineX + (edge - lineX) * r()
      ctx.fillStyle = r() < 0.5 ? 'rgba(206,214,220,0.26)' : 'rgba(156,124,92,0.26)'
      const s = 1.4 + r() * 1.6
      ctx.fillRect(x, y, s, s)
    }
    // a rail along the touchline edge of the stand
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(topX, topY)
    ctx.lineTo(botX, botY)
    ctx.stroke()
    ctx.restore()
  }

  side(far.x, far.y, near.x, near.y, 0, 1)
  side(farRight.x, farRight.y, nearRight.x, nearRight.y, STAGE_W, 2)
  void look
}
