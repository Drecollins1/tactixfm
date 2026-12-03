'use client'

/**
 * Tactix FM — the match, seen from the touchline (chat 43)
 *
 * Ola: "see players playing and scoring and jubilating makes the game more
 * alive". So: people rather than dots, viewed from about where a television
 * gantry sits, with the advertising boards running behind the far touchline
 * where they belong.
 *
 * WHAT IS REAL AND WHAT IS THEATRE
 *
 * Unchanged from the flat pitch, and worth repeating because it is the line
 * that keeps this honest: the engine knows WHEN each moment happened, WHO it
 * belongs to and WHAT it was. It does not know where anybody stood. So the
 * positions come from the same functions as before -- the side holds its shape
 * and the shape moves with the ball -- and the new work here is only in the
 * drawing. A running man's legs, an arm raised after a goal and a keeper going
 * down are theatre over facts the engine really did report. None of it claims
 * anything the engine did not say.
 *
 * Canvas rather than SVG. Twenty-two figures of twenty strokes each is four
 * hundred and fifty shapes a frame; as SVG nodes that is a lot of DOM to
 * mutate sixty times a second, and as canvas calls it is nothing.
 */

import { useEffect, useRef } from 'react'
import {
  type Moment, W, H, clampN, lerp, ballAt, chainAt, traitsOf, targetsAt, follow, spot, keyOf,
} from '../../../lib/pitchMotion'
import { STAGE_W, STAGE_H, project, lift, ballColour, corners } from '../../../lib/pitchView'
import {
  type Advert, type Board, type SlotId, boardsFor, openable, VACANT,
} from '../../../lib/pitchAds'
import { elapsed as adElapsed, showing } from '../../../lib/adRotation'
import {
  type Weather, LOOK, drawRain, drawAir, drawWet, prefersReducedMotion,
} from '../../../lib/pitchWeather'
import {
  drawSky, drawSkyline, drawGroundAndPrecinct, drawCity,
  drawHoardingLegs, drawHoardingFrame, drawStructureFrames, seedOf,
} from '../../../lib/pitchCity'
/**
 * The account player (chat 44). It owns the ball and the twenty-two when
 * the engine has written an account for the minute.
 */
import {
  startPlay, playSequence, step as stepPlay, finished as finishedPlay, formUp, isKickoff, type Play,
} from '../../../lib/pitchPlay'
import { PITCH_X, PITCH_Y } from '../../../lib/engine/narrative'
/** a board that opens the advert panel is lit like a screen -- see lib/adGlow.ts */
import {
  faceLight, FACE_LIFT, FACE_SHEEN, LIGHT,
  SPILL_ALPHA, SPILL_LIGHT, SPILL_OUT, SPILL_PASSES,
} from '../../../lib/adGlow'

/**
 * STAGE 2 IS NOT FINISHED, SO IT IS OFF (chat 44).
 *
 * The renderer below can play the engine's account, and does it well
 * enough that the men and the shape audit clean -- but a believable
 * passage of play runs about ten seconds and the live clock gives four a
 * match minute, so it currently starts every move and reaches the end of
 * none. A manager would see the build-up to every shot and never the shot,
 * which is worse than what he has.
 *
 * It stays off until that is settled and sim/playback.ts is clean. The
 * engine still WRITES the account either way -- that costs nothing, it is
 * outcome-neutral, and it means matches played between now and then are
 * ready for the day this flips.
 *
 * Everything else in this file is unchanged and still in charge.
 */
const PLAY_THE_ACCOUNT = false

/**
 * HOW LONG THE SHAPE TAKES TO RESET FOR A KICK-OFF (chat 45).
 *
 * Long enough to read as both sides walking into their own half, short
 * enough to hide inside the dead ball it belongs to: the goal
 * celebration runs three seconds, and half time is a whistle with no
 * football on either side of it.
 */
const RESET_MS = 1800
import {
  startPassage, nextMoment, step as stepSim, SPEED_UP, PASSAGE, type Sim,
} from '../../../lib/matchSim'

export interface PitchStageProps {
  prev: Moment | null
  next: Moment | null
  prevAt: number
  nextAt: number
  now: number
  restartUntil: number
  /**
   * the goal just scored: the net flashes, and the celebration goes up
   * over the middle of the pitch. `who` and `club` are optional so a
   * caller that only wants the flash still compiles.
   */
  scored: {
    team: 'home' | 'away' | null
    at: number
    who?: string | null
    club?: string | null
  } | null
  /** substitutions and tactic changes to slide in */
  ticker: { ev: Moment; at: number }[]
  pausedFor: number | null
  homeShape: { def: number; mid: number; fwd: number }
  awayShape: { def: number; mid: number; fwd: number }
  /**
   * The eleven on each side (chat 44). The account names people, so the
   * pitch has to know which dot is which man. Absent for a match that
   * started before this shipped, which falls back to the old passage.
   */
  /**
   * STAGE 2, ON FOR THIS ONE CALLER ONLY (chat 44).
   *
   * Not an environment variable: a variable can be set on the wrong
   * deployment, and Ola asked me to make sure the preview setting cannot
   * accidentally enable it for production. A prop cannot. The live match
   * page does not pass it and therefore cannot turn it on, whatever any
   * configuration anywhere says; /replay passes it and nothing else does.
   */
  playAccount?: boolean
  /**
   * Playback has finished. The canvas keeps drawing the final picture,
   * but a caption describing an action that stopped happening is a lie
   * about the present -- the replay ended on a frozen OFFSIDE for eight
   * seconds because the label fades on p.t, and p.t stops when the
   * stepping does.
   */
  ended?: boolean
  homeLineup?: { name: string; position: string }[]
  awayLineup?: { name: string; position: string }[]
  homeColor: string
  awayColor: string
  /** what each side was told to do, so the simulation can show it */
  homeTactic?: string | null
  awayTactic?: string | null
  swapped: boolean
  adverts?: Advert[]
  /**
   * SAMPLE CONFIGURATION, AND NOTHING ELSE USES IT. The development pitch
   * passes playlists in directly so a rotation can be shown without a single
   * row of production advertising being touched. The live page never sets it.
   */
  adPlaylists?: Partial<Record<SlotId, Advert[]>>
  /**
   * Presentation only (see lib/pitchWeather.ts). Derived from the fixture's
   * own id so it is the same on every refresh and every replay, and read by
   * nothing that decides a result.
   */
  weather?: Weather
  /** the fixture's id, which seeds the skyline so one match keeps one city */
  sceneSeed?: string | null
  /**
   * 'slide' interpolates across the whole minute between two moments, which
   * is what shipped. 'highlight' shows the last few seconds before the moment
   * -- two or three passes at a pass's pace -- and cuts, which is what
   * Football Manager does (chat 43).
   */
  /**
   * 'sim' plays a real passage of football -- men with velocity who press,
   * support and transition, a ball that is carried, passed and intercepted --
   * steered to end where the engine said (chat 43). 'highlight' and 'slide'
   * are the two older ways of drawing a ball between two invented points.
   */
  mode?: 'slide' | 'highlight' | 'sim'
}

const SAYS: Record<string, string> = {
  goal: 'GOAL', own_goal: 'OWN GOAL', penalty_goal: 'PENALTY SCORED',
  penalty_missed: 'PENALTY MISSED', shot_saved: 'SAVED', shot_missed: 'OFF TARGET',
  shot_blocked: 'BLOCKED', corner: 'CORNER', offside: 'OFFSIDE', foul: 'FOUL',
  yellow_card: 'YELLOW CARD', red_card: 'RED CARD', tackle: 'WINS IT BACK',
  attack: 'ON THE BALL', substitution: 'SUBSTITUTION',
}

const GOALS = ['goal', 'own_goal', 'penalty_goal']
const SHOTS = ['shot_saved', 'shot_missed', 'shot_blocked', 'penalty_missed', ...GOALS]

/**
 * Artwork, loaded once and kept. A board with a picture on it draws the
 * picture; a board without one draws its colours and its words. Nothing waits
 * on a download -- until the image is there the board paints as it would have
 * done anyway, so a slow or missing file costs the match nothing.
 */
const art = new Map<string, HTMLImageElement | null>()
function artwork(src: string | null | undefined): HTMLImageElement | null {
  if (!src) return null
  if (art.has(src)) return art.get(src) ?? null
  if (typeof Image === 'undefined') return null
  const img = new Image()
  img.decoding = 'async'
  img.onerror = () => art.set(src, null)
  img.src = src
  art.set(src, img)
  return img
}

/**
 * One advertising board, painted into its own quad so it keeps the pitch's
 * perspective rather than sitting flat on the glass.
 *
 * A VACANT BOARD SAYS SO AND GOES NO FURTHER. It is painted in the ground's
 * own dark colours, not an advertiser's, and the link layer in the page
 * gives it no href -- an empty space must not send anybody anywhere.
 */
