/**
 * Tactix FM — an advertising board that is lit like a screen
 *
 * A board that opens the advert panel looked exactly like a board that does
 * nothing. The first answer was a thin gold line round the frame; Ola looked
 * at it and said what he actually wanted, which is the board itself glowing:
 *
 *   "I want the billboard's advertising image itself to shine like an
 *    illuminated digital screen. A thin golden outline is not what I meant."
 *
 * So the artwork is lit from within and throws light onto what is around it,
 * the way a real LED hoarding does at dusk. Three parts, and this module
 * holds the numbers for all of them:
 *
 *   THE FACE        lifted so the picture reads as emissive rather than
 *                   printed -- but lifted with `screen`, which raises the
 *                   darks and the midtones and leaves a white that is
 *                   already at 253 exactly where it was.
 *   THE SPILL       a soft wash of warm light on the frame, the legs and the
 *                   concourse immediately around the board. This is the part
 *                   that actually sells it: a screen you can see is a screen
 *                   that is lighting its surroundings.
 *   THE ARRIVAL     a gentle brightening as an advert appears, up to the lit
 *                   state and no further. Not a flash, and never a loop.
 *
 * WHY THE ARITHMETIC IS IN HERE RATHER THAN IN THE CANVAS. The canvas cannot
 * be tested without a browser. `faceLight` is arithmetic, so
 * scripts/advert-cue-check.mjs runs it a few hundred thousand times and
 * asserts what the brief asked for: that the brightening only ever goes up,
 * that it settles and stays, and that reduced motion gets the lit state at
 * every instant with nothing moving at all.
 *
 * NOTHING HERE TOUCHES THE UPLOADED FILE. Every number below is applied by
 * the canvas at paint time, to pixels on a screen. The advertiser's JPEG in
 * the bucket, and their row in the database, are read and never written.
 */

import { SLOT_MS } from './adRotation'

/* ------------------------------------------------------------------ *
 * when it brightens
 * ------------------------------------------------------------------ */

/**
 * How long the brightening takes as an advert arrives. Long enough to be
 * seen as a screen coming up to brightness, short enough to be over before
 * anybody looks away from the ball.
 */
export const ARRIVE_MS = 900

/**
 * How lit the face is at the instant an advert arrives, as a fraction of the
 * lit state it settles at. Not nothing -- a board that starts black and
 * fades up reads as a fault -- and not nearly all of it either, or the
 * brightening is not visible.
 */
export const ARRIVE_FROM = 0.52

/**
 * How lit a board is, from 0 to 1, at this moment. 1 is the steady lit state
 * and is where it spends almost all of its time.
 *
 * STRICTLY UP, AND THEN FLAT. The brief says a gentle brightening and then a
 * clearly illuminated steady state -- "not a flash or continuous pulse". So
 * this never overshoots 1 and never comes back down: a board that swells
 * past its resting brightness and settles is a flash, and a board that keeps
 * doing it is an advert shouting over the football.
 *
 * WHEN "ARRIVES" IS. A face with a playlist turns every SLOT_MS, so the
 * brightening runs from the start of each turn. A face holding ONE advert
 * never turns -- `showing` returns it unchanged for ever -- so for that one
 * the arrival is when the screen opened, and `at` is already measured from
 * there. Taking `at % SLOT_MS` for both would have re-lit a static board
 * every fifteen seconds, which is the pulse this must not be.
 *
 * Reduced motion gets the lit state and nothing else: the same illumination,
 * arrived at without an animation. Not a shorter brightening, not a gentler
 * one. None.
 */
export function faceLight(count: number, at: number, reduced: boolean): number {
  if (reduced) return 1
  const since = count > 1 ? at % SLOT_MS : at
  if (since >= ARRIVE_MS || since < 0) return 1
  // smoothstep: starts gently, ends gently, and only ever goes up
  const t = since / ARRIVE_MS
  return ARRIVE_FROM + (1 - ARRIVE_FROM) * (t * t * (3 - 2 * t))
}

/* ------------------------------------------------------------------ *
 * how bright, and how far
 * ------------------------------------------------------------------ */

/**
 * The warm white of the sheen laid down the face itself.
 *
 * Neither this nor SPILL_LIGHT is sampled from the artwork, and neither can
 * be: the artwork comes from another origin, which taints the canvas, so a
 * production build cannot read a pixel of it even if it wanted to. A screen
 * emits roughly white light, so roughly white is what both of them are.
 */
export const LIGHT = '255,243,222'

/**
 * The colour of the light the board throws on its surroundings -- warmer than
 * the sheen, and warmer than the light itself would strictly be.
 *
 * It is warm on purpose. The stands, the concourse and the posts around a
 * hoarding are grey-green, and a white wash over grey-green reads as a grey
 * patch rather than as light falling on something; the same wash with the
 * blue pulled out of it reads as a lamp. This is the difference between a
 * board that looks bright and a board that looks LIT, which is the whole
 * point of the brief.
 */
export const SPILL_LIGHT = '255,222,164'

/**
 * How much of itself the face is given back, at full light: the advert is
 * painted a second time, additively, at this alpha.
 *
 * ADDING THE PICTURE TO ITSELF IS WHY THE PICTURE SURVIVES. A wash of white
 * over a face lifts every channel towards white, which is exactly how a rich
 * orange goes pale. Adding the face to itself lifts each channel in
 * proportion to what is already there: Tolz Kitchen's orange gets more
 * orange, its white -- already 253 of a possible 255 -- stays white, and the
 * food photograph keeps its own colours and its contrast with the lettering.
 */
export const FACE_LIFT = 0.16

/**
 * A top-weighted sheen over the face, as a `screen` alpha at its strongest.
 * Backlit panels are brightest where the lamps are, and a face lifted dead
 * flat looks like a sticker of a screen rather than a screen.
 */
export const FACE_SHEEN = 0.08

/**
 * How far the spill of light reaches beyond the board, in stage units, and
 * how strong it is where it leaves the edge.
 *
 * It has to clear the hoarding's own frame to be worth anything:
 * `drawHoardingFrame` lays a SEVEN-unit charcoal body along the quad's edge,
 * reaching three and a half units out, and at eighteen the light washes over
 * that frame and onto the concourse behind it. The first attempt at any of
 * this put a two-unit line at the edge and painted it BEFORE the face, and
 * the frame buried it completely.
 */
export const SPILL_OUT = 32
export const SPILL_ALPHA = 1.4

/**
 * The spill is drawn as a blur hanging off the board's own shape, in several
 * passes of decreasing reach, which is how a canvas makes a soft falloff:
 * one blur has a hard inner edge where the shape is clipped away, three
 * stacked blurs fade.
 */
export const SPILL_PASSES = 4

/*
  WHAT IS NOT HERE, AND WHY.

  No words. There was a version of this with a small worded pill outside each
  lit board, telling the manager to tap it. Ola had it taken out and nothing
  put in its place -- not a badge, not an icon, and not the gold outline that
  replaced it either. Six faces can be sold at once, and six labels over a
  football match is an advert hoarding talking.

  The check script asserts those words appear nowhere, so this comment is
  careful not to be the thing that fails it.

  No colour taken from the advertiser. See LIGHT above: the canvas cannot
  read the artwork, and a light that guessed at it would be wrong on the
  first advertiser who uploads a dark picture.

  What a board that opens still has, for anybody not looking at the light, is
  in BoardLinks: a real <button>, a screen-reader label from `labelOf` saying
  the board opens the advert, and a focus ring. None of that is painted over
  the picture.
*/
