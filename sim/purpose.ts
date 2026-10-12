import './env'
import { buildReplay, lineupOf } from '../lib/replayMatch'
import { startPlay, playSequence, step as stepPlay, type Play, type PlayMan } from '../lib/pitchPlay'

/**
 * Ola: "A compact defensive block can legitimately contain many players
 * close together. The problem is when several players unnecessarily
 * converge on the same point."
 *
 * The crowding count cannot tell those apart, and went UP when marking
 * was added -- correctly, because marking brings men close to men. So
 * this asks the question that actually matters: when a man is near a
 * TEAM-MATE, has he got a reason to be there?
 *
 * A reason is: he is on the ball or about to be, he has an opponent to
 * answer for, or he is holding the defensive line. A man close to a
 * team-mate with none of those is the clump Ola keeps seeing.
 */
const FPS = 30
const m = buildReplay(Number(process.argv[2] ?? 7))
const play: Play = startPlay(lineupOf(m.home), lineupOf(m.away), m.home.tactic!, m.away.tactic!)

let samples = 0, nearMate = 0, purposeless = 0
let marking = 0, onBall = 0, lineHolding = 0

for (const b of m.beats) {
  const seq = b.ev.sequence!
  const total = seq.actions.reduce((s, a) => s + a.seconds, 0)
  playSequence(play, seq, total)
  for (let f = 0; f < Math.round(total * FPS); f++) {
    stepPlay(play, 1 / FPS)
    if (f % 5 !== 0) continue
    const act = play.actions[Math.min(play.at, play.actions.length - 1)]
    const named = new Set([act?.actor, act?.target].filter(Boolean) as string[])
    for (const p of play.men as PlayMan[]) {
      if (p.role === 'gk') continue
      samples++
      const mate = play.men.some(
        (o) => o !== p && o.side === p.side && Math.hypot(o.x - p.x, o.y - p.y) < 6,
      )
      if (!mate) continue
      nearMate++
      const foe = play.men.some(
        (o) => o.side !== p.side && o.role !== 'gk' && Math.hypot(o.x - p.x, o.y - p.y) < 7,
      )
      const ball = Math.hypot(p.x - play.ball.x, p.y - play.ball.y) < 6
      const deep = (p.role === 'cb' || p.role === 'wb')
      if (foe) marking++
      else if (ball || named.has(p.name)) onBall++
      else if (deep) lineHolding++
      else purposeless++
    }
  }
}

const pc = (n: number) => `${((100 * n) / samples).toFixed(1)}%`
console.log('=== IS BEING CLOSE TO A TEAM-MATE EXPLAINED? ===')
console.log(`  within 6 m of a team-mate      ${pc(nearMate)} of player-frames`)
console.log(`    ...with an opponent to answer for  ${pc(marking)}`)
console.log(`    ...on or near the ball             ${pc(onBall)}`)
console.log(`    ...holding the defensive line      ${pc(lineHolding)}`)
console.log(`    ...for no reason at all            ${pc(purposeless)}   <- the clump`)
