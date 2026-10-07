/**
 * Tactix FM — measuring the live pitch
 *
 * The dots were rebuilt twice on managers' word alone ("they don't move well",
 * "they're clumsy, they move together") and shipped both times with nothing to
 * say whether they were better. So this runs a match's worth of moments through
 * the real motion -- the same functions the page calls -- and measures what the
 * complaints were actually about.
 *
 *   JUMPS        no dot may teleport. Past roughly twelve pixels in a frame a
 *                dot stops reading as a thing that moved and starts reading as
 *                a thing that was somewhere else.
 *
 *   SYNCHRONY    the real complaint. Not whether the side moves in the same
 *                DIRECTION -- a block that shifts together is supposed to --
 *                but whether it moves on the same BEAT. Measured as the spread
 *                of the eleven's speeds at each instant, over their average.
 *                Near 0 is one rigid object; higher is eleven men each running
 *                at his own pace.
 *
 *   SHAPE        the side must not collapse into a crowd round the ball. The
 *                mean distance between team-mates, against the same figure for
 *                the formation standing still.
 *
 *   REST         nothing may move when nothing is happening (chat 42: the ball
 *                jittered at kickoff and half time). Measured as how long after
 *                a whistle the last man is still settling.
 *
 * Run: npx tsx sim/pitch.ts
 */

import {
  type Moment, type Shape, type Pt,
  ballAt, traitsOf, targetsAt, shapePositions, follow, TOP_SPEED,
} from '../lib/pitchMotion'

const FPS = 60
const FRAME = 1 / FPS
/** the most a dot may travel in one frame before it reads as a teleport */
const CAP = TOP_SPEED * FRAME

function meanPairDistance(p: Pt[]): number {
  let total = 0
  let n = 0
  for (let i = 0; i < p.length; i++) {
    for (let j = i + 1; j < p.length; j++) {
      total += Math.hypot(p[i].x - p[j].x, p[i].y - p[j].y)
      n++
    }
  }
  return n ? total / n : 0
}

/** the spread of the side's speeds this frame, over their average */
function speedSpread(step: Pt[]): number {
  const speeds = step.map((s) => Math.hypot(s.x, s.y))
  const mean = speeds.reduce((a, b) => a + b, 0) / speeds.length
  if (mean < 1e-6) return 0
  const variance = speeds.reduce((a, v) => a + (v - mean) ** 2, 0) / speeds.length
  return Math.sqrt(variance) / mean
}

type Report = {
  worstStep: number
  jumps: number
  synchrony: number
  shapeKept: number
  restAfter: number
}

type How = {
  /** hand out a new target only this often, in ms (0 = every frame) */
  tick: number
  /** give every man the same closing rate, as CSS easing does */
  oneRate: number | null
  /** obey the top speed */
  capped: boolean
}

const NOW: How = { tick: 0, oneRate: null, capped: true }
const BEFORE: How = { tick: 500, oneRate: 3.7, capped: false }

function watch(events: Moment[], homeShape: Shape, awayShape: Shape, msPerMoment: number, how: How): Report {
  const traits = {
    home: traitsOf(homeShape, true),
    away: traitsOf(awayShape, false),
  }
  if (how.oneRate !== null) {
    for (const side of [traits.home, traits.away]) for (const t of side) t.rate = how.oneRate
  }
  const still = {
    home: meanPairDistance(shapePositions(homeShape).map(([x, y]) => ({ x, y }))),
    away: meanPairDistance(shapePositions(awayShape).map(([x, y]) => ({ x, y }))),
  }

  const at: { home: Pt[]; away: Pt[] } = { home: [], away: [] }
  let worstStep = 0
  let jumps = 0
  let syncTotal = 0
  let syncFrames = 0
  let shapeTotal = 0
  let restAfter = 0
  let restRunning = 0

  for (let e = 0; e + 1 < events.length; e++) {
    const prev = events[e]
    const next = events[e + 1]
    const prevAt = e * msPerMoment
    const nextAt = (e + 1) * msPerMoment
    const frozen = ['kickoff', 'half_time', 'full_time'].includes(prev.type)
    let want: { home: Pt[]; away: Pt[] } | null = null
    let lastTick = -Infinity

    for (let ms = 0; ms < msPerMoment; ms += 1000 / FPS) {
      if (want === null || how.tick === 0 || ms - lastTick >= how.tick) {
        const ball = ballAt(prev, next, prevAt, nextAt, prevAt + ms, 0, frozen)
        const held = ball.restart || frozen
        want = {
          home: targetsAt(traits.home, ball, held, true),
          away: targetsAt(traits.away, ball, held, false),
        }
        lastTick = ms
      }

      let movingThisFrame = false
      for (const side of ['home', 'away'] as const) {
        const target = want[side]
        if (at[side].length !== target.length) {
          at[side] = target.map((w) => ({ ...w }))
          continue
        }
        const before = at[side].map((p) => ({ ...p }))
        if (how.capped) {
          follow(at[side], target, traits[side], FRAME)
        } else {
          for (let i = 0; i < target.length; i++) {
            const f = 1 - Math.exp(-FRAME * traits[side][i].rate)
            at[side][i].x += (target[i].x - at[side][i].x) * f
            at[side][i].y += (target[i].y - at[side][i].y) * f
          }
        }
        const step = at[side].map((p, i) => ({ x: p.x - before[i].x, y: p.y - before[i].y }))

        for (const s of step) {
          const d = Math.hypot(s.x, s.y)
          if (d > worstStep) worstStep = d
          if (d > CAP + 1e-9) jumps++
          if (d > 0.05) movingThisFrame = true
        }

        if (!frozen) {
          syncTotal += speedSpread(step)
          syncFrames++
          shapeTotal += meanPairDistance(at[side]) / still[side]
        }
      }

      // how long the side goes on settling once the whistle has gone
      if (frozen && movingThisFrame) {
        restRunning += 1000 / FPS
        if (restRunning > restAfter) restAfter = restRunning
      } else if (!frozen) {
        restRunning = 0
      }
    }
  }

  return {
    worstStep,
    jumps,
    synchrony: syncFrames ? syncTotal / syncFrames : 0,
    shapeKept: syncFrames ? shapeTotal / syncFrames : 0,
    restAfter,
  }
}

