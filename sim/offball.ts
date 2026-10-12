import './env'
import { buildReplay, lineupOf } from '../lib/replayMatch'
import { startPlay, playSequence, step as stepPlay, type Play, type PlayMan } from '../lib/pitchPlay'

/**
 * Ola, item 1: "inspect ... whether the player is deliberately holding
 * position or has simply exhausted the available movement instructions."
 *
 * That is the question, so this measures it directly. For every man, in
 * every frame: is he NAMED in the action being played, how often does
 * his target move, and is he standing on it with nothing left to do?
 */
const FPS = 30
const m = buildReplay(Number(process.argv[2] ?? 7))
const play: Play = startPlay(lineupOf(m.home), lineupOf(m.away), m.home.tactic!, m.away.tactic!)

let frames = 0
let namedSum = 0, idleSum = 0, targetMoves = 0, samples = 0
let idleNearBall = 0, idleFarOff = 0
const lastGo = new Map<string, { x: number; y: number }>()
const idleRuns = new Map<string, number>()
let longestIdle = 0, longestWho = ''

for (const b of m.beats) {
  const seq = b.ev.sequence!
  const total = seq.actions.reduce((s, a) => s + a.seconds, 0)
  playSequence(play, seq, total)
  for (let f = 0; f < Math.round(total * FPS); f++) {
    stepPlay(play, 1 / FPS)
    frames++
    const act = play.actions[Math.min(play.at, play.actions.length - 1)]
    const named = new Set([act?.actor, act?.target].filter(Boolean) as string[])
    namedSum += named.size
    for (const p of play.men as PlayMan[]) {
      samples++
      const prev = lastGo.get(p.name)
      if (prev && Math.hypot(p.goX - prev.x, p.goY - prev.y) > 0.5) targetMoves++
      lastGo.set(p.name, { x: p.goX, y: p.goY })
      const arrived = Math.hypot(p.goX - p.x, p.goY - p.y) < 1.5
      const still = p.speed < 0.6
      if (arrived && still && !named.has(p.name)) {
        const ballNear = Math.hypot(p.x - play.ball.x, p.y - play.ball.y) < 25
        if (ballNear) idleNearBall++
        else idleFarOff++
        idleSum++
        const run = (idleRuns.get(p.name) ?? 0) + 1 / FPS
        idleRuns.set(p.name, run)
        if (run > longestIdle) { longestIdle = run; longestWho = p.name }
      } else idleRuns.set(p.name, 0)
    }
  }
}

/**
 * Ola: "Do not set a target of zero stationary players. Measure whether
 * stationary behaviour is appropriate for the football situation."
 *
 * So standing still is split in two: a man holding a sensible position
 * while the ball is nowhere near him and nothing is being asked of him,
 * which is football -- and a man standing while the ball is close or
 * his man is moving, which is not.
 */
console.log('=== WHO IS ACTUALLY MAKING A DECISION? ===')
console.log(`  men named in the action being played   ${(namedSum / frames).toFixed(1)} of 22`)
console.log(`  everyone else                          ${(22 - namedSum / frames).toFixed(1)} of 22`)
console.log()
console.log('=== AND WHAT ARE THE OTHERS DOING? ===')
console.log(`  frames a man is stood on his target    ${((100 * idleSum) / samples).toFixed(1)}%`)
console.log(`  his target moves at all                ${((100 * targetMoves) / samples).toFixed(1)}% of frames`)
console.log(`  longest unbroken stand                 ${longestIdle.toFixed(1)} s  (${longestWho})`)
console.log()
console.log('=== IS THE STANDING APPROPRIATE? ===')
console.log(`  stood still with the ball within 25 m  ${((100 * idleNearBall) / samples).toFixed(1)}%  <- the bad kind`)
console.log(`  stood still with the ball far away     ${((100 * idleFarOff) / samples).toFixed(1)}%  <- football`)