function paintFace(
  ctx: CanvasRenderingContext2D, b: Board, ad: Advert | null, alpha: number,
  /** 0 for a board that does nothing; up to 1 for one that is lit like a screen */
  lit = 0,
) {
  const q = b.quad
  const vacant = !ad
  const w = b.box.w
  const h = b.box.h

  ctx.save()
  ctx.globalAlpha = alpha
  ctx.beginPath()
  ctx.moveTo(q[0][0], q[0][1])
  for (let i = 1; i < q.length; i++) ctx.lineTo(q[i][0], q[i][1])
  ctx.closePath()
  ctx.clip()

  const bg = vacant ? 'rgba(14,22,28,0.92)' : (ad!.bg || '#101820')
  const img = vacant ? null : artwork(ad!.image)
  const hasArt = !!(img && img.complete && img.naturalWidth > 0)

  /*
    THE FACE, AS ONE THING THAT CAN BE PAINTED TWICE. The second pass is what
    makes a screen a screen -- see below -- and it has to be the same pixels
    as the first, down to the crop and the fitted type, or the board would
    glow slightly out of register with itself.
  */
  let text = ''
  let size = 0
  if (!hasArt) {
    text = vacant ? VACANT : (ad!.body || ad!.sponsor || '')
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    size = Math.min(30, h * 0.62)
    ctx.font = `700 ${size}px 'Barlow Semi Condensed', system-ui, sans-serif`
    while (ctx.measureText(text).width > w - 18 && size > 7) {
      size -= 0.5
      ctx.font = `700 ${size}px 'Barlow Semi Condensed', system-ui, sans-serif`
    }
  }
  const face = () => {
    ctx.fillStyle = bg
    ctx.fillRect(b.box.x, b.box.y, w, h)
    if (hasArt) {
      // fill the board, cropping rather than squashing the advertiser's artwork
      const scale = Math.max(w / img!.naturalWidth, h / img!.naturalHeight)
      const dw = img!.naturalWidth * scale
      const dh = img!.naturalHeight * scale
      ctx.drawImage(img!, b.box.x + (w - dw) / 2, b.box.y + (h - dh) / 2, dw, dh)
    } else {
      ctx.fillStyle = vacant ? 'rgba(150,170,182,0.70)' : (ad!.fg || '#F3F6F8')
      ctx.fillText(text, b.box.x + w / 2, b.box.y + h / 2 + 1)
    }
  }

  face()

  /*
    LIT FROM WITHIN, BY ADDING THE PICTURE TO ITSELF.

    A board that opens the advert panel is lit like a digital hoarding, and
    the way to brighten a picture without spoiling it is to add it to itself
    rather than to wash white over it. A wash lifts every channel towards
    white, which is exactly how an orange goes pale; adding the picture to
    itself lifts each channel in proportion to what is already there, so Tolz
    Kitchen's orange gets more orange and its white -- already 253 of a
    possible 255 -- simply stays white. The photograph and the lettering keep
    their own colours and their contrast with each other.

    It is the advertiser's own pixels, drawn a second time by the canvas at
    paint time. Their uploaded file is read and never written.
  */
  if (lit > 0) {
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha = alpha * FACE_LIFT * lit
    face()
  }

  ctx.restore()
}

/**
 * THE BOARD, WITH WHICHEVER OF ITS ADVERTS IS UP.
 *
 * `at` is elapsed VISIBLE time from lib/adRotation -- not the match clock,
 * and not the simulation's. The rotation is therefore unaffected by watching
 * a replay at 2x or 4x, and it stops while the tab is hidden. `showing` is
 * the same function the clickable layer runs, so what is painted here and
 * what a tap opens are by construction the same advert.
 *
 * The dissolve paints the outgoing advert at full strength and the incoming
 * one over it, which is cheaper than two alpha passes and, at this size,
 * indistinguishable from one. A playlist of one never dissolves, and nor does
 * anything for a viewer who has asked for less motion: `showing` hands back
 * mix: 1 and there is nothing to fade.
 */
function trace(ctx: CanvasRenderingContext2D, q: [number, number][]) {
  ctx.moveTo(q[0][0], q[0][1])
  for (let i = 1; i < q.length; i++) ctx.lineTo(q[i][0], q[i][1])
  ctx.closePath()
}

/**
 * A quad clipped OUT of everything that follows: the stage, with a hole in
 * it. Clips intersect, so calling this twice leaves what is outside both
 * quads -- which is why the two rules below are two calls and not two holes
 * in one even-odd path. One path holding both would have turned the strip
 * where the near board laps over the turf edge back ON, that strip being
 * inside two holes at once, and it is the one place both rules apply.
 */
function hole(ctx: CanvasRenderingContext2D, q: [number, number][]) {
  ctx.beginPath()
  ctx.rect(0, 0, STAGE_W, STAGE_H)
  trace(ctx, q)
  ctx.clip('evenodd')
}

/** the bounding box of a quad, since a trapezoid's own box is not its face */
function bounds(q: [number, number][]) {
  const xs = q.map((p) => p[0])
  const ys = q.map((p) => p[1])
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}

/**
 * THE SHEEN ON A LIT FACE.
 *
 * The brightening itself happens in `paintFace`, by adding the advert to
 * itself; this is the touch on top of it. A backlit panel is brightest where
 * its lamps are, and a face lifted dead flat looks like a sticker of a
 * screen, so a little warm light is laid down the face from the top edge.
 *
 * `screen` rather than a plain fill, because `screen` cannot darken a pixel
 * and cannot push one past 255: Tolz Kitchen's white background measures 253
 * before this and 253 after it. Inside the board's own quad and nowhere else,
 * and before the frame goes on, so the frame still reads as a frame in front
 * of a bright panel.
 */
function liftFace(ctx: CanvasRenderingContext2D, b: Board, lit: number) {
  if (lit <= 0) return
  const r = bounds(b.quad)
  ctx.save()
  ctx.beginPath()
  trace(ctx, b.quad)
  ctx.clip()
  ctx.globalCompositeOperation = 'screen'

  const sheen = ctx.createLinearGradient(0, r.y, 0, r.y + r.h)
  sheen.addColorStop(0, `rgba(${LIGHT},${(FACE_SHEEN * lit).toFixed(3)})`)
  sheen.addColorStop(1, `rgba(${LIGHT},0)`)
  ctx.fillStyle = sheen
  ctx.fillRect(r.x, r.y, r.w, r.h)

  ctx.restore()
}

/**
 * THE LIGHT THE SCREEN THROWS ON WHAT IS AROUND IT.
 *
 * This is the part that makes a board read as lit rather than as brightly
 * printed, and it is why the first attempt -- a thin gold line on the frame
 * -- did not. A screen you believe in is a screen that is lighting its
 * surroundings: the frame, the legs it stands on, the concourse behind it.
 *
 * It is drawn as the board's own shadow, in warm white, with the board
 * clipped away. A canvas has no outer-glow primitive; a blur hung off a shape
 * whose own area is clipped out is the one, and stacking SPILL_PASSES of
 * decreasing reach is what turns a blur with a hard inner edge into a
 * falloff.
 *
 * THREE THINGS IT CANNOT TOUCH, each a clipped-out hole:
 *
 *   the playing surface   the turf quad, so no light of any kind lands on
 *                         the grass the football is played on
 *   the artwork           the board's own quad, so the spill cannot wash
 *                         back inwards over the picture it comes from
 *   the other adverts     every other board's quad, so one advertiser's
 *                         screen never lights another's face
 *
 * Painted after `drawHoardingFrame` and `drawStructureFrames`, because the
 * frame is seven units of charcoal laid along the quad's edge and anything
 * drawn before it is buried underneath it. That was how the first version of
 * this failed on both city hoardings.
 */
function drawSpill(
  ctx: CanvasRenderingContext2D, b: Board, all: Board[], lit: number,
) {
  if (lit <= 0) return
  const c = corners()
  ctx.save()

  hole(ctx, [
    [c.farLeft.x, c.farLeft.y], [c.farRight.x, c.farRight.y],
    [c.nearRight.x, c.nearRight.y], [c.nearLeft.x, c.nearLeft.y],
  ])
  hole(ctx, b.quad)
  for (const o of all) if (o.slot !== b.slot) hole(ctx, o.quad)

  /*
    SHADOW BLUR IS IN DEVICE PIXELS, not in the units everything else here is
    drawn in: the stage is scaled by the device pixel ratio, and the blur
    ignores that scale. Left alone, the spill would reach SPILL_OUT units on a
    plain screen and half that on a phone -- the devices it matters on. The
    scale is read back off the transform and multiplied in, so SPILL_OUT
    means the same distance everywhere.
  */
  const k = ctx.getTransform().a || 1

  // light adds to what it falls on; it never replaces it
  ctx.globalCompositeOperation = 'lighter'
  ctx.fillStyle = '#000'
  for (let p = 0; p < SPILL_PASSES; p++) {
    ctx.shadowColor = `rgba(${SPILL_LIGHT},${(SPILL_ALPHA * lit / SPILL_PASSES).toFixed(3)})`
    ctx.shadowBlur = SPILL_OUT * k * (1 - p / SPILL_PASSES)
    ctx.beginPath()
    trace(ctx, b.quad)
    ctx.fill()
  }

  ctx.restore()
}

