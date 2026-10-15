/**
 * A/B: the old catch-up against the new one, on the same match.
 *
 * Drives the REAL account (startPlay / playSequence / step from
 * lib/pitchPlay) through a frame loop that models a browser:
 *
 *   -- simulation work costs real time, measured at 148 us a step
 *      (sim/perf-faithful.ts) and multiplied for a slower device;
 *   -- a frame that blocks pushes the NEXT frame out, which is how a
 *      stutter feeds itself;
 *   -- moments arrive in 2-second batches as the live poll delivers
 *      them, and each poll costs a main-thread stall for the re-render.
 *
 * Only the catch-up arithmetic differs between the arms.
 */
import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import { startPlay, playSequence, step as stepPlay, finished, type Play, type Slot } from '../lib/pitchPlay'
import type { Player, Position, Tactic, Team } from '../lib/engine/types'

const clampN = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const STEP_MS = 0.148
const FRAME_MS = 1000 / 60
const POLL_MS = 2000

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
const seqs = (result.events ?? [])
  .filter((e) => (e as { sequence?: unknown }).sequence)
  .map((e) => (e as { sequence?: unknown }).sequence as never)

const soFarOf = (p: Play) => {
  let t = 0
  for (let i = 0; i < p.at && i < p.actions.length; i++) t += p.actions[i].seconds
  return t + p.t
}

function run(arm: 'old' | 'new', slowdown: number, pollStallMs: number, capMs = 12) {
  const cost = STEP_MS * slowdown
  let wall = 0, last = -FRAME_MS, lastWant = 0
  let longest = 0, over = 0, rendered = 0, worstJump = 0, cuts = 0
  const errs: number[] = []
  let nextPoll = POLL_MS

  for (let i = 0; i < seqs.length; i++) {
    const p: Play = startPlay(H, A, 'attacking', 'counter')
    const span = POLL_MS
    playSequence(p, seqs[i], span / 1000)
    const total = p.actions.reduce((s, a) => s + a.seconds, 0)
    const prevAt = wall
    lastWant = 0
    const end = wall + span

    while (wall < end) {
      const raw = (wall - last) / 1000
      const dt = clampN(raw, 0, 1 / 30)
      const rejoined = arm === 'old' ? raw > 0.5 : raw > 2
      last = wall
      const through = clampN((wall - prevAt) / Math.max(1, span), 0, 1)
      const want = through * total
      const before = { x: p.ball.x, y: p.ball.y }

      let steps = 0
      const behind = want - soFarOf(p)
      if (behind > 0) {
        let guard = 0
        if (arm === 'old') {
          const asked = Math.max(0, want - lastWant)
          if (behind > 2 || rejoined) {
            cuts++
            while (soFarOf(p) < want && !finished(p) && guard++ < 4000) { stepPlay(p, 1 / 120); steps++ }
          } else {
            const until = Math.min(want, soFarOf(p) + Math.max(asked * 1.5, dt))
            while (soFarOf(p) < until && !finished(p) && guard++ < 240) { stepPlay(p, 1 / 120); steps++ }
          }
        } else if (rejoined) {
          cuts++
          while (soFarOf(p) < want && !finished(p) && guard++ < 4000) { stepPlay(p, 1 / 120); steps++ }
        } else {
          const must = Math.min(want, soFarOf(p) + dt)
          const budget = clampN(raw * 500, 4, capMs)
          let spent = 0
          while (soFarOf(p) < want && !finished(p) && guard++ < 4000) {
            stepPlay(p, 1 / 120); steps++; spent += cost
            if (soFarOf(p) >= must && spent >= budget) break
          }
        }
      }
      lastWant = want

      const blockMs = steps * cost
      if (blockMs > longest) longest = blockMs
      if (blockMs > FRAME_MS) over++
      rendered++
      errs.push(Math.abs(want - soFarOf(p)))
      const jump = Math.hypot(p.ball.x - before.x, p.ball.y - before.y)
      if (jump > worstJump) worstJump = jump

      let advance = Math.max(FRAME_MS, blockMs)
      if (wall + advance >= nextPoll) { advance += pollStallMs; nextPoll += POLL_MS }
      wall += advance
    }
  }
  return { longest, over, rendered, errs, worstJump, cuts }
}

const scenarios: [string, number, number][] = [
  ['desktop, no poll stall', 1, 0],
  ['desktop, poll costs 80ms', 1, 80],
  ['phone 2x, poll costs 120ms', 2, 120],
  ['phone 3x, poll costs 150ms', 3, 150],
  ['phone 6x, poll costs 250ms', 6, 250],
]

const pad = (s: string | number, n: number) => String(s).padStart(n)
console.log(`same match (seed 7), ${seqs.length} passages, 60fps target\n`)
console.log('scenario                      arm   longest  frames>16.7ms   sync p50  sync p95  sync worst  frames >0.25s off')
console.log('-'.repeat(116))
for (const [label, slow, stall] of scenarios) {
  for (const arm of ['old', 'new'] as const) {
    const r = run(arm, slow, stall)
    const e = r.errs.slice().sort((x, y) => x - y)
    const q = (f: number) => e[Math.floor(e.length * f)]
    const bad = (e.filter((v) => v > 0.25).length / e.length) * 100
    const pct = ((r.over / r.rendered) * 100).toFixed(1)
    console.log(
      label.padEnd(29) + ' ' + arm.padEnd(4) + ' ' + pad(r.longest.toFixed(0) + 'ms', 8) +
      '  ' + pad(r.over + ' (' + pct + '%)', 13) +
      '   ' + pad(q(0.5).toFixed(2) + 's', 7) + '   ' + pad(q(0.95).toFixed(2) + 's', 7) +
      '   ' + pad(e[e.length - 1].toFixed(2) + 's', 9) + '   ' + pad(bad.toFixed(1) + '%', 14),
    )
  }
  console.log()
}

console.log('\n=== sweeping the budget ceiling, 6x phone / 250ms poll stall ===')
console.log('ceiling   longest   frames>16.7ms   sync p95   sync worst   frames >0.25s off')
for (const cap of [12, 16, 20, 24, 32]) {
  const r = run('new', 6, 250, cap)
  const e = r.errs.slice().sort((x, y) => x - y)
  const bad = (e.filter((v) => v > 0.25).length / e.length) * 100
  console.log(
    pad(cap + 'ms', 7) + '   ' + pad(r.longest.toFixed(0) + 'ms', 7) +
    '   ' + pad(r.over + ' (' + ((r.over / r.rendered) * 100).toFixed(1) + '%)', 13) +
    '   ' + pad(e[Math.floor(e.length * 0.95)].toFixed(2) + 's', 8) +
    '   ' + pad(e[e.length - 1].toFixed(2) + 's', 10) + '   ' + pad(bad.toFixed(1) + '%', 14),
  )
}
