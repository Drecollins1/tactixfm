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

  // 1. every goal is followed by a kick-off from the centre, by the side
  //    that conceded. Suppressing the minute after a goal was the first
  //    attempt and it REMOVED the kick-off in 10 of 14 cases, so the
  //    kick-off is written against the goal itself now.
  let goals = 0, properKickoffs = 0
  for (let i = 0; i < evs.length; i++) {
    if (!['goal', 'own_goal', 'penalty_goal'].includes(evs[i].type)) continue
    goals++
    const nxt = evs.slice(i + 1).find((e) => e.sequence)
    const a = nxt?.sequence?.actions[0]
    if (!a) continue
    const onBall = a.kind === 'press' || a.kind === 'restart' ? a.to : a.from
    const conceded = evs[i].team === 'home' ? 'away' : 'home'
    if (Math.abs(onBall.x - 52.5) < 2 && Math.abs(onBall.y - 34) < 2 && a.side === conceded) {
      properKickoffs++
    }
  }
  ok('every goal restarts from the centre, conceding side',
    goals > 0 && properKickoffs === goals, `${properKickoffs} of ${goals}`)

  // 2. the second half kicks off from the centre spot, by the other side
  const ht = evs.findIndex((e) => e.type === 'half_time')
  if (ht < 0) { ok('a half time exists', false); continue }
  const after = evs.slice(ht + 1).find((e) => e.sequence)
  if (!after?.sequence) { ok('the second half has football', false); continue }
  const a0 = after.sequence.actions[0]
  // the ball sits at `to` for a press (the man runs at it) and for a
  // restart (the taker walks to it); everything else starts on the ball
  const onBall = a0.kind === 'press' || a0.kind === 'restart' ? a0.to : a0.from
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
