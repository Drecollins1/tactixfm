/**
 * Does catching up in bigger steps move anybody to a different place?
 *
 * Same passage, same football, stepped at 1/120 against 1/60 and 1/30.
 * If the men and the ball end up within a stride of each other, a
 * coarser step during catch-up is the same football for a quarter of the
 * cost. If they do not, this idea is dead and the number says so.
 */
import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import { startPlay, playSequence, step as stepPlay, finished, type Play, type Slot } from '../lib/pitchPlay'
import type { Player, Position, Tactic, Team } from '../lib/engine/types'
function side(name: string, r: number, f: string, t: Tactic, st = 1): Team {
  const slots = FORMATION_XI[f] as Position[]
  return { name, formation: f, tactic: t, stadium: st,
    players: slots.map((pos, i) => ({ name: `${name}-${pos}${i}`, position: pos, rating: r, freshness: 100 } as Player)) }
}
const lineup = (t: Team): Slot[] => t.players.map((p) => ({ name: p.name, position: p.position as string }))
const restore = seedRandom(7)
const home = side('H', 74, '3-5-2', 'attacking', 3)
const away = side('A', 71, '4-5-1', 'counter')
const result = simulateMatch(home, away)
restore()
const H = lineup(home), A = lineup(away)
const seqs = (result.events ?? []).filter((e) => (e as { sequence?: unknown }).sequence)
  .map((e) => (e as { sequence?: unknown }).sequence as never)

const playTo = (seq: never, dt: number) => {
  const p: Play = startPlay(H, A, 'attacking', 'counter')
  playSequence(p, seq, 2)
  let g = 0
  while (!finished(p) && g++ < 8000) stepPlay(p, dt)
  return p
}

for (const dt of [1 / 60, 1 / 30]) {
  const ballErr: number[] = [], manErr: number[] = []
  for (const s of seqs) {
    const a = playTo(s, 1 / 120)
    const b = playTo(s, dt)
    ballErr.push(Math.hypot(a.ball.x - b.ball.x, a.ball.y - b.ball.y))
    const men = a.men, other = b.men
    let worst = 0
    for (let i = 0; i < men.length; i++) {
      worst = Math.max(worst, Math.hypot(men[i].x - other[i].x, men[i].y - other[i].y))
    }
    manErr.push(worst)
  }
  ballErr.sort((x, y) => x - y); manErr.sort((x, y) => x - y)
  const q = (a: number[], f: number) => a[Math.floor(a.length * f)].toFixed(2)
  console.log(`stepping at 1/${Math.round(1 / dt)} instead of 1/120, at the end of a passage:`)
  console.log(`  ball  median ${q(ballErr, 0.5)} m   p90 ${q(ballErr, 0.9)} m   worst ${ballErr[ballErr.length - 1].toFixed(2)} m`)
  console.log(`  men   median ${q(manErr, 0.5)} m   p90 ${q(manErr, 0.9)} m   worst ${manErr[manErr.length - 1].toFixed(2)} m`)
  console.log(`  cost  ${(100 * dt / (1 / 120)).toFixed(0)}% of the steps\n`)
}
