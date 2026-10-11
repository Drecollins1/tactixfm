/**
 * Tactix FM — are the twenty-two spread across a pitch, or huddled on it?
 *
 * sim/sim-quality.ts answers "reads like football" on every metric it has,
 * and the recording plainly does not. That is not a contradiction, it is a
 * gap: every one of those metrics is LOCAL -- men near the ball, spacing
 * between neighbours, how straight the back line is. None of them asks the
 * question the eye asks first, which is whether the side occupies a
 * football pitch.
 *
 * In Ola's recording at 71 minutes, twenty of the twenty-two men are in the
 * left half and the right half is empty but for two. This measures that.
 *
 *   npx tsx sim/spread.ts [passages]
 */

import './env'
import { W, H } from '../lib/pitchMotion'
import { startPassage, step, PASSAGE, SPEED_UP } from '../lib/matchSim'

const RUNS = Number(process.argv[2] ?? 150)
const DT = 1 / 30

/** the renderer's own Shape: how many in each line (matchSim.ts:160) */
type Shape = { def: number; mid: number; fwd: number }

function main() {
  const home: Shape = { def: 3, mid: 5, fwd: 2 }
  const away: Shape = { def: 4, mid: 4, fwd: 2 }

  let samples = 0
  let inBallThird = 0
  let inBallHalf = 0
  let spanX = 0
  let spanY = 0
  let emptyThird = 0
  let worstThird = 0

  for (let r = 0; r < RUNS; r++) {
    const sim = startPassage({
      homeShape: home,
      awayShape: away,
      attacking: r % 2 === 0 ? 'home' : 'away',
      endX: 60 + (r * 37) % (W - 120),
      endY: 60 + (r * 53) % (H - 120),
      endType: ['goal', 'shot_saved', 'shot_missed', 'attack', 'corner'][r % 5],
      seed: 1000 + r,
      homeTactic: 'attacking',
      awayTactic: 'balanced',
    })

    const seconds = PASSAGE / SPEED_UP
    for (let t = 0; t < seconds; t += DT) {
      step(sim, DT)
      // sample four times a second, and only once the move is under way
      if (t < 1 || Math.round(t / DT) % 8 !== 0) continue
      samples++

      const xs = sim.men.map((m) => m.x)
      const ys = sim.men.map((m) => m.y)
      spanX += Math.max(...xs) - Math.min(...xs)
      spanY += Math.max(...ys) - Math.min(...ys)

      const third = Math.floor((sim.ball.x / W) * 3)
      const counts = [0, 0, 0]
      for (const x of xs) counts[Math.min(2, Math.floor((x / W) * 3))]++
      inBallThird += counts[Math.min(2, Math.max(0, third))] / sim.men.length

      const ballLeft = sim.ball.x < W / 2
      inBallHalf += xs.filter((x) => (x < W / 2) === ballLeft).length / sim.men.length

      if (counts.some((c) => c === 0)) emptyThird++
      worstThird = Math.max(worstThird, Math.max(...counts) / sim.men.length)
    }
  }

  const pc = (n: number) => `${((100 * n) / samples).toFixed(1)}%`
  console.log(`DO THEY OCCUPY A PITCH? ${RUNS} passages, ${samples} samples\n`)
  console.log(`  men in the ball's THIRD          ${pc(inBallThird)}      want 40 to 55`)
  console.log(`  men in the ball's HALF           ${pc(inBallHalf)}      want 55 to 72`)
  console.log(`  a third of the pitch left empty  ${pc(emptyThird)}      want under 10`)
  console.log(`  worst single third ever held     ${(100 * worstThird).toFixed(0)}%        want under 75`)
  console.log(`  spread along the pitch           ${(spanX / samples / (W / 105)).toFixed(0)} m       want 55 to 85`)
  console.log(`  spread across the pitch          ${(spanY / samples / (H / 68)).toFixed(0)} m       want 40 to 62`)
  console.log('\n(a real side at a goal kick spans about 60 m; in a settled')
  console.log(' attack about 45 m; never 25.)')
}
main()
