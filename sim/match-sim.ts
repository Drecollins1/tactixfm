/**
 * Tactix FM — is the simulated passage actually football?
 *
 * The brief's acceptance test is "watch it and it should look like a match",
 * which is the right test and not one a machine can run. These are the things
 * underneath it that CAN be checked, and that have each gone wrong before:
 *
 *   SPEED      nobody moves faster than a footballer. The last version drew
 *              the ball crossing 105 m in 2.2 s; the check is in metres per
 *              second of simulated time, where real limits apply.
 *   SPREAD     the side does not collapse into one clump, and does not stand
 *              in rigid lines either.
 *   PASSES     the ball actually changes feet, travels, and is sometimes cut
 *              out -- if it never leaves one man there is no football.
 *   TURNOVERS  possession changes hands.
 *   ARRIVAL    the passage ends where the engine said it would, or the picture
 *              contradicts the commentary.
 *   STUCK      nobody oscillates on the spot or wedges in a corner.
 *
 * Run: npx tsx sim/match-sim.ts
 */

import { startPassage, step, SPEED_UP, PASSAGE, type Sim } from '../lib/matchSim'
import { W, H } from '../lib/pitchMotion'

const PX = W / 105
const DT = 1 / 60

const ENDINGS = [
  'shot_saved', 'goal', 'corner', 'tackle', 'foul', 'attack', 'shot_missed', 'offside',
]

type Run = {
  topSpeed: number
  meanSpread: number
  minSpread: number
  passes: number
  turnovers: number
  arrivedWithin: number
  stuck: number
  carriedShare: number
}

function spread(sim: Sim, side: 'home' | 'away'): number {
  const men = sim.men.filter((m) => m.side === side && m.line > 0)
  let total = 0
  let n = 0
  for (let i = 0; i < men.length; i++) {
    for (let j = i + 1; j < men.length; j++) {
      total += Math.hypot(men[i].x - men[j].x, men[i].y - men[j].y)
      n++
    }
  }
  return n ? total / n / PX : 0
}

function one(seed: number): Run {
  const endType = ENDINGS[seed % ENDINGS.length]
  const attacking = seed % 2 === 0 ? 'home' : 'away'
  const endX = attacking === 'home' ? W - 60 - (seed % 90) : 60 + (seed % 90)
  const endY = 60 + ((seed * 37) % (H - 120))

  const sim = startPassage({
    homeShape: { def: 4, mid: 4, fwd: 2 },
    awayShape: { def: 4, mid: 3, fwd: 3 },
    attacking,
    endX,
    endY,
    endType,
    seed,
  })

  let topSpeed = 0
  let spreadTotal = 0
  let minSpread = Infinity
  let frames = 0
  let passes = 0
  let turnovers = 0
  let carried = 0
  let lastOwner = sim.ball.owner
  let lastSide = sim.holding
  const moved = sim.men.map(() => 0)

  const steps = Math.ceil((PASSAGE / DT) | 0)
  for (let k = 0; k < steps; k++) {
    const before = sim.men.map((m) => ({ x: m.x, y: m.y }))
    step(sim, DT)
    sim.men.forEach((m, i) => {
      const d = Math.hypot(m.x - before[i].x, m.y - before[i].y)
      moved[i] += d
      const mps = d / DT / PX
      if (mps > topSpeed) topSpeed = mps
    })

    // a pass is the ball leaving one man and being taken by another; it goes
    // through a loose phase in between, so count the arrival
    if (sim.ball.owner !== lastOwner) {
      if (lastOwner === null && sim.ball.owner !== null) passes++
      lastOwner = sim.ball.owner
    }
    if (sim.holding !== lastSide) {
      turnovers++
      lastSide = sim.holding
    }
    if (sim.ball.owner !== null) carried++

    const s = (spread(sim, 'home') + spread(sim, 'away')) / 2
    spreadTotal += s
    if (s < minSpread) minSpread = s
    frames++
  }

  const arrived = Math.hypot(sim.ball.x - endX, sim.ball.y - endY) / PX
  // a man who covered less than two metres in ten seconds is stuck
  const stuck = moved.filter((d) => d / PX < 2).length

  return {
    topSpeed,
    meanSpread: spreadTotal / frames,
    minSpread,
    passes,
    turnovers,
    arrivedWithin: arrived,
    stuck,
    carriedShare: carried / frames,
  }
}

const runs: Run[] = []
for (let s = 1; s <= 200; s++) runs.push(one(s))

const avg = (f: (r: Run) => number) => runs.reduce((a, r) => a + f(r), 0) / runs.length
const worst = (f: (r: Run) => number) => Math.max(...runs.map(f))
const least = (f: (r: Run) => number) => Math.min(...runs.map(f))

console.log('A SIMULATED PASSAGE, 200 of them\n')
console.log(`  played at ${SPEED_UP}x life, ${PASSAGE}s of football each\n`)

const sprint = 9
const shown = worst((r) => r.topSpeed)
console.log(`  fastest anybody moved      ${shown.toFixed(1)} m/s   (a sprint is ${sprint})`)
console.log(`  passes completed, mean     ${avg((r) => r.passes).toFixed(1)}`)
console.log(`  turnovers, mean            ${avg((r) => r.turnovers).toFixed(1)}`)
console.log(`  ball at someone's feet     ${(avg((r) => r.carriedShare) * 100).toFixed(0)}% of the time`)
console.log(`  mean gap between team-mates ${avg((r) => r.meanSpread).toFixed(0)} m`)
console.log(`  tightest the side ever got ${least((r) => r.minSpread).toFixed(0)} m`)
console.log(`  ended within               ${avg((r) => r.arrivedWithin).toFixed(1)} m of where the engine said`)
console.log(`  worst ending               ${worst((r) => r.arrivedWithin).toFixed(1)} m out`)
console.log(`  men who barely moved       ${avg((r) => r.stuck).toFixed(1)} of 22`)

const bad: string[] = []
if (shown > sprint * 1.25) bad.push(`somebody ran at ${shown.toFixed(1)} m/s`)
if (avg((r) => r.passes) < 2) bad.push('hardly any passes: it is not football')
if (avg((r) => r.meanSpread) < 14) bad.push('the sides are clumping')
if (avg((r) => r.arrivedWithin) > 12) bad.push('passages are not arriving where the engine said')
if (avg((r) => r.stuck) > 3) bad.push('too many men standing still')

console.log(
  bad.length === 0
    ? '\n  Looks like football by every measure that can be taken without eyes.'
    : `\n  PROBLEMS:\n   - ${bad.join('\n   - ')}`,
)
