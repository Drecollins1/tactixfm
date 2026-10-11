import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import type { Player, Position, Tactic, Team } from '../lib/engine/types'
function side(name: string, r: number, f: string, t: Tactic, st = 1): Team {
  const slots = FORMATION_XI[f] as Position[]
  return { name, formation: f, tactic: t, stadium: st,
    players: slots.map((pos, i) => ({ name: `${name.slice(0,3)}-${pos}${i}`, position: pos, rating: r, freshness: 100 } as Player)) }
}
const restore = seedRandom(7)
const r = simulateMatch(side('N', 73, '3-5-2', 'attacking', 3), side('R', 64, '4-4-2', 'balanced'))
restore()
const tot = r.events.filter(e => e.sequence).map(e => e.sequence!.actions.reduce((s,a)=>s+a.seconds,0))
tot.sort((a,b)=>a-b)
const pick = (p: number) => tot[Math.floor(tot.length * p)].toFixed(1)
console.log(`sequences ${tot.length}`)
console.log(`seconds   min ${tot[0].toFixed(1)}  median ${pick(0.5)}  p75 ${pick(0.75)}  p90 ${pick(0.9)}  max ${tot[tot.length-1].toFixed(1)}`)
console.log(`mean      ${(tot.reduce((s,v)=>s+v,0)/tot.length).toFixed(1)}s   budget 4s x 1.3 = 5.2s`)
console.log(`over budget: ${tot.filter(v=>v>5.2).length} of ${tot.length}`)
