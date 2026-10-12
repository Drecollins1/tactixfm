import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import type { Player, Position, Tactic, Team } from '../lib/engine/types'
function side(name: string, r: number, f: string, t: Tactic, st = 1): Team {
  const slots = FORMATION_XI[f] as Position[]
  return { name, formation: f, tactic: t, stadium: st,
    players: slots.map((pos, i) => ({ name: `${name}-${pos}${i}`, position: pos, rating: r, freshness: 100 } as Player)) }
}
const restore = seedRandom(7)
const r = simulateMatch(side('H', 74, '3-5-2', 'attacking', 3), side('A', 71, '4-4-2', 'balanced'))
restore()
const open = new Map<string, number>()
const ends = new Map<string, number>()
for (const e of r.events) {
  if (!e.sequence) continue
  const k = e.sequence.actions[0]?.kind ?? 'none'
  open.set(k, (open.get(k) ?? 0) + 1)
  ends.set(e.sequence.dead ? 'dead' : 'live', (ends.get(e.sequence.dead ? 'dead' : 'live') ?? 0) + 1)
}
console.log('how passages BEGIN:', JSON.stringify(Object.fromEntries(open)))
console.log('how passages END  :', JSON.stringify(Object.fromEntries(ends)))
