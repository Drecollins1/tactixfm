/**
 * Tactix FM — the weather over the pitch
 *
 * PRESENTATION ONLY. Nothing in this file is read by the match engine, by
 * `apply_rollover`, by the statistics or by anything that decides a result.
 * It changes how a match LOOKS and nothing else: no player is quicker in the
 * sun, no ball is heavier in the rain, and the score is whatever the engine
 * already decided.
 *
 * WHY IT IS DERIVED AND NOT STORED
 *
 * The weather has to be the same every time a fixture is opened -- a refresh
 * mid-match, a replay a week later, two managers watching the same game from
 * different phones. A stored column would do that and would also need a
 * migration, a backfill for every fixture that already exists, and a write on
 * the kickoff path. A pure function of the fixture's own id gives the same
 * guarantee for nothing: the same fixture always hashes to the same number,
 * so it always gets the same sky.
 */

export type Weather = 'sunny' | 'cloudy' | 'rain' | 'harmattan'

/** In the order a person would list them, for pickers and for checks. */
export const WEATHERS: readonly Weather[] = ['sunny', 'cloudy', 'rain', 'harmattan']

/**
 * WHAT EACH CONDITION IS CALLED, in one place, so the dashboard label and
 * anything else that names the weather cannot drift apart from each other or
 * from the sky being drawn.
 *
 * These are conditions invented for a picture. They are NOT a forecast and
 * must never be worded as one: nothing here looks at a real sky over a real
 * city, and the wording on screen says "Weather", not "Forecast".
 */
export const WEATHER_LABEL: Record<Weather, string> = {
  sunny: 'Sunny',
  cloudy: 'Cloudy',
  rain: 'Rainy',
  harmattan: 'Harmattan',
}

export const WEATHER_ICON: Record<Weather, string> = {
  sunny: '☀️',
  cloudy: '☁️',
  rain: '🌧️',
  harmattan: '🌫️',
}

/**
 * FNV-1a over the fixture id. Small, stable, and the same in every browser --
 * which matters, because two people watching the same match must see the same
 * weather and there is no server telling them what it is.
 */
function hash(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0) / 4294967296
}

/**
 * HOW OFTEN IT RAINS, ACROSS A SEASON.
 *
 * A season is 38 rounds, and it should not be sunny from August to May any
 * more than it should rain for all of them. This walks a gentle arc through
 * the season -- drier at the two ends, wetter through the middle -- between
 * about one match in six and one in two.
 *
 * The arc is what makes a SEASON feel like it has weather in it. The hash is
 * what makes each FIXTURE differ from its neighbours. Neither alone would do:
 * the arc on its own would put identical weather on every match in a round,
 * and the hash on its own would scatter rain evenly through a whole year.
 */
export function rainChance(round: number | null | undefined): number {
  const r = typeof round === 'number' && round > 0 ? Math.min(38, round) : 19
  // 0 at the start of the season, 1 at the end
  const through = (r - 1) / 37
  // one smooth hump, highest in midwinter
  const hump = Math.sin(through * Math.PI)
  return 0.16 + 0.34 * hump
}

/**
 * HOW OFTEN THE HARMATTAN HAZE COMES, across a season.
 *
 * The dusty haze belongs to the DRY part of the year, which in this model is
 * exactly where the rain hump is lowest -- so it is the rain arc turned
 * upside down. At the two ends of a season it is at its most likely, about
 * one match in five; through the middle, where the rain peaks, it does not
 * come at all.
 *
 * That is the whole of the seasonal weighting, and it is deliberately this
 * blunt: two arcs that are each other's opposite, plus a flat share of cloud.
 * It gives a season a shape without pretending to model a climate.
 */
export function harmattanChance(round: number | null | undefined): number {
  const r = typeof round === 'number' && round > 0 ? Math.min(38, round) : 19
  const through = (r - 1) / 37
  const hump = Math.sin(through * Math.PI)
  return 0.22 * (1 - hump)
}

/** Cloud takes a flat share wherever it falls: overcast is not seasonal here. */
export const CLOUD_CHANCE = 0.20

