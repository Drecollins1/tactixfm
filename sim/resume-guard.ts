/** Does the after-goal guard survive the way a LIVE match is played? */
import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import type { Player, Position, Tactic, Team, MatchEvent } from '../lib/engine/types'
import type { MatchState } from '../lib/engine/match-engine'

function side(name: string, r: number, f: string, t: Tactic, st = 1): Team {
  const slots = FORMATION_XI[f] as Position[]
  return { name, formation: f, tactic: t, stadium: st,
    players: slots.map((pos, i) => ({ name: `${name}-${pos}${i}`, position: pos, rating: r, freshness: 100 } as Player)) }
}
const H = side('H', 74, '3-5-2', 'attacking', 3)
const A = side('A', 71, '4-4-2', 'counter')

const countBad = (evs: MatchEvent[]) => {
  const s = evs.slice().sort((a, b) => a.minute - b.minute)
  let n = 0
  for (let i = 0; i < s.length; i++) {
    if (!['goal', 'own_goal', 'penalty_goal'].includes(s[i].type)) continue
    for (let j = i + 1; j < s.length && s[j].minute <= s[i].minute + 1; j++) if (s[j].filler) n++
  }
  return n
}

// 1. one pass, the way the tests ran
let restore = seedRandom(7)
const once = simulateMatch(H, A, { backgroundFootball: true })
restore()
console.log(`ONE PASS      filler in the minute after a goal: ${countBad(once.events as MatchEvent[])}`)

// 2. minute by minute, the way a live match is actually played
restore = seedRandom(7)
let state: MatchState | undefined
let evs: MatchEvent[] = []
for (let m = 1; m <= 99; m++) {
  const r = simulateMatch(H, A, { backgroundFootball: true, resumeFrom: state, stopAfter: m })
  state = r.state
  evs = r.events as MatchEvent[]
  if (state && (state as { fromMinute?: number }).fromMinute === undefined) break
}
restore()
console.log(`MINUTE BY MINUTE  filler in the minute after a goal: ${countBad(evs)}`)
const goals = evs.filter((e) => ['goal','own_goal','penalty_goal'].includes(e.type)).length
console.log(`                  (${goals} goals, ${evs.filter((e) => e.filler).length} background passages)`)
