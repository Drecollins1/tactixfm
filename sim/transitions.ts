import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import { startPlay, playSequence, step as stepPlay, type Play, type Slot } from '../lib/pitchPlay'
import type { Player, Position, Tactic, Team } from '../lib/engine/types'
const FPS = 30
function side(name: string, r: number, f: string, t: Tactic, st = 1): Team {
  const slots = FORMATION_XI[f] as Position[]
  return { name, formation: f, tactic: t, stadium: st,
    players: slots.map((pos, i) => ({ name: `${name}-${pos}${i}`, position: pos, rating: r, freshness: 100 } as Player)) }
}
const lineup = (t: Team): Slot[] => t.players.map((p) => ({ name: p.name, position: p.position as string }))
const restore = seedRandom(7)
const home = side('H', 74, '3-5-2', 'attacking', 3)
const away = side('A', 71, '4-4-2', 'balanced')
const r = simulateMatch(home, away)
restore()
const play: Play = startPlay(lineup(home), lineup(away), home.tactic, away.tactic)
let frames = 0, inTransition = 0, turnovers = 0, last = play.holding
let maxMove = 0
for (const ev of r.events) {
  if (!ev.sequence) continue
  const seq = ev.sequence
  const total = seq.actions.reduce((s, a) => s + a.seconds, 0)
  playSequence(play, seq, total)
  for (let f = 0; f < Math.round(total * FPS); f++) {
    const before = play.men.map((m) => ({ x: m.x, y: m.y }))
    stepPlay(play, 1 / FPS)
    frames++
    if (play.sinceTurnover < 2.5) inTransition++
    if (play.holding !== last) {
      turnovers++
      last = play.holding
      // how far the pitch rearranges in the second after a turnover
      maxMove = Math.max(maxMove, play.men.reduce((s, m, i) =>
        s + Math.hypot(m.goX - before[i].x, m.goY - before[i].y), 0) / 22)
    }
  }
}
console.log('=== DO THE TRANSITION PHASES ACTUALLY FIRE? ===')
console.log(`  possession changed              ${turnovers} times`)
console.log(`  frames inside a transition      ${((100 * inTransition) / frames).toFixed(1)}%`)
console.log(`  mean distance each man's TARGET moved at a turnover: ${maxMove.toFixed(1)} m`)
console.log(`  (a turnover that changed nobody's target would read 0)`)
