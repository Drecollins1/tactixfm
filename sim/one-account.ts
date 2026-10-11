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
const want = ['shot_blocked', 'shot_missed', 'attack', 'goal']
for (const t of want) {
  const ev = r.events.find((e) => e.type === t && e.sequence)
  if (!ev?.sequence) { console.log(`\n${t}: none`); continue }
  const total = ev.sequence.actions.reduce((s, a) => s + a.seconds, 0)
  console.log(`\n${t}  ${total.toFixed(1)}s total`)
  for (const a of ev.sequence.actions) {
    console.log(`   ${a.kind.padEnd(8)} ${a.seconds.toFixed(1)}s  ${a.actor}`)
  }
}
