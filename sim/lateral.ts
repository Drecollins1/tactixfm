import { startPassage, step, PASSAGE } from '../lib/matchSim'
import { W, H } from '../lib/pitchMotion'
const PX = W / 105, DT = 1/60
let sameThird = 0, frames = 0, spreadY = 0, spreadX = 0, ballWide = 0
for (let seed = 1; seed <= 120; seed++) {
  const sim = startPassage({
    homeShape: { def: 4, mid: 4, fwd: 2 }, awayShape: { def: 4, mid: 4, fwd: 2 },
    attacking: seed % 2 ? 'home' : 'away',
    endX: seed % 2 ? W - 70 : 70, endY: 60 + ((seed * 43) % (H - 120)),
    endType: 'attack', seed,
  })
  for (let k = 0; k < Math.floor(PASSAGE / DT); k++) {
    step(sim, DT); frames++
    const third = (y: number) => (y < H / 3 ? 0 : y < (2 * H) / 3 ? 1 : 2)
    const bt = third(sim.ball.y)
    const out = sim.men.filter((m) => m.line > 0)
    sameThird += out.filter((m) => third(m.y) === bt).length / out.length
    const ys = out.map((m) => m.y), xs = out.map((m) => m.x)
    spreadY += (Math.max(...ys) - Math.min(...ys)) / PX
    spreadX += (Math.max(...xs) - Math.min(...xs)) / PX
    if (sim.ball.y < H * 0.25 || sim.ball.y > H * 0.75) ballWide++
  }
}
console.log('LATERAL SHAPE, 120 passages')
console.log(`  outfield men in the ball's third of the pitch   ${(100*sameThird/frames).toFixed(0)}%   (a third would be 33%)`)
console.log(`  width used, touchline to touchline             ${(spreadY/frames).toFixed(0)} m   (pitch is 68)`)
console.log(`  length used, goal to goal                      ${(spreadX/frames).toFixed(0)} m   (pitch is 105)`)
console.log(`  ball out near a touchline                      ${(100*ballWide/frames).toFixed(0)}% of the time`)
