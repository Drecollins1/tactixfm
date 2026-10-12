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
const withSeq = JSON.stringify(r.events).length
const without = JSON.stringify(r.events.map(({ sequence, ...e }) => e)).length
console.log('what gets written to matches.commentary for one match:')
console.log('  without the account:', (without / 1024).toFixed(0), 'KB')
console.log('  with the account   :', (withSeq / 1024).toFixed(0), 'KB')
console.log('  the account costs  :', ((withSeq - without) / 1024).toFixed(0), 'KB a match')
console.log('  1,520 fixtures a season would add', (((withSeq - without) * 1520) / 1048576).toFixed(0), 'MB')
