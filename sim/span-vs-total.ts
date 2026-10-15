/** Does playSequence actually fit the window it is given? */
import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import { startPlay, playSequence, type Play, type Slot } from '../lib/pitchPlay'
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

for (const target of [2, 4]) {
  const ratios: number[] = []
  for (const s of seqs) {
    const p: Play = startPlay(H, A, 'attacking', 'counter')
    playSequence(p, s, target)
    ratios.push(p.actions.reduce((a, b) => a + b.seconds, 0) / target)
  }
  ratios.sort((a, b) => a - b)
  console.log(`asked for ${target}s:  total/span  median ${ratios[Math.floor(ratios.length/2)].toFixed(2)}x` +
    `   p90 ${ratios[Math.floor(ratios.length*0.9)].toFixed(2)}x   worst ${ratios[ratios.length-1].toFixed(2)}x`)
}
console.log('\n(1.00x means the passage exactly fills its window; above that, `want`')
console.log(' advances FASTER than real time and catch-up must keep that pace)')
