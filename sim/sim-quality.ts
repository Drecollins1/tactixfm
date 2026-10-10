/**
 * Tactix FM — is the simulated football any GOOD?
 *
 * sim/match-sim.ts answers "does it run without breaking": nobody teleports,
 * nobody is stuck, the passage ends where the engine said. All true, and none
 * of it says the football is believable. Ola, having watched it: "do not
 * assume the implementation is good simply because the automated tests pass."
 *
 * So these are the questions a coach would ask, in numbers:
 *
 *   CHASING      how many men are inside fifteen metres of the ball. Two or
 *                three is football; eight is under-nines.
 *   OPTIONS      how many team-mates the man on the ball can actually find --
 *                in range, and not standing next to an opponent. Fewer than
 *                two and he has nobody to play with.
 *   LINE         how straight the defending back line is. Measured as the
 *                spread of their distances from their own goal: a flat four
 *                is tight, a shambles is wide.
 *   BEYOND       whether any forward gets in behind the last defender. If
 *                never, nobody is running into space.
 *   TOUCHING     the closest two men on the pitch. Footballers do not overlap.
 *   SPRINTING    the share of the time men are flat out. Everybody sprinting
 *                every second is as wrong as nobody sprinting.
 *   DWELL        how long the ball stays at one man's feet before it moves.
 *                Under half a second is pinball; over four is treacle.
 *
 * Run: npx tsx sim/sim-quality.ts
 */

import { startPassage, step, PASSAGE, type Sim, type Side } from '../lib/matchSim'
import { W, H } from '../lib/pitchMotion'

const PX = W / 105
const DT = 1 / 60

const ENDINGS = ['shot_saved', 'goal', 'corner', 'tackle', 'foul', 'attack', 'offside']

function near(sim: Sim, x: number, y: number, metres: number): number {
  return sim.men.filter((m) => Math.hypot(m.x - x, m.y - y) < metres * PX).length
}

/** team-mates in passing range who are not being marked */
function options(sim: Sim): number {
  const b = sim.ball
  if (b.owner === null) return -1
  const me = sim.men[b.owner]
  const them: Side = me.side === 'home' ? 'away' : 'home'
  return sim.men.filter((t, i) => {
    if (i === b.owner || t.side !== me.side || t.line === 0) return false
    const d = Math.hypot(t.x - me.x, t.y - me.y) / PX
    if (d < 6 || d > 35) return false
    const marker = Math.min(
      ...sim.men.filter((o) => o.side === them).map((o) => Math.hypot(o.x - t.x, o.y - t.y) / PX),
    )
    return marker > 4
  }).length
}

/** how ragged the defending back line is, in metres */
function lineSpread(sim: Sim): number {
  const def: Side = sim.holding === 'home' ? 'away' : 'home'
  const backs = sim.men.filter((m) => m.side === def && m.line === 1)
  if (backs.length < 2) return 0
  const own = def === 'home' ? 0 : W
  const depths = backs.map((m) => Math.abs(m.x - own) / PX)
  return Math.max(...depths) - Math.min(...depths)
}

/** is anybody in behind the last defender? */
function inBehind(sim: Sim): boolean {
  const att = sim.holding
  const def: Side = att === 'home' ? 'away' : 'home'
  const dir = att === 'home' ? 1 : -1
  const backs = sim.men.filter((m) => m.side === def && m.line > 0)
  if (!backs.length) return false
  const last = dir > 0 ? Math.max(...backs.map((m) => m.x)) : Math.min(...backs.map((m) => m.x))
  return sim.men.some((m) => m.side === att && m.line === 3 && (m.x - last) * dir > 2 * PX)
}

/**
 * The closest two men got, and whether any pair is close enough that their
 * dots overlap on screen. A dot is about 1.5 m across at this scale, so under
 * two metres is two circles touching. The WORST case over millions of pairs
 * says little; how often it happens says everything.
 */
function closest(sim: Sim): { min: number; touching: boolean } {
  let min = Infinity
  for (let i = 0; i < sim.men.length; i++) {
    for (let j = i + 1; j < sim.men.length; j++) {
      const d = Math.hypot(sim.men[i].x - sim.men[j].x, sim.men[i].y - sim.men[j].y) / PX
      if (d < min) min = d
    }
  }
  return { min, touching: min < 2 }
}

type Q = {
  chasing: number
  options: number
  line: number
  beyond: number
  closest: number
  touching: number
  sprinting: number
  dwell: number[]
}

