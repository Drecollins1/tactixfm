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

export type Weather = 'sunny' | 'rain'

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
 * The weather for one fixture. Deterministic: the same id and round always
 * give the same answer, so a refresh or a replay shows the same sky.
 */
export function weatherFor(matchId: string | null | undefined, round?: number | null): Weather {
  if (!matchId) return 'sunny'
  return hash(matchId) < rainChance(round) ? 'rain' : 'sunny'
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
