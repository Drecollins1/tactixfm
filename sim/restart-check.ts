/** Both restart fixes, checked against a simulated match. */
import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import type { Player, Position, Tactic, Team, MatchEvent } from '../lib/engine/types'

function side(name: string, r: number, f: string, t: Tactic, st = 1): Team {
  const slots = FORMATION_XI[f] as Position[]
  return { name, formation: f, tactic: t, stadium: st,
    players: slots.map((pos, i) => ({ name: `${name}-${pos}${i}`, position: pos, rating: r, freshness: 100 } as Player)) }
}
let bad = 0
const ok = (w: string, p: boolean, d = '') => { if (!p) bad++; console.log(`  ${p ? 'ok  ' : 'FAIL'}  ${w}${d ? '  ->  ' + d : ''}`) }

for (const seed of [7, 11, 23]) {
  const restore = seedRandom(seed)
  const r = simulateMatch(side('H', 74, '3-5-2', 'attacking', 3), side('A', 71, '4-4-2', 'counter'),
    { backgroundFootball: true })
  restore()
  const evs = (r.events as MatchEvent[]).slice().sort((a, b) => a.minute - b.minute)
  console.log(`\nseed ${seed}: ${r.homeScore}-${r.awayScore}`)

  // 1. the minute after a goal is never filled
  let filledAfterGoal = 0
  for (let i = 0; i < evs.length - 1; i++) {
    if (!['goal', 'own_goal', 'penalty_goal'].includes(evs[i].type)) continue
    for (let j = i + 1; j < evs.length && evs[j].minute <= evs[i].minute + 1; j++) {
      if (evs[j].filler) filledAfterGoal++
    }
  }
  ok('no background football in the minute after a goal', filledAfterGoal === 0, `${filledAfterGoal} found`)

  // 2. the second half kicks off from the centre spot, by the other side
  const ht = evs.findIndex((e) => e.type === 'half_time')
  if (ht < 0) { ok('a half time exists', false); continue }
  const after = evs.slice(ht + 1).find((e) => e.sequence)
  if (!after?.sequence) { ok('the second half has football', false); continue }
  const a0 = after.sequence.actions[0]
  const onBall = a0.kind === 'press' ? a0.to : a0.from
  ok('the second half opens with a restart', a0.kind === 'restart', `opens with ${a0.kind}`)
  ok('from the centre spot', Math.abs(onBall.x - 52.5) < 1.5 && Math.abs(onBall.y - 34) < 1.5,
    `(${onBall.x.toFixed(1)}, ${onBall.y.toFixed(1)})`)
  ok('taken by away, who did not start the first half', a0.side === 'away', `taken by ${a0.side}`)

  // 3. and nothing else moved
  const filler = evs.filter((e) => e.filler).length
  ok('background football still written elsewhere', filler > 20, `${filler} passages`)
}
console.log(bad === 0 ? '\nALL PASSED' : `\n${bad} FAILED`)
process.exitCode = bad === 0 ? 0 : 1