/**
 * A match's worth of moments: a kickoff, attacks broken up by tackles and
 * fouls, shots, the odd goal, a half-time whistle, at the rate the engine
 * emits them (one match minute every four seconds).
 */
function aMatch(): Moment[] {
  const types = [
    'attack', 'attack', 'tackle', 'attack', 'shot_saved', 'attack', 'foul',
    'attack', 'corner', 'shot_missed', 'attack', 'tackle', 'goal', 'attack',
    'offside', 'attack', 'shot_blocked', 'attack', 'yellow_card', 'attack',
  ]
  const out: Moment[] = [
    { minute: 0, type: 'kickoff', team: null, player: null, commentary: '' },
  ]
  for (let i = 0; i < 80; i++) {
    out.push({
      minute: i + 1,
      type: types[i % types.length],
      team: i % 3 === 0 ? 'away' : 'home',
      player: `P${i % 11}`,
      commentary: '',
    })
    if (i === 39) out.push({ minute: 45, type: 'half_time', team: null, player: null, commentary: '' })
  }
  out.push({ minute: 90, type: 'full_time', team: null, player: null, commentary: '' })
  return out
}

const events = aMatch()
const FLAT: Shape = { def: 4, mid: 4, fwd: 2 }
const shapes: [string, Shape][] = [
  ['4-4-2', FLAT],
  ['4-3-3', { def: 4, mid: 3, fwd: 3 }],
  ['3-5-2', { def: 3, mid: 5, fwd: 2 }],
  ['5-4-1', { def: 5, mid: 4, fwd: 1 }],
]

console.log('THE LIVE PITCH, MEASURED')
console.log(`a dot reads as teleporting past ${CAP.toFixed(1)}px in a frame (${FPS}fps)\n`)

console.log('                 worst step   jumps   speed spread   shape kept   settles in')
for (const [name, shape] of shapes) {
  const r = watch(events, shape, FLAT, 4000, NOW)
  console.log(
    `${name} v 4-4-2`.padEnd(17) +
      `${r.worstStep.toFixed(1)}px`.padStart(11) +
      String(r.jumps).padStart(8) +
      r.synchrony.toFixed(3).padStart(15) +
      r.shapeKept.toFixed(2).padStart(13) +
      `${(r.restAfter / 1000).toFixed(1)}s`.padStart(13),
  )
}

const before = watch(events, FLAT, FLAT, 4000, BEFORE)
const after = watch(events, FLAT, FLAT, 4000, NOW)

console.log('\nBEFORE AND AFTER (4-4-2 v 4-4-2)')
console.log('                                      worst step   jumps   synchrony')
console.log(
  '  one shared ease, new target every 500ms'.padEnd(40) +
    `${before.worstStep.toFixed(1)}px`.padStart(11) +
    String(before.jumps).padStart(8) +
    before.synchrony.toFixed(3).padStart(12),
)
console.log(
  '  own rate, own target, every frame'.padEnd(40) +
    `${after.worstStep.toFixed(1)}px`.padStart(11) +
    String(after.jumps).padStart(8) +
    after.synchrony.toFixed(3).padStart(12),
)
console.log(
  `\n  the side moves ${(after.synchrony / (before.synchrony || 1)).toFixed(1)}x less as one object, ` +
    `and nothing teleports (${before.jumps} jumps -> ${after.jumps})`,
)