/**
 * How lit a board is right now, or 0 if it is not a board that opens.
 *
 * `openable` is the same predicate BoardLinks uses to decide whether to
 * render a button at all, read from the same advert clock at the same
 * millisecond, so the light and the tap target cannot disagree: a house
 * message or an unsold face is never lit, and never looks tappable.
 */
function litness(b: Board, at: number, reduced: boolean): number {
  const s = showing(b.ads, at, reduced)
  if (!openable(s.ad)) return 0
  return faceLight(s.count, at, reduced)
}

function drawBoard(
  ctx: CanvasRenderingContext2D, b: Board, at: number, reduced: boolean,
) {
  const s = showing(b.ads, at, reduced)
  // a board that opens the advert panel is lit; one that does nothing is not
  const lit = litness(b, at, reduced)
  if (s.out) paintFace(ctx, b, s.out, 1, lit)
  paintFace(ctx, b, s.ad, s.out ? s.mix : 1, lit)

  // and the sheen over the top of it, inside the quad only and under the frame
  liftFace(ctx, b, lit)

  // the frame, drawn on the quad so the trapezoid reads as a board in space
  const q = b.quad
  ctx.strokeStyle = 'rgba(0,0,0,0.5)'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(q[0][0], q[0][1])
  for (let i = 1; i < q.length; i++) ctx.lineTo(q[i][0], q[i][1])
  ctx.closePath()
  ctx.stroke()
}

/**
 * THE SCENERY AND THE BOARDS, in the order a camera sees them.
 *
 * Sky, then the city behind the ground, then the stands in the wedges either
 * side, then the hoarding behind the far goal -- and only then the turf. The
 * ordering is the safety rule as much as the picture: everything that is not
 * football is painted BEFORE the playing surface, so no amount of wrong
 * geometry in the scenery can ever end up on top of a player or a marking.
 */
function drawGround(
  ctx: CanvasRenderingContext2D,
  boards: Board[],
  /** elapsed VISIBLE time, which is what turns the advert playlists */
  adAt: number,
  reduced: boolean,
  weather: Weather,
  seed: number,
) {
  const look = LOOK[weather]
  const c = corners()

  ctx.fillStyle = '#0B1712'
  ctx.fillRect(0, 0, STAGE_W, STAGE_H)

  /*
    THE PLACE THE GROUND STANDS IN, back to front: sky, a distant skyline,
    the landscaped ground, the concourse round the pitch, the city either
    side, and the posts the two hoardings stand on. Then the hoarding faces
    and the far board, and the frames round the hoardings last so the faces
    sit inside them.

    All of it is above this line in the function and the turf is below it,
    which is the guarantee that none of it can end up over a player.
  */
  const horizon = c.farLeft.y - 6
  drawSky(ctx, weather, horizon)
  drawSkyline(ctx, weather, seed, horizon)
  drawGroundAndPrecinct(ctx, weather, seed, c)
  drawCity(ctx, weather, seed, c)
  drawHoardingLegs(ctx, weather, boards)

  /*
    EVERY FACE EXCEPT THE NEAR BOARD, which is nearer the camera than the turf
    and is therefore painted after it, further down.

    A STRUCTURE WITH NOTHING BOOKED ON IT IS LEFT ALONE. drawCity has already
    given it an unsold face -- dark, with a flash of light and a gold frame --
    and that is a better answer than painting "ADVERTISE HERE" autofitted into
    thirty-six units of width, which comes out at about seven pixels on a
    phone. `filled` is the ones that did get painted, so the gold frame goes
    back round those and only those.
  */
  const filled = new Set<string>()
  const painted: Board[] = []
  for (const b of boards) {
    if (b.slot === 'near') continue
    if (b.slot === 'tower-left' || b.slot === 'screen-right') {
      if (!b.ads.length) continue
      filled.add(b.slot)
    }
    drawBoard(ctx, b, adAt, reduced)
    painted.push(b)
  }
  drawHoardingFrame(ctx, weather, boards)
  drawStructureFrames(ctx, weather, c, filled)
  // and the spill, last of the three, over the frames it washes across
  for (const b of painted) drawSpill(ctx, b, boards, litness(b, adAt, reduced))

  /**
   * THE BOARDS, behind the far touchline.
   *
   * One board, not four (chat 43, Ola: "the fonts are small and you have to
   * zoom in the screen to see"). The arithmetic is unforgiving: the far
   * touchline is about 480 units wide, the stage is 820, and a phone draws
   * that 820 at around 375 real pixels -- so everything here is shrunk to
   * less than half. Split four ways, a panel had 120 units for thirty
   * characters, which came out near five pixels on a phone.
   *
   * Undivided, the same copy gets the whole width and can be set four times
   * larger. A stadium's LED strip is one continuous board showing one advert
   * at a time anyway, so this is also the more honest picture. They simply
   * come round faster to make up for showing one at once.
   */
  // ---- the turf ------------------------------------------------------
  const fl = project(0, 0)
  const fr = project(W, 0)
  const nr = project(W, H)
  const nl = project(0, H)
  ctx.fillStyle = look.turf
  ctx.beginPath()
  ctx.moveTo(fl.x, fl.y)
  ctx.lineTo(fr.x, fr.y)
  ctx.lineTo(nr.x, nr.y)
  ctx.lineTo(nl.x, nl.y)
  ctx.closePath()
  ctx.fill()

  // mown stripes run along the pitch, so they converge with it
  ctx.save()
  ctx.clip()
  ctx.fillStyle = look.turfStripe
  for (let i = 0; i < 8; i += 2) {
    const a = project((i * W) / 8, 0)
    const b = project(((i + 1) * W) / 8, 0)
    const c = project(((i + 1) * W) / 8, H)
    const d = project((i * W) / 8, H)
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.lineTo(c.x, c.y)
    ctx.lineTo(d.x, d.y)
    ctx.closePath()
    ctx.fill()
  }
  ctx.restore()

  /*
    THE LIGHT OF THE DAY.

    One wash over the ground and the scenery, and it stops here: the
    markings, the goals, the players and the ball are all drawn after it, so
    nothing anybody has to see clearly is tinted. Warm and barely there in
    the sun, cool and a little heavier in the rain. This is the thing that
    makes the two conditions tell apart at a glance on a phone, where the
    difference in the grass alone is too small to notice.
  */
  ctx.fillStyle = look.cast
  ctx.fillRect(0, 0, STAGE_W, STAGE_H)

  // a wet pitch, under the markings so it never softens a line
  drawWet(ctx, weather, c)

  // ---- markings ------------------------------------------------------
  ctx.strokeStyle = 'rgba(255,255,255,0.8)'
  ctx.lineWidth = 2
  const line = (pts: [number, number][]) => {
    ctx.beginPath()
    pts.forEach(([x, y], i) => {
      const q = project(x, y)
      if (i === 0) ctx.moveTo(q.x, q.y)
      else ctx.lineTo(q.x, q.y)
    })
    ctx.stroke()
  }
  line([[6, 6], [W - 6, 6], [W - 6, H - 6], [6, H - 6], [6, 6]])
  line([[W / 2, 6], [W / 2, H - 6]])
  // boxes
  line([[6, H / 2 - 110], [106, H / 2 - 110], [106, H / 2 + 110], [6, H / 2 + 110]])
  line([[W - 6, H / 2 - 110], [W - 106, H / 2 - 110], [W - 106, H / 2 + 110], [W - 6, H / 2 + 110]])
  line([[6, H / 2 - 45], [42, H / 2 - 45], [42, H / 2 + 45], [6, H / 2 + 45]])
  line([[W - 6, H / 2 - 45], [W - 42, H / 2 - 45], [W - 42, H / 2 + 45], [W - 6, H / 2 + 45]])
  // the centre circle, as an ellipse in the pitch's own coordinates
  ctx.beginPath()
  for (let a = 0; a <= 64; a++) {
    const th = (a / 64) * Math.PI * 2
    const q = project(W / 2 + Math.cos(th) * 55, H / 2 + Math.sin(th) * 55)
    if (a === 0) ctx.moveTo(q.x, q.y)
    else ctx.lineTo(q.x, q.y)
  }
  ctx.stroke()

  // ---- goals, with netting -------------------------------------------
  /*
    A GOAL HAS A BACK TO IT.

    What was here was a flat pane across the goalmouth with a 10% white wash:
    correct posts, no goal. A goal is a box -- a mouth on the goal line and a
    second, smaller frame set back behind it -- and the net is the mesh
    stretched between the two. Drawing both frames and joining the corners is
    all the depth this view needs, and it is the thing that makes the ball
    look as though it has gone IN rather than past.

    DEPTH goes outwards from the pitch, which is -x at the left goal and +x at
    the right, so the back frame is projected from a point off the field. The
    mesh is drawn thin and faint: it must read as a net at a glance and still
    leave a ball in front of it perfectly visible, which is the whole reason
    the old flat pane was only 10% white.
  */
  for (const end of [0, W] as const) {
    const out = end === 0 ? -1 : 1
    const DEPTH = 15           // how far the goal reaches back, in pitch units
    const HEIGHT = 26          // the crossbar, in the same units lift() takes
    const BACK = 0.82          // the back frame sits a little lower on screen

    const mouthTop = project(end, H / 2 - 30)
    const mouthBot = project(end, H / 2 + 30)
    const backTop = project(end + out * DEPTH, H / 2 - 27)
    const backBot = project(end + out * DEPTH, H / 2 + 27)

    const mTopHi = lift(mouthTop, HEIGHT)
    const mBotHi = lift(mouthBot, HEIGHT)
    const bTopHi = lift(backTop, HEIGHT * BACK)
    const bBotHi = lift(backBot, HEIGHT * BACK)

    // the net itself: a pale wash over the whole box, then the mesh
    ctx.save()
    ctx.beginPath()
    ctx.moveTo(mouthTop.x, mTopHi)
    ctx.lineTo(backTop.x, bTopHi)
    ctx.lineTo(backBot.x, bBotHi)
    ctx.lineTo(mouthBot.x, mBotHi)
    ctx.lineTo(mouthBot.x, mouthBot.y)
    ctx.lineTo(backBot.x, backBot.y)
    ctx.lineTo(backTop.x, backTop.y)
    ctx.lineTo(mouthTop.x, mouthTop.y)
    ctx.closePath()
    ctx.fillStyle = 'rgba(236,244,248,0.10)'
    ctx.fill()
    ctx.clip()

    ctx.strokeStyle = 'rgba(236,244,248,0.26)'
    ctx.lineWidth = 0.7
    // the strings running back from the mouth to the stanchion
    for (let i = 0; i <= 6; i++) {
      const t = i / 6
      const fx = mouthTop.x + (mouthBot.x - mouthTop.x) * t
      const fyTop = mTopHi + (mBotHi - mTopHi) * t
      const fyBot = mouthTop.y + (mouthBot.y - mouthTop.y) * t
      const bx = backTop.x + (backBot.x - backTop.x) * t
      const byTop = bTopHi + (bBotHi - bTopHi) * t
      const byBot = backTop.y + (backBot.y - backTop.y) * t
      ctx.beginPath(); ctx.moveTo(fx, fyTop); ctx.lineTo(bx, byTop); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(fx, fyBot); ctx.lineTo(bx, byBot); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(bx, byTop); ctx.lineTo(bx, byBot); ctx.stroke()
    }
    // and the courses running across it
    for (let i = 0; i <= 4; i++) {
      const t = i / 4
      const y1 = mTopHi + (mouthTop.y - mTopHi) * t
      const y2 = mBotHi + (mouthBot.y - mBotHi) * t
      const y3 = bTopHi + (backTop.y - bTopHi) * t
      const y4 = bBotHi + (backBot.y - bBotHi) * t
      ctx.beginPath()
      ctx.moveTo(mouthTop.x, y1)
      ctx.lineTo(backTop.x, y3)
      ctx.lineTo(backBot.x, y4)
      ctx.lineTo(mouthBot.x, y2)
      ctx.stroke()
    }
    ctx.restore()

    // the frame last, so the woodwork is crisp over its own net
    ctx.strokeStyle = 'rgba(255,255,255,0.95)'
    ctx.lineWidth = 2.4
    ctx.beginPath()
    ctx.moveTo(mouthTop.x, mouthTop.y)
    ctx.lineTo(mouthTop.x, mTopHi)
    ctx.lineTo(mouthBot.x, mBotHi)
    ctx.lineTo(mouthBot.x, mouthBot.y)
    ctx.stroke()
    // the stanchion at the back, thinner because it is further away
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'
    ctx.lineWidth = 1.3
    ctx.beginPath()
    ctx.moveTo(backTop.x, backTop.y)
    ctx.lineTo(backTop.x, bTopHi)
    ctx.lineTo(backBot.x, bBotHi)
    ctx.lineTo(backBot.x, backBot.y)
    ctx.stroke()
  }

  // ---- the near board, closest to the camera, drawn over the turf edge
  for (const b of boards) {
    if (b.slot !== 'near') continue
    drawBoard(ctx, b, adAt, reduced)
    drawSpill(ctx, b, boards, litness(b, adAt, reduced))
  }
}