/**
 * WHEN THE FOUR CONDITIONS BEGIN.
 *
 * ------------------------------------------------------------------------
 * THE COMPATIBILITY PROBLEM, AND WHY THIS CONSTANT EXISTS
 *
 * The weather was never stored (see the note at the top of this file): it is
 * recomputed from the fixture's id every time anyone opens it. That is what
 * makes a replay show the same sky as the live match did -- and it is also
 * what makes adding conditions dangerous. Re-partitioning the hash four ways
 * would silently repaint matches that have ALREADY been played: a game a
 * manager watched in the sun would come back cloudy on replay, with nothing
 * in the database to appeal to, because the old answer was never written
 * down anywhere.
 *
 * So the expanded set is switched on BY KICKOFF TIME, not by deploy time. A
 * fixture that kicked off before this instant is answered by exactly the old
 * two-condition rule, for ever; one that kicks off after it gets all four.
 * History is reproducible because the question asked of an old fixture is
 * unchanged, not because an answer was saved.
 *
 * WHEN THE FOUR CONDITIONS BEGIN:
 *
 *     Sunday 6 December 2026, 21:00 London time
 *       = 21:00 UTC   (London is on GMT in December, so the two coincide)
 *       = 22:00 WAT   (the season rollover, as the game's own clock states it)
 *
 * THEY DO NOT BEGIN WHEN THIS IS DEPLOYED. The instant above is the only
 * thing that switches them on, and it is set to the season rollover rather
 * than to a deploy date for two reasons:
 *
 *   1. No fixture in the season now being played changes appearance midway
 *      through it. A season is visually consistent end to end.
 *   2. It does not race the deploy. A cutoff an hour after shipping means any
 *      delay silently rewrites the matches played in the gap; a cutoff at the
 *      next rollover is correct for any deploy before it.
 *
 * COMPATIBILITY REQUIREMENT: ship before Sun 6 Dec 2026, 21:00 London time.
 * If the release slips past that instant, move this constant to the FOLLOWING
 * rollover and re-run the preservation checks (scripts/weather-four-check)
 * BEFORE releasing -- do not ship it late and leave the date where it is.
 *
 * A fixture whose kickoff is unknown is treated as old. That is the safe
 * direction: the worst it can do is show two conditions where four were
 * available, which is a smaller fault than repainting somebody's history.
 * ------------------------------------------------------------------------
 */
export const EXPANDED_FROM = Date.UTC(2026, 11, 6, 21, 0, 0)

function expanded(kickoff: string | number | Date | null | undefined): boolean {
  if (kickoff === null || kickoff === undefined) return false
  const t = kickoff instanceof Date ? kickoff.getTime() : new Date(kickoff).getTime()
  return Number.isFinite(t) && t >= EXPANDED_FROM
}

/**
 * The weather for one fixture. Deterministic: the same id, round and kickoff
 * always give the same answer, so a refresh or a replay shows the same sky.
 *
 * THE BANDS ARE CUMULATIVE OVER THE SAME HASH, and the order matters. Rain is
 * taken off the front exactly where it was taken before, so EVERY fixture
 * that rained under the two-condition rule still rains under the four -- the
 * expansion only ever subdivides what used to be lumped together as "sunny".
 * That is why this is a smaller change than it looks, and it is worth not
 * breaking: it means the cutoff above is protecting the cloud and haze split
 * alone, not the rain.
 */
export function weatherFor(
  matchId: string | null | undefined,
  round?: number | null,
  kickoff?: string | number | Date | null,
): Weather {
  if (!matchId) return 'sunny'
  const h = hash(matchId)
  const rain = rainChance(round)

  // the old rule, unchanged, for anything that kicked off before the switch
  if (!expanded(kickoff)) return h < rain ? 'rain' : 'sunny'

  if (h < rain) return 'rain'
  const haze = rain + harmattanChance(round)
  if (h < haze) return 'harmattan'
  if (h < haze + CLOUD_CHANCE) return 'cloudy'
  return 'sunny'
}

/* ------------------------------------------------------------------ palette */

/**
 * What each condition does to the picture. The turf and the sky shift; the
 * players, the ball and the markings do not, because those are what a manager
 * is trying to read and weather must never make them harder to see.
 */
