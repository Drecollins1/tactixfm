/** After a goal, does a centre kick-off by the conceding side still happen? */
import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import type { MatchState } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import type { Player, Position, Tactic, Team, MatchEvent } from '../lib/engine/types'

function side(name: string, r: number, f: string, t: Tactic, st = 1): Team {
  const slots = FORMATION_XI[f] as Position[]
  return { name, formation: f, tactic: t, stadium: st,
    players: slots.map((pos, i) => ({ name: `${name}-${pos}${i}`, position: pos, rating: r, freshness: 100 } as Player)) }
}
const H = side('H', 74, '3-5-2', 'attacking', 3)
const A = side('A', 71, '4-4-2', 'counter')

function live(seed: number): MatchEvent[] {
  const restore = seedRandom(seed)
  let state: MatchState | undefined
  let evs: MatchEvent[] = []
  for (let m = 1; m <= 99; m++) {
    const r = simulateMatch(H, A, { backgroundFootball: true, resumeFrom: state, stopAfter: m })
    state = r.state; evs = r.events as MatchEvent[]
  }
  restore()
  return evs
}

for (const seed of [7, 11, 23]) {
  const evs = live(seed).slice().sort((a, b) => a.minute - b.minute)
  const goals = evs.filter((e) => ['goal', 'own_goal', 'penalty_goal'].includes(e.type))
  console.log(`\nseed ${seed}: ${goals.length} goals`)
  let filledAfter = 0
  for (const g of goals) {
    const i = evs.indexOf(g)
    for (let j = i + 1; j < evs.length && evs[j].minute <= g.minute + 1; j++) if (evs[j].filler) filledAfter++
    const nxt = evs.slice(i + 1).find((e) => e.sequence)
    if (!nxt?.sequence) { console.log(`  ${g.minute}' goal -> nothing follows`); continue }
    const a0 = nxt.sequence.actions[0]
    // the ball sits at `to` for a press (the man runs at it) and for a
  // restart (the taker walks to it); everything else starts on the ball
  const onBall = a0.kind === 'press' || a0.kind === 'restart' ? a0.to : a0.from
    const centre = Math.abs(onBall.x - 52.5) < 2 && Math.abs(onBall.y - 34) < 2
    const conceded = g.team === 'home' ? 'away' : 'home'
    console.log(`  ${g.minute}' goal by ${g.team} -> ${nxt.minute}' ${nxt.filler ? 'background' : nxt.type}` +
      ` opens ${a0.kind} by ${a0.side} at (${onBall.x.toFixed(1)},${onBall.y.toFixed(1)})` +
      `  ${centre ? 'CENTRE' : 'NOT CENTRE'}  ${a0.side === conceded ? 'conceding side' : 'WRONG SIDE'}`)
  }
  console.log(`  filler in the minute after a goal: ${filledAfter}`)
}
