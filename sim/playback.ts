/**
 * Tactix FM — watch the pitch play the account, frame by frame
 *
 * Stage 1 proved the ACCOUNT was coherent. This proves the PICTURE is: it
 * drives lib/pitchPlay.ts -- the same module the production renderer uses,
 * not a copy of it -- through every sequence of a real match at the real
 * cadence, sampling thirty times a second, and measures what a manager
 * would see.
 *
 * Every check here is one of Ola's sentences turned into a number:
 *
 *   "players must not freeze, teleport, form unnatural clusters or
 *    suddenly switch possession without an understandable recovery"
 *   "a goal should only be announced when the ball has crossed the line"
 *   "defenders should close down, track runners, cover space"
 *
 *   npx tsx sim/playback.ts [seed]
 */

import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import { PITCH_X, PITCH_Y } from '../lib/engine/narrative'
import { startPlay, playSequence, step as stepPlay, type Play, type Slot } from '../lib/pitchPlay'
import type { Player, Position, Tactic, Team } from '../lib/engine/types'

/** four real seconds a match minute, exactly as the live match runs */
const SECONDS_PER_MINUTE = 4
const FPS = 30

function side(name: string, rating: number, formation: string, tactic: Tactic, stadium = 1): Team {
  const slots = FORMATION_XI[formation] as Position[]
  const players: Player[] = slots.map((pos, i) => ({
    name: `${name.slice(0, 3)}-${pos}${i}`,
    position: pos,
    rating,
    freshness: 100,
  }))
  return { name, formation, tactic, stadium, players }
}

const lineupOf = (t: Team): Slot[] =>
  t.players.map((p) => ({ name: p.name, position: (p.plays ?? p.position) as string }))

