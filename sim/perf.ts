import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import { startPlay, playSequence, step as stepPlay, finished, type Play, type Slot } from '../lib/pitchPlay'
import type { Player, Position, Tactic, Team } from '../lib/engine/types'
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
const seq = r.events.find((e) => e.sequence)!.sequence!
const total = seq.actions.reduce((s, a) => s + a.seconds, 0)
playSequence(play, seq, total)
const t0 = Date.now()
let steps = 0
for (let i = 0; i < 20000; i++) { stepPlay(play, 1 / 120); steps++ }
const ms = Date.now() - t0
console.log(`${steps} steps in ${ms} ms = ${(ms / steps * 1000).toFixed(1)} microseconds a step`)
console.log(`a frame needs ~2 steps, so ~${(ms / steps * 2).toFixed(3)} ms a frame`)
console.log('finished?', finished(play), ' at', play.at, 'of', play.actions.length)
