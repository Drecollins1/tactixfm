import './env'
import { buildReplay, lineupOf } from '../lib/replayMatch'
import { PITCH_X, PITCH_Y } from '../lib/engine/narrative'
import { startPlay, playSequence, step as stepPlay, type Play } from '../lib/pitchPlay'

/**
 * Ola, on the passage at 0:19-0:29 of the preview: "trace this specific
 * passage using the actual seed and movement state. Check the players'
 * claimed zones, assigned roles, intended targets, current positions and
 * movement decisions."
 *
 * So: the same match /replay plays, stepped to those seconds, with every
 * one of the twenty-two printed -- where he is, where he is going, how
 * far that is, and how fast he is moving. A man with a target he is
 * already standing on is a man doing nothing, and that is the thing to
 * look for.
 *
 *   npx tsx sim/trace-passage.ts [seed] [from] [to]
 */
const FPS = 30
const seed = Number(process.argv[2] ?? 7)
const from = Number(process.argv[3] ?? 19)
const to = Number(process.argv[4] ?? 29)

const m = buildReplay(seed)
const play: Play = startPlay(lineupOf(m.home), lineupOf(m.away), m.home.tactic!, m.away.tactic!)

let clock = 0
const shots: number[] = [from, (from + to) / 2, to]
let next = 0

for (const b of m.beats) {
  const seq = b.ev.sequence!
  const total = seq.actions.reduce((s, a) => s + a.seconds, 0)
  playSequence(play, seq, total)
  for (let f = 0; f < Math.round(total * FPS); f++) {
    stepPlay(play, 1 / FPS)
    clock += 1 / FPS
    if (next < shots.length && clock >= shots[next]) {
      const t = shots[next]; next++
      const act = play.actions[Math.min(play.at, play.actions.length - 1)]
      console.log(`\n=== ${t.toFixed(0)}s   minute ${b.ev.minute}'  ${b.ev.type}  ` +
        `action: ${act?.kind} by ${act?.actor}${act?.target ? ' -> ' + act.target : ''} ===`)
      console.log(`    ball (${play.ball.x.toFixed(0)},${play.ball.y.toFixed(0)})  ` +
        `${play.holding} in possession  ${play.sinceTurnover.toFixed(1)}s since the turnover`)
      for (const side of ['home', 'away'] as const) {
        console.log(`    ${side}${side === play.holding ? ' (on the ball)' : ' (defending)'}:`)
        for (const p of play.men.filter((x) => x.side === side)
          .sort((a, b2) => a.role.localeCompare(b2.role) || a.roleIndex - b2.roleIndex)) {
          const togo = Math.hypot(p.goX - p.x, p.goY - p.y)
          const ball = Math.hypot(p.x - play.ball.x, p.y - play.ball.y)
          const doing = togo < 1.5 ? 'holding position' : togo < 6 ? 'adjusting' : 'MOVING'
          console.log(
            `      ${p.role}${p.roleOf > 1 ? p.roleIndex : ' '} ${p.position.padEnd(4)} ` +
            `at (${p.x.toFixed(0).padStart(3)},${p.y.toFixed(0).padStart(2)})  ` +
            `-> (${p.goX.toFixed(0).padStart(3)},${p.goY.toFixed(0).padStart(2)})  ` +
            `${togo.toFixed(0).padStart(2)}m to go  ${p.speed.toFixed(1)}m/s  ` +
            `${ball.toFixed(0).padStart(3)}m from ball  ${doing}`)
        }
      }
      // how crowded is it, right here
      let close = 0
      for (let i = 0; i < play.men.length; i++)
        for (let j = i + 1; j < play.men.length; j++)
          if (Math.hypot(play.men[i].x - play.men[j].x, play.men[i].y - play.men[j].y) < 10) close++
      const inBox = play.men.filter((p) => p.x > PITCH_X - 20 && Math.abs(p.y - PITCH_Y / 2) < 20).length
      console.log(`    pairs within 10 m: ${close}   men in the right-hand box: ${inBox}`)
    }
  }
  if (next >= shots.length) break
}
