/**
 * BEFORE AND AFTER, against the conditions the recording showed.
 *
 * The video of the live match measured roughly two seconds of football
 * then roughly two seconds of a perfectly still pitch, repeating, at a
 * flawless 60fps. That happens because a passage is given a window
 * (nextAt - prevAt) shorter than the gap until the next moment arrives:
 * it reaches its end, finishedPlay() goes true, and nothing steps it
 * again until a new key turns up.
 *
 * This replays the renderer's own arithmetic both ways and counts FROZEN
 * frames -- frames in which not one of the 22 men moved -- which is what
 * the frame-differencing of the video counted.
 */
import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import { startPlay, playSequence, step as stepPlay, finished, type Play, type Slot } from '../lib/pitchPlay'
import type { Player, Position, Tactic, Team } from '../lib/engine/types'

const clampN = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const FRAME = 1000 / 60

function side(name: string, r: number, f: string, t: Tactic, st = 1): Team {
  const slots = FORMATION_XI[f] as Position[]
  return { name, formation: f, tactic: t, stadium: st,
    players: slots.map((pos, i) => ({ name: `${name}-${pos}${i}`, position: pos, rating: r, freshness: 100 } as Player)) }
}
const lineup = (t: Team): Slot[] => t.players.map((p) => ({ name: p.name, position: p.position as string }))
const restore = seedRandom(7)
const home = side('H', 74, '3-5-2', 'attacking', 3)
const away = side('A', 71, '4-5-1', 'counter')
const result = simulateMatch(home, away)
restore()
const H = lineup(home), A = lineup(away)
const seqs = (result.events ?? []).filter((e) => (e as { sequence?: unknown }).sequence)
  .map((e) => (e as { sequence?: unknown }).sequence as never)

const soFarOf = (p: Play) => {
  let t = 0
  for (let i = 0; i < p.at && i < p.actions.length; i++) t += p.actions[i].seconds
  return t + p.t
}
const snap = (p: Play) => p.men.map((m) => [m.x, m.y] as [number, number])
const movedBy = (a: [number, number][], b: [number, number][]) => {
  let s = 0
  for (let i = 0; i < a.length; i++) s += Math.hypot(a[i][0] - b[i][0], a[i][1] - b[i][1])
  return s
}

/** arrivalMs: how often a new moment turns up. spanMs: the window it is given. */
function run(settle: boolean, arrivalMs: number, spanMs: number) {
  let frozen = 0, frames = 0, ballJump = 0, worstSync = 0
  const timeline: string[] = []
  let runLen = 0, longestFreeze = 0

  for (const seq of seqs) {
    const p: Play = startPlay(H, A, 'attacking', 'counter')
    playSequence(p, seq, spanMs / 1000)
    const total = p.actions.reduce((s, a) => s + a.seconds, 0)
    let t = 0
    const ball0 = { x: p.ball.x, y: p.ball.y }
    while (t < arrivalMs) {
      const dt = FRAME / 1000
      const before = snap(p)
      const bb = { x: p.ball.x, y: p.ball.y }
      const through = clampN(t / spanMs, 0, 1)
      const want = through * total
      if (finished(p)) {
        if (settle) stepPlay(p, dt)                 // THE CHANGE
      } else {
        const behind = want - soFarOf(p)
        if (behind > 0) {
          let guard = 0
          const until = Math.min(want, soFarOf(p) + Math.max((want - soFarOf(p)) * 1.5, dt))
          while (soFarOf(p) < until && !finished(p) && guard++ < 240) stepPlay(p, 1 / 120)
        }
      }
      const d = movedBy(before, snap(p))
      const j = Math.hypot(p.ball.x - bb.x, p.ball.y - bb.y)
      if (j > ballJump) ballJump = j
      const err = Math.abs(want - soFarOf(p))
      if (!finished(p) && err > worstSync) worstSync = err
      frames++
      if (d < 0.01) { frozen++; runLen++ } else { if (runLen > longestFreeze) longestFreeze = runLen; runLen = 0 }
      if (timeline.length < 180) timeline.push(d < 0.01 ? '.' : d < 1 ? '-' : '+')
      t += FRAME
    }
    if (runLen > longestFreeze) longestFreeze = runLen
    runLen = 0
    void ball0
  }
  return {
    frozenPct: (frozen / frames) * 100,
    longestFreezeMs: longestFreeze * FRAME,
    ballJump, worstSync,
    timeline: timeline.join(''),
  }
}

const show = (label: string, r: ReturnType<typeof run>) => {
  console.log(`  ${label.padEnd(10)} frozen ${r.frozenPct.toFixed(1).padStart(5)}%` +
    `   longest freeze ${r.longestFreezeMs.toFixed(0).padStart(5)} ms` +
    `   ball jump ${r.ballJump.toFixed(3)} m   worst sync ${r.worstSync.toFixed(2)}s`)
}

for (const [arrival, span] of [[4000, 2000], [4000, 4000], [2000, 1000], [6000, 2000]] as [number, number][]) {
  console.log(`\n=== a moment every ${arrival}ms, given a ${span}ms window ===`)
  const before = run(false, arrival, span)
  const after = run(true, arrival, span)
  show('before', before)
  show('after', after)
  console.log(`  first 3 seconds, before:  |${before.timeline.slice(0, 180)}|`)
  console.log(`  first 3 seconds, after:   |${after.timeline.slice(0, 180)}|`)
}
console.log('\nlegend: . not one man moved   - small movement   + football')
