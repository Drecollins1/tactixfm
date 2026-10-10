/**
 * Tactix FM — can you SEE the tactic?
 *
 * The engine has always known what a tactic is worth: attacking multiplies
 * attack by 1.18 and defence by 0.88, and the four sit in a measured ring.
 * None of that is touched here. The question is the other one, the one a
 * manager actually asked -- switch at half time, and can you see any
 * difference on the pitch?
 *
 * Same seeds, same squads, same endings. Only the instruction changes. If the
 * numbers below do not separate, the tactic is invisible however well it is
 * modelled, and the multipliers in lib/matchSim.ts are too timid.
 *
 * Run: npx tsx sim/sim-tactics.ts
 */

import { startPassage, step, PASSAGE, type TacticName, type Side } from '../lib/matchSim'
import { W, H } from '../lib/pitchMotion'

const PX = W / 105
const DT = 1 / 60
const TACTICS: TacticName[] = ['defensive', 'counter', 'balanced', 'attacking']

/** how one side plays, with the other held at balanced so the change is theirs */
function measure(mine: TacticName): {
  territory: number
  behind: number
  passLength: number
  spread: number
  engage: number
} {
  let terr = 0
  let behind = 0
  let frames = 0
  let spread = 0
  const passes: number[] = []
  let engage = 0
  let engageN = 0

  for (let seed = 1; seed <= 120; seed++) {
    // the side being measured always attacks to the right, so "up the pitch"
    // means the same thing in every run
    const sim = startPassage({
      homeShape: { def: 4, mid: 4, fwd: 2 },
      awayShape: { def: 4, mid: 4, fwd: 2 },
      attacking: 'home',
      endX: W - 70,
      endY: 70 + ((seed * 47) % (H - 140)),
      endType: ['attack', 'shot_saved', 'corner', 'tackle'][seed % 4],
      seed,
      homeTactic: mine,
      awayTactic: 'balanced',
    })

    let lastOwner = sim.ball.owner
    let from = { x: sim.ball.x, y: sim.ball.y }

    const steps = Math.floor(PASSAGE / DT)
    for (let k = 0; k < steps; k++) {
      step(sim, DT)
      frames++

      // territory: how far up the pitch this side's outfield men are standing
      const mineMen = sim.men.filter((m) => m.side === 'home' && m.line > 0)
      terr += mineMen.reduce((a, m) => a + m.x, 0) / mineMen.length / W

      // across the pitch
      const ys = mineMen.map((m) => m.y)
      spread += (Math.max(...ys) - Math.min(...ys)) / PX

      // a man in behind their last defender
      const theirs = sim.men.filter((m) => m.side === 'away' && m.line > 0)
      const last = Math.max(...theirs.map((m) => m.x))
      if (mineMen.some((m) => m.line === 3 && m.x > last + 2 * PX)) behind++

      // how far from their own goal this side's defenders engage
      if (sim.holding === 'away') {
        const backs = sim.men.filter((m) => m.side === 'home' && m.line === 1)
        engage += backs.reduce((a, m) => a + m.x, 0) / backs.length / W
        engageN++
      }

      if (sim.ball.owner !== lastOwner) {
        if (lastOwner !== null && sim.ball.owner === null) {
          from = { x: sim.ball.x, y: sim.ball.y }
        }
        if (lastOwner === null && sim.ball.owner !== null) {
          passes.push(Math.hypot(sim.ball.x - from.x, sim.ball.y - from.y) / PX)
        }
        lastOwner = sim.ball.owner
      }
    }
  }

  return {
    territory: terr / frames,
    behind: behind / frames,
    passLength: passes.length ? passes.reduce((a, b) => a + b, 0) / passes.length : 0,
    spread: spread / frames,
    engage: engageN ? engage / engageN : 0,
  }
}

console.log('CAN YOU SEE THE TACTIC? 120 passages each, same seeds\n')
console.log('              territory   in behind   pass length   width   line when defending')
const rows = TACTICS.map((t) => [t, measure(t)] as const)
for (const [t, r] of rows) {
  console.log(
    `  ${t.padEnd(11)} ${(r.territory * 100).toFixed(1)}%       ` +
      `${(r.behind * 100).toFixed(0)}%        ${r.passLength.toFixed(1)} m      ` +
      `${r.spread.toFixed(0)} m    ${(r.engage * 100).toFixed(1)}%`,
  )
}

const att = rows.find(([t]) => t === 'attacking')![1]
const def = rows.find(([t]) => t === 'defensive')![1]
const cou = rows.find(([t]) => t === 'counter')![1]

console.log('\n  attacking against defensive:')
console.log(`    territory   ${((att.territory - def.territory) * 100).toFixed(1)} points further up`)
console.log(`    in behind   ${((att.behind - def.behind) * 100).toFixed(0)} points more of the time`)
console.log(`    defends     ${((att.engage - def.engage) * 100).toFixed(1)} points higher up the pitch`)
console.log(`    stands      ${(att.spread - def.spread).toFixed(0)} m wider`)
console.log(`\n  counter: sits ${((cou.engage - att.engage) * 100).toFixed(1)} points deeper than attacking`)
console.log(`           and plays ${(cou.passLength - def.passLength).toFixed(1)} m longer passes than defensive`)

const bad: string[] = []
if ((att.territory - def.territory) * 100 < 4) bad.push('territory barely moves: the line change is invisible')
if ((att.behind - def.behind) * 100 < 8) bad.push('runs in behind barely change')
if (cou.engage > att.engage) bad.push('counter is not sitting deeper than attacking')
console.log(
  bad.length === 0
    ? '\n  The four look different on the pitch, not just in the arithmetic.'
    : `\n  PROBLEMS\n   - ${bad.join('\n   - ')}`,
)