export const LOOK: Record<Weather, {
  skyTop: string
  skyLow: string
  turf: string
  turfStripe: string
  /** a wash laid over the whole scene, kept very light */
  cast: string
  /** how hard the sun is: 0 in the rain, 1 at noon */
  sun: number
  city: { near: string; mid: string; far: string }
}> = {
  sunny: {
    skyTop: '#2F6FA8',
    skyLow: '#9FC6DE',
    turf: '#31873E',
    turfStripe: '#2C7B37',
    cast: 'rgba(255,214,140,0.09)',
    sun: 1,
    city: { near: '#2A2721', mid: '#3A3730', far: '#4C4A42' },
  },
  cloudy: {
    /*
      Overcast: the blue is drained out of the sky rather than darkened into
      night, AND the light drops. The first draft only drained it, and measured
      against sunny on the real component the sky came out 5% darker with the
      turf identical -- which read as a hue change, not as cloud. These values
      sit deliberately between sunny and rain on brightness so the four are
      four, while staying well clear of the rain's darker, bluer grass.
    */
    skyTop: '#43525D',
    skyLow: '#909DA6',
    // grass under cloud is duller and a shade darker, nothing like as dark as
    // wet grass -- the stripes a manager reads position from must survive
    turf: '#2F7F3B',
    turfStripe: '#2B7535',
    // a grey veil that flattens the scene. It must not be a PALE wash: a pale
    // one lifts the whole picture and undoes the cloud it is meant to be
    cast: 'rgba(168,181,190,0.09)',
    sun: 0.29,
    city: { near: '#262A2B', mid: '#333839', far: '#454C50' },
  },
  rain: {
    skyTop: '#2B3137',
    skyLow: '#59636B',
    // a wet pitch is darker and a little bluer, not a different colour
    turf: '#226030',
    turfStripe: '#1F562A',
    cast: 'rgba(146,174,198,0.13)',
    sun: 0,
    city: { near: '#23262A', mid: '#31363B', far: '#434A50' },
  },
  harmattan: {
    // dust in the air: a pale ochre sky with no blue left in it at all
    skyTop: '#8A7E63',
    skyLow: '#CDB890',
    // the grass keeps its colour -- it is the AIR that is dusty, and dulling
    // the turf as well would cost the stripes a manager reads position from
    turf: '#357D3E',
    turfStripe: '#307338',
    cast: 'rgba(214,176,112,0.12)',
    // a sun that is up there somewhere behind the dust
    sun: 0.5,
    // THE GIVEAWAY OF HARMATTAN IS DISTANCE, not colour: things far away go
    // pale and lose their edges. The city is lifted towards the sky's own
    // value so it recedes into the haze instead of standing against it.
    city: { near: '#3A352B', mid: '#4E4738', far: '#675E49' },
  },
}

/* -------------------------------------------------------------- the drawing */

/** Does this viewer want motion kept to a minimum? */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

/**
 * Rain, drawn over everything at the end of the frame.
 *
 * Deliberately thin and sparse. It has to read as rain at a glance on a phone
 * and still leave the ball, the players and the markings perfectly legible --
 * a curtain of white lines would look like weather and ruin the match. With
 * reduced motion asked for, the streaks are not drawn at all and the overcast
 * wash alone carries the condition.
 */
export function drawRain(
  ctx: CanvasRenderingContext2D,
  weather: Weather,
  stageW: number,
  stageH: number,
  now: number,
  reduced: boolean,
) {
  if (weather !== 'rain') return

  // the overcast wash, which is the part that always shows
  ctx.fillStyle = 'rgba(122,148,170,0.16)'
  ctx.fillRect(0, 0, stageW, stageH)

  if (reduced) return

  ctx.save()
  ctx.strokeStyle = 'rgba(218,234,244,0.42)'
  ctx.lineWidth = 1
  ctx.beginPath()
  const DROPS = 150
  const FALL = 1500          // ms for a drop to cross the screen
  const SLANT = 0.22
  for (let i = 0; i < DROPS; i++) {
    // each drop keeps its own column and its own phase, so the rain does not
    // pulse: a fixed lane, a fixed offset, and the clock does the rest
    const lane = ((i * 97) % 1000) / 1000
    const phase = ((i * 311) % 1000) / 1000
    const t = ((now / FALL) + phase) % 1
    const y = -40 + t * (stageH + 80)
    const x = lane * (stageW + 160) - 80 + y * SLANT
    // nearer the camera, the streaks are longer
    const len = 9 + 11 * (y / stageH)
    ctx.moveTo(x, y)
    ctx.lineTo(x - len * SLANT, y + len)
  }
  ctx.stroke()
  ctx.restore()
}