let bad = 0
function say(what: string, ok: boolean, detail = '') {
  if (!ok) bad++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${what}${detail ? '  ->  ' + detail : ''}`)
}

function main() {
  const restore = seedRandom(Number(process.argv[2] ?? 7))
  let result
  const home = side('Northside', 73, '3-5-2', 'attacking', 3)
  const away = side('Rivertown', 64, '4-4-2', 'balanced', 1)
  try {
    result = simulateMatch(home, away)
  } finally {
    restore()
  }

  const play: Play = startPlay(lineupOf(home), lineupOf(away), home.tactic, away.tactic)

  // what we measure
  let frames = 0
  let fastest = 0
  let fastestWho = ''
  let overSpeed = 0
  let teleports = 0
  let worstJump = 0
  let ballJumps = 0
  let worstBallJump = 0
  let frozen = 0
  let stacked = 0
  let closest = Infinity
  let offPitch = 0
  let inBallThird = 0
  let inBallHalf = 0
  let spanX = 0
  let defenderNear = 0
  let goalFlagsEarly = 0
  let goalFlagsTotal = 0

  const narrated = result.events.filter((e) => e.sequence)
  let previous = play.men.map((m) => ({ x: m.x, y: m.y }))
  let lastWasDead = true   // kick-off

  for (const ev of narrated) {
    const seq = ev.sequence!
    /**
     * OPTION A: the window IS the account. Nothing is compressed, so the
     * rate is 1 and every man moves at the speed the account says. This
     * test used to pass a flat four seconds, which forced the renderer to
     * 1.35x and then reported the resulting 14 m/s men as a renderer
     * fault -- it was the test asking for a fast-forward.
     */
    const window = seq.actions.reduce((t, a) => t + a.seconds, 0)
    playSequence(play, seq, window)

    /**
     * A DEAD BALL LEGITIMATELY MOVES. After a goal it goes to the centre
     * circle; after a miss, to the six-yard box; after a corner, to the
     * flag. Those are the laws of the game, not teleports, so the first
     * relocation of a sequence following a dead ball is allowed -- and
     * only that one.
     */
    const afterDeadBall = lastWasDead
    lastWasDead = seq.dead
    let allowedOne = afterDeadBall
    const steps = Math.round(window * FPS)
    for (let f = 0; f < steps; f++) {
      const beforeBall = { ...play.ball }
      stepPlay(play, 1 / FPS)
      frames++

      // --- the ball ----------------------------------------------------
      const bj = Math.hypot(play.ball.x - beforeBall.x, play.ball.y - beforeBall.y)
      // 35 m/s is the hardest strike; at 30 fps that is 1.17 m a frame
      if (bj > 1.5 && allowedOne) { allowedOne = false }
      else if (bj > 1.5) {
        ballJumps++
        worstBallJump = Math.max(worstBallJump, bj)
      }

      // --- the men -----------------------------------------------------
      let still = 0
      for (let i = 0; i < play.men.length; i++) {
        const m = play.men[i]
        const d = Math.hypot(m.x - previous[i].x, m.y - previous[i].y)
        const speed = d * FPS
        if (speed > fastest) {
          fastest = speed
          fastestWho = `${m.name} ${speed.toFixed(1)} m/s`
        }
        if (speed > 11) overSpeed++
        // a man covering more than half a metre in a thirtieth of a second
        // is moving at 15 m/s: that is a teleport, not a sprint
        if (d > 0.5) {
          teleports++
          worstJump = Math.max(worstJump, d)
        }
        if (speed < 0.05) still++
        if (m.x < -0.5 || m.x > PITCH_X + 0.5 || m.y < -0.5 || m.y > PITCH_Y + 0.5) offPitch++
        previous[i] = { x: m.x, y: m.y }
      }
      // a whole side standing dead still is a frozen picture
      if (still >= 20) frozen++

      // --- spacing -------------------------------------------------------
      for (let i = 0; i < play.men.length; i++) {
        for (let j = i + 1; j < play.men.length; j++) {
          const d = Math.hypot(play.men[i].x - play.men[j].x, play.men[i].y - play.men[j].y)
          closest = Math.min(closest, d)
          if (d < 1.2) stacked++
        }
      }

      // --- do they occupy a pitch? ---------------------------------------
      const xs = play.men.filter((m) => m.line > 0).map((m) => m.x)
      spanX += Math.max(...xs) - Math.min(...xs)
      const third = Math.min(2, Math.floor((play.ball.x / PITCH_X) * 3))
      inBallThird +=
        xs.filter((x) => Math.min(2, Math.floor((x / PITCH_X) * 3)) === third).length / xs.length
      const ballLeft = play.ball.x < PITCH_X / 2
      inBallHalf += xs.filter((x) => (x < PITCH_X / 2) === ballLeft).length / xs.length

      // --- is anybody defending? ------------------------------------------
      const defSide = play.holding === 'home' ? 'away' : 'home'
      const near = play.men.filter(
        (m) => m.side === defSide && m.line > 0 &&
          Math.hypot(m.x - play.ball.x, m.y - play.ball.y) < 12,
      ).length
      if (near >= 1) defenderNear++

      // --- the goal flag ---------------------------------------------------
      if (play.scored) {
        goalFlagsTotal++
        const goal = play.holding === 'home' ? PITCH_X : 0
        if (Math.abs(play.ball.x - goal) > 3) goalFlagsEarly++
      }
    }
  }

  const pc = (n: number) => `${((100 * n) / frames).toFixed(1)}%`
  console.log(`THE PITCH PLAYING THE ACCOUNT  (${narrated.length} sequences, ${frames} frames)\n`)
  console.log(`  ${result.homeTeam} ${result.homeScore}-${result.awayScore} ${result.awayTeam}\n`)

  say('no man moves faster than 11 m/s', overSpeed === 0, `fastest ${fastestWho}`)
  say('no man teleports between frames', teleports === 0,
    `${teleports} jumps, worst ${worstJump.toFixed(2)} m in 1/30s`)
  say('the ball never jumps', ballJumps === 0,
    `${ballJumps} jumps, worst ${worstBallJump.toFixed(2)} m in 1/30s`)
  say('the picture is never frozen', frozen === 0, `${pc(frozen)} of frames`)
  say('no two men stand on each other', stacked === 0,
    `${pc(stacked)} of pairs-frames; closest ever ${closest.toFixed(1)} m`)
  say('nobody leaves the pitch', offPitch === 0, `${offPitch}`)
  say('a goal is only flagged with the ball at the line', goalFlagsEarly === 0,
    `${goalFlagsEarly} early of ${goalFlagsTotal}`)

  const thirdPc = (100 * inBallThird) / frames
  const halfPc = (100 * inBallHalf) / frames
  const span = spanX / frames
  say('they occupy a pitch rather than huddling', thirdPc >= 35 && thirdPc <= 58,
    `${thirdPc.toFixed(1)}% in the ball's third (want 35-58)`)
  say('the shape stays connected', halfPc >= 52 && halfPc <= 75,
    `${halfPc.toFixed(1)}% in the ball's half (want 52-75)`)
  say('the outfield shape is spread along the pitch', span >= 45 && span <= 95,
    `${span.toFixed(0)} m end to end (want 45-95)`)
  say('somebody is always defending the ball', defenderNear / frames > 0.8,
    `${pc(defenderNear)} of frames with a defender inside 12 m`)

  console.log(bad === 0 ? '\nALL PASSED' : `\n${bad} FAILED`)
  process.exit(bad === 0 ? 0 : 1)
}
main()