function one(seed: number): Q {
  const endType = ENDINGS[seed % ENDINGS.length]
  const attacking: Side = seed % 2 === 0 ? 'home' : 'away'
  const sim = startPassage({
    homeShape: { def: 4, mid: 4, fwd: 2 },
    awayShape: { def: 4, mid: 3, fwd: 3 },
    attacking,
    endX: attacking === 'home' ? W - 70 : 70,
    endY: 80 + ((seed * 53) % (H - 160)),
    endType,
    seed,
  })

  let chase = 0
  let opt = 0
  let optN = 0
  let line = 0
  let beyond = 0
  let sprint = 0
  let frames = 0
  let tightest = Infinity
  let touching = 0
  const dwell: number[] = []
  let heldBy = sim.ball.owner
  let heldFor = 0

  const steps = (PASSAGE / DT) | 0
  for (let k = 0; k < steps; k++) {
    step(sim, DT)
    frames++
    chase += near(sim, sim.ball.x, sim.ball.y, 15)
    const o = options(sim)
    if (o >= 0) {
      opt += o
      optN++
    }
    line += lineSpread(sim)
    if (inBehind(sim)) beyond++
    const c = closest(sim)
    if (c.min < tightest) tightest = c.min
    if (c.touching) touching++
    for (const m of sim.men) {
      if (Math.hypot(m.vx, m.vy) / PX > 7) sprint++
    }
    if (sim.ball.owner !== heldBy) {
      if (heldBy !== null && heldFor > 0) dwell.push(heldFor)
      heldBy = sim.ball.owner
      heldFor = 0
    } else if (heldBy !== null) {
      heldFor += DT
    }
  }

  return {
    chasing: chase / frames,
    options: optN ? opt / optN : 0,
    line: line / frames,
    beyond: beyond / frames,
    closest: tightest,
    touching: touching / frames,
    sprinting: sprint / (frames * 22),
    dwell,
  }
}

const runs: Q[] = []
for (let s = 1; s <= 150; s++) runs.push(one(s))
const avg = (f: (q: Q) => number) => runs.reduce((a, q) => a + f(q), 0) / runs.length
const allDwell = runs.flatMap((q) => q.dwell).sort((a, b) => a - b)

console.log('IS IT GOOD FOOTBALL? 150 passages\n')
console.log(`  men within 15 m of the ball      ${avg((q) => q.chasing).toFixed(1)}        want 3 to 6`)
console.log(`  passing options for the carrier  ${avg((q) => q.options).toFixed(1)}        want 2 to 5`)
console.log(`  back line raggedness             ${avg((q) => q.line).toFixed(1)} m      want under 12`)
console.log(`  time with a man in behind        ${(avg((q) => q.beyond) * 100).toFixed(0)}%        want 10 to 50`)
console.log(`  closest two men ever got         ${Math.min(...runs.map((q) => q.closest)).toFixed(1)} m`)
console.log(`  time with two dots touching      ${(avg((q) => q.touching) * 100).toFixed(1)}%       want under 2`)
console.log(`  time at a full sprint            ${(avg((q) => q.sprinting) * 100).toFixed(0)}%        want 5 to 25`)
console.log(
  `  ball held before moving          ${allDwell.length ? allDwell[Math.floor(allDwell.length / 2)].toFixed(1) : '-'}s       want 0.5 to 3`,
)

const bad: string[] = []
const chasing = avg((q) => q.chasing)
const opts = avg((q) => q.options)
const ragged = avg((q) => q.line)
const behind = avg((q) => q.beyond)
const tight = Math.min(...runs.map((q) => q.closest))
const spr = avg((q) => q.sprinting)
const med = allDwell.length ? allDwell[Math.floor(allDwell.length / 2)] : 0

if (chasing > 6) bad.push(`${chasing.toFixed(1)} men chase the ball: they are swarming`)
if (chasing < 3) bad.push(`only ${chasing.toFixed(1)} men near the ball: nobody contests anything`)
if (opts < 2) bad.push(`the carrier has ${opts.toFixed(1)} options: nobody is showing for it`)
if (ragged > 12) bad.push(`the back line is ${ragged.toFixed(0)} m ragged: it is not a line`)
if (behind < 0.1) bad.push('nobody ever gets in behind: no runs into space')
const touch = avg((q) => q.touching)
if (touch > 0.02) bad.push(`dots overlap ${(touch * 100).toFixed(1)}% of the time`)
if (spr > 0.25) bad.push(`${(spr * 100).toFixed(0)}% of the time at a sprint: everyone is flat out`)
if (spr < 0.05) bad.push('hardly anybody sprints: it is a stroll')
if (med > 3) bad.push(`the ball sits at one man's feet for ${med.toFixed(1)}s`)
if (med < 0.5) bad.push('the ball never settles: pinball')

console.log(bad.length === 0 ? '\n  Reads like football.' : `\n  PROBLEMS\n   - ${bad.join('\n   - ')}`)