/**
 * THE AIR, for the two conditions that are about air rather than water.
 * Drawn over everything at the end of the frame, like the rain.
 *
 * NEITHER OF THESE MOVES. Rain had to be animated to read as rain; cloud and
 * dust do not, and a drifting haze would be motion for its own sake over a
 * screen somebody is trying to read a match on. Because nothing here is
 * animated there is no reduced-motion branch to take: this is identical
 * whether or not the viewer asked for less movement, which is the strongest
 * form of respecting the setting.
 *
 * CLOUD is flat. Overcast light has no direction, so a single even wash with
 * the blue taken out of it is the honest version, and at this alpha it dulls
 * the picture without dimming anything a manager reads.
 *
 * HARMATTAN IS A GRADIENT, because dust is about DISTANCE. The veil is at its
 * thickest over the sky and the skyline, thins across the far half of the
 * pitch, and is all but gone by the near touchline -- so the far end of the
 * ground goes pale and soft while the men in the foreground stay crisp. The
 * numbers are deliberately restrained: at the far board it is 0.18, which
 * warms the hoarding without costing the lettering its contrast, and over the
 * players it never exceeds 0.1.
 */
export function drawAir(
  ctx: CanvasRenderingContext2D,
  weather: Weather,
  stageW: number,
  stageH: number,
) {
  if (weather === 'cloudy') {
    // a flat grey lid over the whole stage. Mid grey, not pale: a pale veil
    // RAISES the luminance of everything under it, which is the opposite of
    // cloud, and that is what the first version of this did
    ctx.fillStyle = 'rgba(140,154,162,0.07)'
    ctx.fillRect(0, 0, stageW, stageH)
    return
  }
  if (weather !== 'harmattan') return

  const g = ctx.createLinearGradient(0, 0, 0, stageH)
  g.addColorStop(0, 'rgba(206,178,124,0.30)')      // the sky, fully dusty
  g.addColorStop(0.11, 'rgba(206,178,124,0.18)')   // the far board and skyline
  g.addColorStop(0.40, 'rgba(208,182,132,0.09)')   // the far half of the pitch
  g.addColorStop(1, 'rgba(210,186,140,0.02)')      // the near touchline
  ctx.fillStyle = g
  ctx.fillRect(0, 0, stageW, stageH)
}

/**
 * The sheen on a wet pitch: a soft band of reflected sky down the middle of
 * the turf. Drawn under the markings, so it never softens a line a manager
 * needs to read.
 */
export function drawWet(
  ctx: CanvasRenderingContext2D,
  weather: Weather,
  corners: { farLeft: { x: number; y: number }; farRight: { x: number; y: number }
    nearRight: { x: number; y: number }; nearLeft: { x: number; y: number } },
) {
  if (weather !== 'rain') return
  const top = corners.farLeft.y
  const bottom = corners.nearLeft.y
  const g = ctx.createLinearGradient(0, top, 0, bottom)
  g.addColorStop(0, 'rgba(176,205,224,0.00)')
  g.addColorStop(0.45, 'rgba(176,205,224,0.13)')
  g.addColorStop(1, 'rgba(176,205,224,0.04)')
  ctx.save()
  ctx.beginPath()
  ctx.moveTo(corners.farLeft.x, corners.farLeft.y)
  ctx.lineTo(corners.farRight.x, corners.farRight.y)
  ctx.lineTo(corners.nearRight.x, corners.nearRight.y)
  ctx.lineTo(corners.nearLeft.x, corners.nearLeft.y)
  ctx.closePath()
  ctx.clip()
  ctx.fillStyle = g
  ctx.fillRect(0, top, 820, bottom - top)   // clipped to the pitch quad above
  ctx.restore()
}