export default function PitchStage({
  prev, next, prevAt, nextAt, now, restartUntil, scored, ticker, pausedFor,
  homeShape, awayShape, homeColor, awayColor, swapped, adverts = [], adPlaylists, mode = 'slide', weather = 'sunny', sceneSeed = null,
  homeTactic, awayTactic, homeLineup, awayLineup, playAccount = false, ended = false,
}: PitchStageProps) {
  const canvas = useRef<HTMLCanvasElement | null>(null)

  /** asked once: whether this viewer wants motion kept down */
  const reduced = useRef(false)
  useEffect(() => { reduced.current = prefersReducedMotion() }, [])

  /** where the ball has just been, for the tail behind a moving one */
  const trail = useRef<{ x: number; y: number }[]>([])

  /** the passage of football being played, in 'sim' mode */
  const passage = useRef<{ key: string; sim: Sim; owed: number } | null>(null)

  /** the account being played, when the engine has written one (chat 44) */
  const play = useRef<{ key: string; play: Play; quiet: boolean; formUntil: number } | null>(null)
  /** the tab was hidden since the last frame, so the next one rejoins rather than smears */
  const wasHidden = useRef(false)
  /** how far into the passage the previous frame was asked for, to size this frame's budget */
  const lastWant = useRef(0)

  const live = useRef({
    prev, next, prevAt, nextAt, restartUntil, scored, ticker, pausedFor,
    homeShape, awayShape, homeColor, awayColor, swapped, adverts, adPlaylists, mode, homeTactic, awayTactic, weather, sceneSeed,
    homeLineup, awayLineup, playAccount, ended,
    offset: now - Date.now(),
  })
  live.current = {
    prev, next, prevAt, nextAt, restartUntil, scored, ticker, pausedFor,
    homeShape, awayShape, homeColor, awayColor, swapped, adverts, adPlaylists, mode, homeTactic, awayTactic, weather, sceneSeed,
    homeLineup, awayLineup, playAccount, ended,
    offset: now - Date.now(),
  }

  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const ctx = el.getContext('2d')
    if (!ctx) return

    const dpr = Math.min(2, window.devicePixelRatio || 1)
    el.width = STAGE_W * dpr
    el.height = STAGE_H * dpr
    ctx.scale(dpr, dpr)

    let raf = 0
    let last = performance.now()
    const at: { home: { x: number; y: number }[]; away: { x: number; y: number }[] } = {
      home: [], away: [],
    }
    /** how far through his stride each man is, kept between frames */
    const stride: { home: number[]; away: number[] } = { home: [], away: [] }
    let traits = {
      home: traitsOf(live.current.homeShape, true),
      away: traitsOf(live.current.awayShape, false),
    }
    let shapeKey = ''

    /**
     * CLAMP TIME, NOT DISTANCE (chat 45, Ola's rules).
     *
     * requestAnimationFrame is paused in a background tab, so the first
     * frame after a manager comes back carries a delta of seconds, and
     * a delta of seconds asked the simulation for seconds of football
     * in one paint. The raw gap is kept only to notice that it
     * happened; the simulation is never given more than a frame's
     * worth of it.
     */
    const step = (ts: number) => {
      const raw = (ts - last) / 1000
      const dt = clampN(raw, 0, 1 / 30)
      // did the tab go away and come back? then we rejoin, we do not smear
      const rejoined = raw > 0.5 || wasHidden.current
      wasHidden.current = false
      last = ts
      const L = live.current
      const key = `${L.homeShape.def}${L.homeShape.mid}${L.awayShape.def}${L.awayShape.mid}`
      if (key !== shapeKey) {
        traits = { home: traitsOf(L.homeShape, true), away: traitsOf(L.awayShape, false) }
        shapeKey = key
      }

      const frozen =
        L.pausedFor !== null ||
        (L.prev !== null && ['kickoff', 'half_time', 'full_time'].includes(L.prev.type))
      const nowAt = Date.now() + L.offset

      /**
       * A PASSAGE OF FOOTBALL (chat 43).
       *
       * One is started for each moment the engine reports and played out at
       * a fixed step, so it runs the same on a fast phone and a slow one and
       * the same for everybody watching. It ends where the engine said, and
       * the window between moments is not drawn at all -- a cut, which is
       * what a broadcast does and what Football Manager does.
       */
      /**
       * THE ACCOUNT, PLAYED (chat 44, stage 2).
       *
       * When the engine has written one -- every match kicked off from here
       * on -- the pitch plays it: the ball is passed by a named man to
       * another named man, from where he is standing, and the twenty-two
       * move because of it. Nothing is aimed at an outcome any more.
       *
       * The block below it is the old passage generator, and it now runs
       * for ONE reason only: a match that kicked off before this shipped
       * has no account in its events, and those managers still have to see
       * football. It is dead code the moment the last of them finishes.
       */
      /**
       * ONCE A MATCH PLAYS THE ACCOUNT, IT KEEPS PLAYING IT (chat 45).
       *
       * This used to also require L.next.sequence, so the moment the
       * thing being played towards was a whistle, a half-time, an
       * atmosphere line or a manager's tactic card -- seven of them in
       * the round 8 match -- the renderer fell through to the old
       * passage generator below. That generator keeps its own, separate
       * set of positions, and `passage.current = null` a few lines down
       * means the account had already thrown them away. So it rebuilt
       * all twenty-two at their formation posts: a teleport out. When
       * the next football event arrived it switched back to the account,
       * where the men still were: a teleport back. Fourteen of those in
       * one match, each about a fifth of a second, which is exactly what
       * Ola filmed at 3:34.6 and 5:58.4.
       *
       * A whistle has no football in it to draw. So the account model
       * stays in charge for the whole match and simply carries on
       * settling the men where it left them.
       */
      const playsAccount =
        (playAccount || PLAY_THE_ACCOUNT) &&
        L.mode === 'sim' && !frozen &&
        (L.homeLineup?.length ?? 0) > 0 && (L.awayLineup?.length ?? 0) > 0
      /**
       * WHICHEVER MOMENT ACTUALLY HAS AN ACCOUNT (chat 45).
       *
       * This used to read L.next.sequence and nothing else, and in a
       * LIVE match there is no such thing. The page hands down a
       * placeholder -- { minute: 0, type: 'attack', team, player: null,
       * commentary: '' } -- because the server deliberately never says
       * what is about to happen. No sequence, so play.current was never
       * created, and every live match Ola has watched -- round 8 and
       * round 9 among them -- ran on the OLD passage generator. Stage 2
       * had never once rendered a live match.
       *
       * The two callers also mean different things by `next`. /replay
       * passes the moment it is PLAYING; the match page passes the one
       * AHEAD, with the moment being described in `prev`. So take
       * whichever of the two actually carries an account: /replay keeps
       * playing `next` exactly as before, and a live match now plays
       * `prev` -- the moment the commentary card is describing, across
       * the window in which it is the latest. The ball is then carried
       * by the man being named.
       */
      const playing = L.next?.sequence ? L.next : L.prev?.sequence ? L.prev : null
      const account = playing?.sequence ?? null
      const hasAccount =
        playsAccount && (account != null || play.current !== null)

      /**
       * A PITCH IS NEVER EMPTY (chat 45).
       *
       * hasAccount says whether to ADVANCE the account. It was also
       * deciding whether to DRAW it, and those are not the same
       * question. `frozen` is true whenever the last moment was a
       * kickoff, a half time or a full time -- and it switches
       * hasAccount off while the branch that would rebuild the old
       * passage model also refuses to run, the account having already
       * set passage.current to null. Neither model in charge, nothing
       * drawn, twenty-two men gone from the pitch. Ola watched it
       * happen on his laptop and it stayed empty from the 7th minute to
       * the 21st.
       *
       * Harmless before Stage 2, because the branch that nulls the old
       * model almost never ran. Now it runs constantly.
       *
       * So the men are drawn whenever the account HAS men, whether or
       * not it is being advanced this frame. A whistle freezes the
       * football; it does not remove the players. The caption below
       * still goes by hasAccount, because a frozen moment has no action
       * to narrate.
       */
      const drawAccount = play.current !== null && L.mode === 'sim'

      if (hasAccount) {
        if (account && playing) {
          const key = `${L.prevAt}|${playing.minute}|${playing.type}|${playing.team}`
          if (!play.current) {
            play.current = {
              key: '',
              play: startPlay(
                L.homeLineup ?? [], L.awayLineup ?? [],
                L.homeTactic ?? 'balanced', L.awayTactic ?? 'balanced',
              ),
              quiet: false,
              formUntil: 0,
            }
          }
          const total = account.actions.reduce((s, a) => s + a.seconds, 0)
          /**
           * The window this passage has to play in. Live, that runs from
           * the moment to the server's hint at the next one -- but the
           * server stops hinting at the end of a match, and nextAt then
           * equals prevAt. A zero window makes `through` 1 on the first
           * frame and the whole passage goes by in one, which is the
           * teleport we have chased all day. With no window to fit, the
           * passage simply takes as long as it takes.
           */
          const span = L.nextAt > L.prevAt ? L.nextAt - L.prevAt : total * 1000
          if (play.current.key !== key) {
            // the men and the ball stay exactly where the last account left
            // them; only the account being played changes
            playSequence(play.current.play, account, Math.max(0.5, span / 1000))
            play.current.key = key
            /**
             * BACKGROUND FOOTBALL IS NOT CAPTIONED (chat 45).
             *
             * narrateIdle fills the minutes the engine left empty, and one
             * of its kinds -- recover, when a press wins the ball back --
             * is in the caption map. So WON IT would pop up over a passage
             * that decides nothing, several times a minute, drawing the eye
             * to the least important thing on the pitch. Recorded on the
             * passage as it is loaded rather than read from the props, so
             * the caption always describes the football actually running.
             */
            play.current.quiet = playing.filler === true
            /**
             * A KICK-OFF RESETS THE SHAPE (chat 45).
             *
             * Not every restart: a throw-in or a goal kick should flow on
             * from wherever the men are. A kick-off restarts the MATCH,
             * and both sides belong in their own half for it. The glide
             * runs while the ball is dead on the centre spot -- under the
             * celebration after a goal, under the whistle at half time --
             * and the passage itself waits for it.
             */
            play.current.formUntil = isKickoff(account) ? nowAt + RESET_MS : 0
            lastWant.current = 0   // a new passage: `want` starts from zero again
          }
          const through = clampN((nowAt - L.prevAt) / Math.max(1, span), 0, 1)
          const want = through * total
          const p = play.current.play
          const soFar = () => {
            let t = 0
            for (let i = 0; i < p.at && i < p.actions.length; i++) t += p.actions[i].seconds
            return t + p.t
          }

          /**
           * A FRAME GETS A FRAME'S WORTH OF FOOTBALL.
           *
           * This used to run until it reached `want`, up to 1200 steps,
           * so one paint could contain eighty metres of running. The
           * cap is on TIME, not on distance: clamping how far a man may
           * move while the clock ran on would leave him chasing a ball
           * that had already gone.
           *
           *   behind by a little  -- catch up at 1.5x, which is
           *                          invisible, and drop back to 1x
           *   behind by a lot, or the tab was hidden -- do not animate
           *                          through it at all. Cut to the true
           *                          state and rejoin, the way a
           *                          broadcast returns from an advert.
           */
          /**
           * THE BUDGET IS 1.5x WHAT THIS FRAME ASKED FOR, not 1.5x real
           * time. A manager watching a replay at 4x is ASKING for four
           * seconds of football a second, and a budget tied to the wall
           * clock would leave the pitch permanently behind, cutting
           * about once a second to catch up -- which is the glitch,
           * reintroduced at a different speed. Sizing it by how far
           * `want` moved since the last frame keeps 1x, 2x and 4x all
           * honest, and still leaves half a frame spare to recover with.
           */
          const asked = Math.max(0, want - lastWant.current)
          lastWant.current = want
          /**
           * THE ACCOUNT HAS RUN OUT AND THE NEXT HAS NOT ARRIVED (chat 45).
           *
           * Measured off a recording of a live match: the pitch played
           * about two seconds of football and then stood PERFECTLY still
           * for about two more, over and over, while the browser painted
           * a flawless 60fps with no long tasks. Nothing was blocked. The
           * passage simply reached its end, finishedPlay() went true, and
           * both loops below then exited on their first test -- so no
           * step ran at all until the next poll brought a new key.
           *
           * The branch underneath this one already knows what to do while
           * there is no football to play: let the men go on settling
           * towards their stations, which is what players do between
           * phases. It could never run, because `playing` falls back to
           * L.prev, so a FINISHED passage still counted as one to play.
           *
           * So: finished means settle. No new football is invented -- the
           * ball stays exactly where the passage left it (checked: it does
           * not move in any of the 77 passages of seed 7), nobody is
           * repositioned, and the clock agrees, because `want` and
           * `soFar` are both sitting at the end of the same passage.
           */
          /**
           * While the shape is resetting the football waits. The ball is
           * already on the spot -- playSequence put it there -- so what is
           * on screen is a dead ball and two sides walking into position.
           */
          const resetting = play.current.formUntil > nowAt
          const behind = want - soFar()
          if (resetting) {
            // only the football waits; the frame still draws, so the glide
            // is on screen rather than the pitch freezing for two seconds
            formUp(p, dt, Math.max(dt, (play.current.formUntil - nowAt) / 1000))
          } else if (finishedPlay(p)) {
            stepPlay(p, dt)
          } else if (behind > 0) {
            let guard = 0
            if (behind > 2 || rejoined) {
              // a clean cut: arrive at the truth in one frame, deliberately
              while (soFar() < want && !finishedPlay(p) && guard++ < 4000) stepPlay(p, 1 / 120)
            } else {
              const until = Math.min(want, soFar() + Math.max(asked * 1.5, dt))
              while (soFar() < until && !finishedPlay(p) && guard++ < 240) stepPlay(p, 1 / 120)
            }
          }
        } else if (play.current) {
          /**
           * Nothing to play: the whistle has gone, or a card has slid in.
           * The men keep the positions the last account left them in and
           * go on settling towards their stations, which is what players
           * do while the ball is dead. No new sequence, no reset.
           */
          stepPlay(play.current.play, dt)
        }
        passage.current = null
      } else if (L.mode === 'sim' && L.next && !frozen) {
        const key = `${L.prevAt}|${L.next.minute}|${L.next.type}|${L.next.team}|${L.homeTactic}|${L.awayTactic}`
        const end = spot(L.next)
        if (passage.current && passage.current.key !== key) {
          /**
           * A new moment, the same match. The men and the ball stay where
           * they are and only the thing being played towards changes --
           * rebuilding them put the whole pitch back at its formation posts
           * every four seconds, which is the teleport Ola saw.
           */
          nextMoment(passage.current.sim, {
            attacking: L.next.team === 'away' ? 'away' : 'home',
            endX: end[0],
            endY: end[1],
            endType: L.next.type,
            seed: keyOf(L.next),
          })
          passage.current.key = key
        } else if (!passage.current) {
          passage.current = {
            key,
            owed: 0,
            sim: startPassage({
              homeShape: L.homeShape,
              awayShape: L.awayShape,
              attacking: L.next.team === 'away' ? 'away' : 'home',
              endX: end[0],
              endY: end[1],
              endType: L.next.type,
              seed: keyOf(L.next),
              seconds: PASSAGE,
              homeTactic: L.homeTactic,
              awayTactic: L.awayTactic,
            }),
          }
        }
        /**
         * Played to where the window has got to, not to the wall clock, so
         * the football and the commentary stay together through a slow frame
         * or a backgrounded tab. Fixed steps, for determinism.
         */
        const through = clampN((nowAt - L.prevAt) / Math.max(1, L.nextAt - L.prevAt), 0, 1)
        const want = through * PASSAGE
        const p = passage.current
        let guard = 0
        while (p.sim.t < want && guard++ < 600) stepSim(p.sim, 1 / 120)
      } else if (L.mode === 'sim') {
        passage.current = null
      }

      /**
       * Metres to the drawing grid. The account is written on a real pitch,
       * 105 by 68; the canvas works in 680 by 440. One conversion, in one
       * place, so the ball and the men cannot end up on different scales.
       */
      const mx = (x: number) => (x / PITCH_X) * W
      const my = (y: number) => (y / PITCH_Y) * H

      const ball =
        play.current && drawAccount
          ? {
              x: mx(play.current.play.ball.x),
              y: my(play.current.play.ball.y),
              holding: play.current.play.holder !== null,
              restart: false,
            }
          : L.mode === 'sim' && passage.current
          ? {
              x: passage.current.sim.ball.x,
              y: passage.current.sim.ball.y,
              holding: passage.current.sim.done,
              restart: false,
            }
          : L.mode === 'highlight'
            ? chainAt(L.prev, L.next, L.prevAt, L.nextAt, nowAt, L.restartUntil, frozen)
            : ballAt(L.prev, L.next, L.prevAt, L.nextAt, nowAt, L.restartUntil, frozen)
      const held = ball.restart || frozen

      /**
       * The sides change ends at half time, as they do in football (chat 41).
       * Only the playing area turns round: the camera stays on the same
       * touchline and the boards behind it do not move, so this flips the
       * logical x on its way to the screen rather than the picture.
       */
      const turn = (x: number) => (L.swapped ? W - x : x)


      drawGround(
        ctx,
        boardsFor(L.adverts, L.adPlaylists),
        /*
          THE ADVERT CLOCK, which is deliberately not any of the three other
          clocks in this loop. Not `nowAt`, which the replay compresses; not
          `performance.now()`, which keeps running in a hidden tab; and not
          the simulation's. Fifteen seconds of advertising has to be fifteen
          seconds of somebody watching.
        */
        adElapsed(),
        reduced.current,
        L.weather,
        seedOf(L.sceneSeed),
      )

      /**
       * THE NET FLASHES where the goal went in. Drawn before the players, so
       * whoever is standing in front of the goal is in front of the flash
       * too -- on a sloped view the alternative is a green glow painted over
       * a defender's head.
       */
      const nowMs = Date.now() + L.offset
      if (L.scored && nowMs < L.scored.at + 3000) {
        const fade = 1 - (nowMs - L.scored.at) / 3000
        const end = L.scored.team === 'home' ? W : 0
        const a = project(turn(end), H / 2 - 30)
        const b = project(turn(end), H / 2 + 30)
        ctx.fillStyle = `rgba(124,242,168,${(0.55 * fade).toFixed(3)})`
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(a.x, lift(a, 26))
        ctx.lineTo(b.x, lift(b, 26))
        ctx.lineTo(b.x, b.y)
        ctx.closePath()
        ctx.fill()
        // a ring going out from the goalmouth
        const grow = (nowMs - L.scored.at) / 3000
        ctx.strokeStyle = `rgba(255,255,255,${(0.8 * fade).toFixed(3)})`
        ctx.lineWidth = 3
        ctx.beginPath()
        ctx.ellipse(
          (a.x + b.x) / 2, (a.y + b.y) / 2,
          30 + grow * 90, (30 + grow * 90) * 0.4, 0, 0, Math.PI * 2,
        )
        ctx.stroke()
      }

      type Drawn = {
        depth: number
        x: number
        y: number
        scale: number
        kit: string
        marked: boolean
      }
      const people: Drawn[] = []

      /**
       * In 'sim' mode the men come straight out of the simulation -- they
       * have velocity and have been steering all along -- so none of the
       * formation-follows-the-ball arithmetic below applies to them.
       */
      if (play.current && drawAccount) {
        // the account's own twenty-two, in the account's own places
        const holder = play.current.play.holder
        for (const m of play.current.play.men) {
          const q = project(turn(mx(m.x)), my(m.y))
          people.push({
            depth: q.depth,
            x: q.x,
            y: q.y,
            scale: q.scale,
            kit: m.side === 'home' ? L.homeColor : L.awayColor,
            marked: holder !== null && m.name === holder,
          })
        }
      } else if (L.mode === 'sim' && passage.current) {
        const s = passage.current.sim
        s.men.forEach((m, i) => {
          const q = project(turn(m.x), m.y)
          people.push({
            depth: q.depth,
            x: q.x,
            y: q.y,
            scale: q.scale,
            kit: m.side === 'home' ? L.homeColor : L.awayColor,
            marked: s.ball.owner === i,
          })
        })
      }

      for (const side of (play.current && drawAccount) || (L.mode === 'sim' && passage.current)
        ? []
        : (['home', 'away'] as const)) {
        const isHome = side === 'home'
        const want = targetsAt(traits[side], ball, held, isHome, L.mode === 'highlight' ? 2.6 : 1.45)
        if (at[side].length !== want.length) {
          at[side] = want.map((w) => ({ ...w }))
          continue
        }
        follow(at[side], want, traits[side], dt)

        // whoever the moment belongs to, for the ring
        let onBall = -1
        if (!held && L.prev?.team === side) {
          let best = Infinity
          at[side].forEach((p, i) => {
            const d = (p.x - ball.x) ** 2 + (p.y - ball.y) ** 2
            if (d < best) {
              best = d
              onBall = i
            }
          })
        }

        for (let i = 0; i < at[side].length; i++) {
          const q = project(turn(at[side][i].x), at[side][i].y)
          people.push({
            depth: q.depth,
            x: q.x,
            y: q.y,
            scale: q.scale,
            kit: isHome ? L.homeColor : L.awayColor,
            marked: i === onBall && ball.holding,
          })
        }
      }

      /**
       * The ball leaves the ground for a shot. Its height is a simple arch
       * over the travel, which is the one liberty taken with the facts -- and
       * a shot that never rises reads as a pass.
       */
      let height = 0
      if (!held && L.next && SHOTS.includes(L.next.type) && L.nextAt > L.prevAt) {
        const t = clampN((Date.now() + L.offset - L.prevAt) / (L.nextAt - L.prevAt), 0, 1)
        height = Math.sin(Math.PI * clampN((t - 0.45) / 0.55, 0, 1)) * 26
      }
      const bq = project(turn(ball.x), ball.y)

      /**
       * Remember where the ball has been, but only while it is moving: a
       * tail behind a stationary ball is a smudge, and the point of it is to
       * show a pass travelling.
       */
      {
        const t = trail.current
        const last = t[t.length - 1]
        const moved = last ? Math.hypot(bq.x - last.x, bq.y - last.y) : 99
        if (moved > 2.5) t.push({ x: bq.x, y: lift(bq, height + 3) })
        else if (moved < 0.6 && t.length) t.shift()
        while (t.length > 9) t.shift()
      }

      // everything drawn far to near, so the near side stands in front
      people.sort((a, b) => a.depth - b.depth)
      let ballDrawn = false
      const drawBall = () => {
        /**
         * Drawn larger than life, and so it should be. At its honest size
         * against these players the ball came out four pixels across and you
         * could not find it on the pitch, which is the one thing a football
         * picture may never do.
         */
        const r = 7 * bq.scale
        const by = lift(bq, height + 3)

        /**
         * A TAIL BEHIND A MOVING BALL (chat 43, Ola: "I need to be able to
         * identify the ball at all times").
         *
         * A white dot among twenty-two coloured ones is hard to pick out and
         * impossible to follow when it is travelling. The tail only appears
         * while it is actually moving, so a pass reads as a pass and a ball
         * at somebody's feet stays quiet. It is also the clearest signal of
         * who just played it and where it is going.
         */
        const tail = trail.current
        for (let i = 0; i < tail.length - 1; i++) {
          const a = tail[i]
          const fade = (i / tail.length) * 0.5
          if (fade < 0.04) continue
          ctx.fillStyle = `rgba(255,255,255,${fade.toFixed(3)})`
          ctx.beginPath()
          ctx.arc(a.x, a.y, r * (0.3 + 0.5 * (i / tail.length)), 0, Math.PI * 2)
          ctx.fill()
        }

        // the shadow stays on the grass, which is what gives it height
        ctx.fillStyle = 'rgba(0,0,0,0.35)'
        ctx.beginPath()
        ctx.ellipse(bq.x, bq.y, r * 0.8, r * 0.36, 0, 0, Math.PI * 2)
        ctx.fill()

        // a dark halo so it never disappears against a white line or a kit
        ctx.fillStyle = 'rgba(11,23,18,0.5)'
        ctx.beginPath()
        ctx.arc(bq.x, by, r * 1.5, 0, Math.PI * 2)
        ctx.fill()

        const paint = ballColour(L.homeColor, L.awayColor)
        ctx.fillStyle = paint.fill
        ctx.strokeStyle = '#0B1712'
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.arc(bq.x, by, r, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
        // a couple of panels, so it reads as a ball and not a bead
        ctx.fillStyle = paint.panel
        ctx.beginPath()
        ctx.arc(bq.x - r * 0.3, by - r * 0.25, r * 0.28, 0, Math.PI * 2)
        ctx.fill()
        ctx.beginPath()
        ctx.arc(bq.x + r * 0.42, by + r * 0.3, r * 0.2, 0, Math.PI * 2)
        ctx.fill()
      }

      for (const p of people) {
        if (!ballDrawn && p.depth > bq.depth) {
          drawBall()
          ballDrawn = true
        }
        /**
         * A dot, sized by how near the camera it is (chat 43, Ola: "just put
         * the dots on the 3D pitch, those your characters are funny"). The
         * little men are gone; the view they stood in is the part that was
         * worth keeping.
         *
         * It still sits on a shadow. That is not decoration -- on a sloped
         * view a flat circle floats, and the shadow is what pins it to the
         * grass at the right depth.
         */
        const rr = 9.5 * p.scale
        ctx.fillStyle = 'rgba(0,0,0,0.3)'
        ctx.beginPath()
        ctx.ellipse(p.x, p.y + rr * 0.42, rr * 0.95, rr * 0.4, 0, 0, Math.PI * 2)
        ctx.fill()

        if (p.marked) {
          ctx.strokeStyle = 'rgba(255,255,255,0.9)'
          ctx.lineWidth = 2.2
          ctx.beginPath()
          ctx.arc(p.x, p.y, rr + 5, 0, Math.PI * 2)
          ctx.stroke()
        }

        ctx.fillStyle = p.kit
        ctx.strokeStyle = '#0B1712'
        ctx.lineWidth = 2.2
        ctx.beginPath()
        ctx.arc(p.x, p.y, rr, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }
      if (!ballDrawn) drawBall()

      /**
       * ---- what is happening, beside the ball -------------------------
       *
       * THE LABEL BELONGS TO THE ACTION, NOT TO THE LAST EVENT (chat 44).
       *
       * It used to read L.prev -- the event BEFORE the one being played --
       * and showed it for as long as `ball.holding` was true, which is most
       * of the following passage. So a GOAL label rode along into midfield
       * behind the restart, and a CORNER label followed a player around
       * afterwards. Ola caught both in the recording, at 2:56 and 7:45.
       * It had no lifetime at all.
       *
       * Now it comes from the action actually on screen and ends when that
       * action does, with a short tail so it can be read.
       */
      const TAG: Record<string, string> = {
        goal: 'GOAL', save: 'SAVE', block: 'BLOCKED', offside: 'OFFSIDE',
        foul: 'FOUL', wide: 'WIDE', shot: 'SHOT', header: 'HEADER',
        recover: 'WON IT', clear: 'CLEARED',
      }
      let accountTag: { text: string; fade: number } | null = null
      if (play.current && hasAccount && !L.ended && !play.current.quiet) {
        const p = play.current.play
        const a = p.actions[Math.min(p.at, p.actions.length - 1)]
        // a corner is a restart that ends on the flag
        const kind =
          a && a.kind === 'restart' &&
          (a.to.x < 2 || a.to.x > PITCH_X - 2) &&
          (a.to.y < 2 || a.to.y > PITCH_Y - 2)
            ? 'corner'
            : a?.kind
        /**
         * A KEEPER WHO IS BEATEN HAS NOT MADE A SAVE (chat 45).
         *
         * narrative.ts gives every goal a keeper action of kind 'save'
         * -- he dives to within four metres of where the ball crossed
         * the line, which is right, that is a beaten keeper. But the
         * kind is the same one a real stop uses, so the caption read
         * "V. Mensah · SAVE" a beat before "Y. Chukwu · GOAL", on all
         * four goals of seed 7 and on every goal of every match.
         *
         * describe.ts never had this problem because it switches on the
         * EVENT, and the event is a goal. So: if this passage still has
         * a goal to come, the dive is not captioned. He moves exactly as
         * before. A save that stays a save keeps its word, and asking
         * "is there a goal later in this sequence" rather than "is this
         * a goal event" keeps that true if a rebound is ever added.
         */
        const beaten =
          a?.kind === 'save' &&
          p.actions.slice(p.at + 1).some((x) => x.kind === 'goal')

        /**
         * AND "CLEARED" IS NOT A CLEARANCE EITHER (chat 45).
         *
         * `clear` is the narrative's word for getting the ball to wherever
         * the next restart is, and it is three different things: after a
         * goal the keeper takes it back to the centre spot (3.75 s), after
         * a shot off target he fetches it for the goal kick (0.5 s), and
         * on a corner the defending side puts it behind (1.6 s). Across
         * twenty-five matches that is every single `clear` there is --
         * 320, 290 and 62 of them -- and the pitch called all three
         * CLEARED.
         *
         * So the word comes from the event now. The walk back to the
         * centre needs no caption at all: the celebration is up, and
         * everyone can see what happened. CLEARED stays as the default,
         * for a genuine defensive clearance whenever one is written.
         */
        const RESTART: Record<string, string> = {
          goal: '', penalty_goal: '', own_goal: '',
          shot_missed: 'GOAL KICK', penalty_missed: 'GOAL KICK',
          corner: 'OUT FOR A CORNER',
        }
        const restart =
          a?.kind === 'clear' && L.next
            ? RESTART[L.next.type as keyof typeof RESTART]
            : undefined

        const word = beaten
          ? ''
          : restart !== undefined
            ? restart
            : kind === 'corner'
              ? 'CORNER'
              : TAG[kind ?? '']
        if (a && word) {
          /**
           * A LABEL IS A CAPTION, NOT A STATE (chat 44).
           *
           * It used to stay at full strength for the WHOLE action, and a
           * recovery run lasts up to three seconds -- so WON IT sat over
           * S. Okafor for four seconds while play moved on, which Ola
           * caught in the opening passage. Tying it to the action was
           * right; giving it the action-s length was not. A second and a
           * bit from the moment it happens, and gone.
           */
          const SHOWN = 1.2
          /**
           * FROM THE MOMENT IT HAPPENS, for 1.2 seconds, and gone.
           *
           * The previous attempt computed the fade from (action length -
           * 1.2), which delays when the fade STARTS rather than limiting
           * how long the caption shows: for a three second recovery the
           * label sat at full strength for the whole three seconds and
           * then faded. Measured over a match it averaged 2.0 s and the
           * worst was 5.5 s, and two recoveries in a row at 20 minutes
           * put WON IT on screen for six seconds together. It capped
           * nothing. This counts from p.t itself.
           */
          const fade = p.t < SHOWN ? 1 : Math.max(0, 1 - (p.t - SHOWN) * 3)
          if (fade > 0) accountTag = { text: `${a.actor} · ${word}`, fade }
        }
      }

      if (accountTag) {
        const text = accountTag.text
        ctx.globalAlpha = accountTag.fade
        ctx.font = "600 13px 'Barlow Semi Condensed', system-ui, sans-serif"
        const wide = ctx.measureText(text).width + 20
        const lx = clampN(bq.x, wide / 2 + 4, STAGE_W - wide / 2 - 4)
        // above the ball, clear of the ground it is travelling over
        const ly = clampN(lift(bq, height) - 52, 16, STAGE_H - 20)
        ctx.fillStyle = 'rgba(11,23,18,0.86)'
        ctx.beginPath()
        ctx.roundRect(lx - wide / 2, ly - 13, wide, 24, 12)
        ctx.fill()
        ctx.fillStyle = '#EDE7D9'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(text, lx, ly)
        ctx.globalAlpha = 1
      } else if (!hasAccount && ball.holding && !held && L.prev?.player && SAYS[L.prev.type]) {
        const text = `${L.prev.player} · ${SAYS[L.prev.type]}`
        ctx.font = "600 13px 'Barlow Semi Condensed', system-ui, sans-serif"
        const wide = ctx.measureText(text).width + 20
        const lx = clampN(bq.x, wide / 2 + 4, STAGE_W - wide / 2 - 4)
        const ly = clampN(lift(bq, height) - 44, 16, STAGE_H - 20)
        ctx.fillStyle = 'rgba(11,23,18,0.86)'
        ctx.beginPath()
        ctx.roundRect(lx - wide / 2, ly - 13, wide, 24, 12)
        ctx.fill()
        ctx.fillStyle = '#EDE7D9'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(text, lx, ly)
      }

      /**
       * CHANGES SLIDE IN on the side of the club making them. The flat pitch
       * did this with a CSS class; here the slide is worked out from how long
       * the card has been up, which is the same arithmetic the rest of this
       * loop already does.
       */
      L.ticker.forEach((item, i) => {
        const k = clampN((nowMs - item.at) / 350, 0, 1)
        const eased = 1 - (1 - k) ** 3
        const home = item.ev.team === 'home'
        const cardW = STAGE_W / 2 - 16
        const cardY = STAGE_H - 44 - i * 40
        const x = lerp(home ? -cardW : STAGE_W, home ? 10 : STAGE_W / 2 + 6, eased)

        ctx.fillStyle = 'rgba(11,23,18,0.88)'
        ctx.beginPath()
        ctx.roundRect(x, cardY, cardW, 32, 3)
        ctx.fill()
        ctx.fillStyle = home ? L.homeColor : L.awayColor
        ctx.fillRect(x, cardY, 5, 32)
        ctx.fillStyle = '#EDE7D9'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.font = "700 16px 'Barlow Semi Condensed', system-ui, sans-serif"
        const mark = item.ev.type === 'substitution' ? '⇅ ' : '⚙ '
        let label = mark + item.ev.commentary
        while (ctx.measureText(label).width > cardW - 26 && label.length > 4) {
          label = label.slice(0, -2) + '…'
        }
        ctx.fillText(label, x + 16, cardY + 17)
      })

      /**
       * THE CELEBRATION, OVER THE MIDDLE OF THE PITCH (chat 45).
       *
       * It used to be a fixed DOM banner pinned to the middle of the
       * VIEWPORT, which is where the pitch is -- so the ball crossing
       * the line was hidden behind the word GOAL, and in chat 44 Ola
       * asked for the goal to be seen first. It went to the bottom of
       * the screen, which on a phone is where the commentary lives, and
       * that is where he found it.
       *
       * Both things are wanted, so it waits instead of moving: the net
       * flashes and the ball is in it from the moment the score
       * changes, and the celebration lands 700 ms later and is gone
       * before play restarts. Drawn here rather than in the page so it
       * is centred on the PITCH whatever the layout around it, and so
       * the live match and the replay get the same one. The clock is
       * `nowMs`, which this component re-bases to whatever clock its
       * caller runs on -- wall time for a live match, playback time for
       * the replay, so it keeps pace at 1x and at 4x alike.
       */
      const GOAL_IN = 700
      const GOAL_OUT = 3000
      if (L.scored) {
        const age = nowMs - L.scored.at
        if (age >= GOAL_IN && age < GOAL_OUT) {
          const fade = clampN((GOAL_OUT - age) / 400, 0, 1)
          const pop = clampN((age - GOAL_IN) / 180, 0, 1)
          const detail = [L.scored.who, L.scored.club].filter(Boolean).join(' · ')
          const w = 300
          const h = detail ? 84 : 62
          ctx.save()
          ctx.globalAlpha = fade
          ctx.translate(STAGE_W / 2, STAGE_H / 2)
          ctx.scale(0.86 + pop * 0.14, 0.86 + pop * 0.14)
          ctx.fillStyle = 'rgba(11,23,18,0.92)'
          ctx.strokeStyle = '#2DBE6C'
          ctx.lineWidth = 2
          ctx.beginPath()
          ctx.roundRect(-w / 2, -h / 2, w, h, 4)
          ctx.fill()
          ctx.stroke()
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillStyle = '#7CF2A8'
          ctx.font = "700 40px 'Barlow Semi Condensed', system-ui, sans-serif"
          ctx.fillText('GOAL!', 0, detail ? -h / 2 + 30 : 2)
          if (detail) {
            ctx.fillStyle = '#EDE7D9'
            ctx.font = "500 16px 'Barlow Semi Condensed', system-ui, sans-serif"
            let line = detail
            while (ctx.measureText(line).width > w - 28 && line.length > 4) {
              line = line.slice(0, -2) + '…'
            }
            ctx.fillText(line, 0, h / 2 - 22)
          }
          ctx.restore()
          ctx.globalAlpha = 1
        }
      }

      // ---- the stoppage ------------------------------------------------
      if (L.pausedFor !== null) {
        ctx.fillStyle = 'rgba(13,11,30,0.55)'
        ctx.fillRect(0, 0, STAGE_W, STAGE_H)
        ctx.fillStyle = 'rgba(13,11,30,0.95)'
        ctx.strokeStyle = '#A78BFA'
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.roundRect(STAGE_W / 2 - 165, STAGE_H / 2 - 34, 330, 68, 4)
        ctx.fill()
        ctx.stroke()
        ctx.fillStyle = '#A78BFA'
        ctx.textAlign = 'center'
        ctx.font = "700 26px 'Barlow Semi Condensed', system-ui, sans-serif"
        ctx.fillText('STOPPAGE', STAGE_W / 2, STAGE_H / 2 - 4)
        ctx.fillStyle = '#F1F0F7'
        ctx.font = "500 18px 'Barlow Semi Condensed', system-ui, sans-serif"
        ctx.fillText(`Play resumes in ${L.pausedFor}s`, STAGE_W / 2, STAGE_H / 2 + 22)
      }

      /**
       * THE RAIN GOES LAST, in front of everything, because that is where
       * rain is. It is kept thin and sparse on purpose: it has to read as
       * weather at a glance on a phone and still leave the ball and the
       * twenty-two perfectly legible. Asked for reduced motion, the streaks
       * are not drawn at all and the overcast wash carries the condition on
       * its own.
       */
      drawRain(ctx, L.weather, STAGE_W, STAGE_H, Date.now() + L.offset, reduced.current)

      /*
       * AND THE AIR, for the two conditions made of it rather than of water:
       * the flat wash of an overcast day, and the harmattan's dust, which is
       * thickest over the far end and gone by the near touchline. Neither
       * moves, so neither has anything to suppress when reduced motion is
       * asked for.
       */
      drawAir(ctx, L.weather, STAGE_W, STAGE_H)

      raf = requestAnimationFrame(step)
    }

    raf = requestAnimationFrame(step)
    /**
     * A backgrounded tab stops getting frames, so the one that arrives
     * when the manager comes back would otherwise be asked for every
     * second he was away. Noticing it here is more reliable than
     * guessing from the delta alone, because a slow phone can produce a
     * long frame without ever having been hidden.
     */
    const sawHide = () => { if (document.hidden) wasHidden.current = true }
    document.addEventListener('visibilitychange', sawHide)
    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('visibilitychange', sawHide)
    }
  }, [])

  return (
    <canvas
      ref={canvas}
      className="ce-pitch"
      /**
       * object-fit matters here. The match page caps the pitch at 40vh so the
       * action and the controls fit one screen, and an SVG letterboxed itself
       * under that cap. A canvas is a bitmap and would have stretched instead,
       * so the whole picture came out squashed on a short screen.
       */
      style={{
        width: '100%', height: 'auto', display: 'block',
        borderRadius: 6, objectFit: 'contain',
      }}
      aria-label="The match, drawn from the live commentary"
    />
  )
}
