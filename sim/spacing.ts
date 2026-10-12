import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import { PITCH_X, PITCH_Y } from '../lib/engine/narrative'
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
const away = side('A', 71, '4-5-1', 'counter')
const r = simulateMatch(home, away)
restore()
const play: Play = startPlay(lineup(home), lineup(away), home.tactic, away.tactic)
let n = 0, nn = 0, spanX = 0, spanY = 0
const thirds = [0, 0, 0]
for (const ev of r.events) {
  if (!ev.sequence) continue
  const seq = ev.sequence
  const total = seq.actions.reduce((s, a) => s + a.seconds, 0)
  playSequence(play, seq, total)
  for (let f = 0; f < Math.round(total * FPS); f++) {
    stepPlay(play, 1 / FPS)
    if (f % 5 !== 0) continue
    n++
    for (const m of play.men) {
      let best = Infinity
      for (const o of play.men) if (o !== m) best = Math.min(best, Math.hypot(m.x - o.x, m.y - o.y))
      nn += best
      thirds[Math.min(2, Math.floor((m.x / PITCH_X) * 3))]++
    }
    spanX += Math.max(...play.men.map(m => m.x)) - Math.min(...play.men.map(m => m.x))
    spanY += Math.max(...play.men.map(m => m.y)) - Math.min(...play.men.map(m => m.y))
  }
}
const per = n * 22
console.log('=== HOW THE TWENTY-TWO ARE SPREAD ===')
console.log(`  nearest team-mate or opponent, mean  ${(nn / per).toFixed(1)} m   (even spread on this pitch: ~18 m)`)
console.log(`  all 22 span, along the pitch         ${(spanX / n).toFixed(0)} m of 105`)
console.log(`  all 22 span, across it               ${(spanY / n).toFixed(0)} m of 68`)
console.log(`  share of men in each third           ${thirds.map(t => ((100 * t) / per).toFixed(0) + '%').join('  ')}`)
