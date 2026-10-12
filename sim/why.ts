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
const ev = r.events.find((e) => e.sequence?.actions.some((a) => a.kind === 'through'))!
const s = ev.sequence!
console.log('event', ev.minute, ev.type, 'runner =', s.runner)
for (const a of s.actions) console.log(' ', a.kind, a.actor, '->', a.target ?? '-', a.seconds.toFixed(1) + 's')
