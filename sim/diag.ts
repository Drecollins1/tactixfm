import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import { startPlay, playSequence, step as stepPlay, type Play, type Slot } from '../lib/pitchPlay'
import type { Player, Position, Tactic, Team } from '../lib/engine/types'

const FPS = 30
function side(name: string, r: number, f: string, t: Tactic, st = 1): Team {
  const slots = FORMATION_XI[f] as Position[]
  return { name, formation: f, tactic: t, stadium: st,
    players: slots.map((pos, i) => ({ name: `${name.slice(0,3)}-${pos}${i}`, position: pos, rating: r, freshness: 100 } as Player)) }
}
const lineup = (t: Team): Slot[] => t.players.map((p) => ({ name: p.name, position: p.position as string }))

const restore = seedRandom(7)
const home = side('Nor', 73, '3-5-2', 'attacking', 3)
const away = side('Riv', 64, '4-4-2', 'balanced')
const r = simulateMatch(home, away)
restore()

const play: Play = startPlay(lineup(home), lineup(away), home.tactic, away.tactic)
let prev = play.men.map((m) => ({ x: m.x, y: m.y }))

const fastMen: string[] = []
const ballJumps: string[] = []

for (const ev of r.events) {
  if (!ev.sequence) continue
  const seq = ev.sequence
  const win = seq.actions.reduce((t, a) => t + a.seconds, 0)
  playSequence(play, seq, win)
  const steps = Math.round(win * FPS)
  for (let f = 0; f < steps; f++) {
    const b0 = { ...play.ball }
    const act = play.actions[Math.min(play.at, play.actions.length - 1)]
    stepPlay(play, 1 / FPS)
    const bj = Math.hypot(play.ball.x - b0.x, play.ball.y - b0.y)
    if (bj > 1.5 && ballJumps.length < 12) {
      ballJumps.push(`${ev.minute}' ${ev.type}  frame ${f}/${steps}  during ${act?.kind}  jump ${bj.toFixed(1)}m`)
    }
    for (let i = 0; i < play.men.length; i++) {
      const m = play.men[i]
      const sp = Math.hypot(m.x - prev[i].x, m.y - prev[i].y) * FPS
      if (sp > 11 && fastMen.length < 6) {
        fastMen.push(`${ev.minute}' ${ev.type}  ${m.name} ${sp.toFixed(1)} m/s  during ${act?.kind}` +
          `  rate=${play.rate.toFixed(2)}  actionSecs=${act?.seconds.toFixed(2)}` +
          `  from=(${prev[i].x.toFixed(1)},${prev[i].y.toFixed(1)}) to=(${m.x.toFixed(1)},${m.y.toFixed(1)})`)
      }
      prev[i] = { x: m.x, y: m.y }
    }
  }
}
console.log('=== MEN OVER 11 m/s ===')
for (const l of fastMen) console.log(' ', l)
console.log('\n=== BALL JUMPS ===')
for (const l of ballJumps) console.log(' ', l)
