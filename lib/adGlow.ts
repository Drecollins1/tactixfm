/**
 * Tactix FM — making a tappable advertising board look tappable
 *
 * A board that opens the advert panel looked exactly like a board that does
 * nothing: Ola's video of the Round 14 match has Tolz Kitchen's artwork on
 * the left hoarding and "BRING A FRIEND · TACTIX FM" on the far one, and
 * nothing in the picture says one of them is a door and the other is a
 * poster. So a board that opens gets a light round its frame, and that is the
 * whole of what it gets: nothing is written over the picture.
 *
 * WHY THE ARITHMETIC IS IN HERE RATHER THAN IN THE CANVAS. The canvas is a
 * canvas, and nothing in it can be tested without a browser. `frameLight` is
 * arithmetic, so scripts/advert-cue-check.mjs runs it a few hundred thousand
 * times and asserts the two things the brief actually asked for: one pulse
 * and not a loop, and nothing moving at all for reduced motion.
 *
 * Where the light goes, and what it must not touch, stays in PitchStage with
 * the clipping that enforces it.
 */

import { SLOT_MS } from './adRotation'

/* ------------------------------------------------------------------ *
 * the light
 * ------------------------------------------------------------------ */

/**
 * How long the arrival pulse lasts. Long enough to be a swell rather than a
 * blink, short enough to be over before anybody looks away from the ball.
 */
export const PULSE_MS = 1100

/**
 * What the frame sits at once the pulse is over, as a fraction of full.
 * This is the "subtle steady illuminated border": it never goes out, so a
 * manager who looks at the board a minute later still sees that it is lit.
 */
export const GLOW_STEADY = 0.34

/**
 * How lit a board's frame is, 0 to 1, at this moment.
 *
 * One gentle pulse as the advert arrives, then a steady sill of light that
 * stays. Never a loop: a board that breathes all match long is an advert
 * shouting over the football, and the brief says one pulse.
 *
 * WHEN "ARRIVES" IS. A face with a playlist turns every SLOT_MS, so the pulse
 * runs from the start of each turn. A face holding ONE advert never turns --
 * `showing` returns it unchanged for ever -- so for that one the arrival is
 * when the screen opened, and `at` is already measured from there. Taking
 * `at % SLOT_MS` for both would have pulsed a static board every fifteen
 * seconds, which is the loop this must not be.
 *
 * Reduced motion gets the steady level and nothing else: a border, not an
 * animation. Not a shorter pulse, not a gentler one. None.
 */
export function frameLight(count: number, at: number, reduced: boolean): number {
  if (reduced) return GLOW_STEADY
  const since = count > 1 ? at % SLOT_MS : at
  if (since >= PULSE_MS || since < 0) return GLOW_STEADY
  // up and back down once, easing out of the pulse into the steady level
  const rise = Math.sin(Math.PI * (since / PULSE_MS)) ** 2
  return GLOW_STEADY + (1 - GLOW_STEADY) * rise
}

/**
 * How far outside the board's own quad the ring of light runs, in stage
 * units.
 *
 * It has to clear the hoarding's frame. `drawHoardingFrame` lays a SEVEN-unit
 * charcoal body along the quad's edge, which reaches three and a half units
 * out; at this distance, with a two-unit line, the ring sits from four and a
 * half to six and a half out and is seen. The first version used two, and was
 * buried under the charcoal on both city hoardings.
 */
export const RING_OUT = 5.5

/*
  THERE ARE NO WORDS ON THE PICTURE, and there was a version of this that had
  them: a small worded pill outside each lit board's artwork, telling the
  manager to tap it. Ola had it taken out. Six faces can be sold at once and
  six labels over a football match is an advert hoarding talking; the light
  says the same thing without saying anything, which is the point of a light.
  Nothing replaced it -- not a badge, not an icon.

  The check script asserts those words appear nowhere, so this comment is
  careful not to be the thing that fails it.

  What a board that opens still has, for anybody not looking at the light, is
  in BoardLinks: a real <button>, a screen-reader label from `labelOf` saying
  the board opens the advert, and a focus ring. None of that is painted over
  the picture either.
*/
