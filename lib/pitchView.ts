/**
 * Tactix FM — looking at the pitch from the touchline
 *
 * The motion in lib/pitchMotion.ts works in a flat 680 by 440 rectangle seen
 * from directly above. None of that changes. This only says where a point in
 * that rectangle appears on screen once the camera is lowered to about where a
 * television gantry sits: along the near touchline, raised, looking across.
 *
 * WHY NOT REAL PERSPECTIVE MATHS
 *
 * A proper camera needs a focal length, a height, a tilt, and a projection
 * matrix, and it buys nothing here: the pitch is a known rectangle seen from a
 * fixed seat that never moves. Two curves do the same job and can be read by
 * anyone -- one for how far up the screen a row of the pitch sits, one for how
 * large things are on that row.
 *
 * The far touchline is squeezed and small, the near touchline is spread and
 * large, and everything between slides smoothly from one to the other. That is
 * all perspective is doing for us.
 */

import { W, H } from './pitchMotion'

/** the drawing surface, in its own units; the canvas is scaled to fit this */
export const STAGE_W = 820
export const STAGE_H = 505

/** how large things are at the far touchline, and at the near one */
const FAR = 0.79
const NEAR = 1.3

/** the top and bottom of the playing surface on screen */
const TOP = 56
const FIELD_H = 398

/**
 * Rows of the pitch bunch up towards the far side. Raising the depth to a
 * power above 1 does that: the first tenth of the pitch takes less than a
 * tenth of the screen, the last tenth takes more.
 */
const SQUEEZE = 1.32

/** keeps the near touchline, which is the widest, inside the stage */
const FIT = (STAGE_W - 24) / (W * NEAR)

export type Projected = { x: number; y: number; scale: number; depth: number }

/**
 * A point on the flat pitch, as it appears on screen. `scale` is how big a
 * thing standing there should be drawn; `depth` is 0 at the far touchline and
 * 1 at the near one, which is also the order to draw people in.
 */
export function project(x: number, y: number): Projected {
  const depth = Math.max(0, Math.min(1, y / H))
  const scale = FAR + (NEAR - FAR) * depth
  return {
    x: STAGE_W / 2 + (x - W / 2) * scale * FIT,
    y: TOP + FIELD_H * Math.pow(depth, SQUEEZE),
    scale,
    depth,
  }
}

/**
 * How high above the turf something is drawn, for a ball in flight. Height is
 * in the same units as the pitch, and lifts a thing straight up the screen,
 * scaled like everything else standing at that depth.
 */
export function lift(p: Projected, height: number): number {
  return p.y - height * p.scale
}

/** the four corners of the playing surface, for drawing the turf itself */
export function corners() {
  return {
    farLeft: project(0, 0),
    farRight: project(W, 0),
    nearRight: project(W, H),
    nearLeft: project(0, H),
  }
}
