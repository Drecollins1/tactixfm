/**
 * HOW MUCH MAIN-THREAD STALL CAN STAGE 2 ABSORB?
 *
 * The question is not "are 50 useState hooks slow" -- that is a guess.
 * The question is what a stall of any size, from any cause, does to the
 * pitch. So: sweep the stall from zero upwards and find where smoothness
 * or sync actually breaks, for the code in production today and for the
 * proposed change. Whatever the real render costs, this says what it is
 * allowed to cost.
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

function run(arm: 'old' | 'new', slowdown: number, stallMs: number) {
  const cost = STEP_MS * slowdown
  let wall = 0, last = -FRAME_MS, lastWant = 0
  let longest = 0, over = 0, rendered = 0
  const errs: number[] = []
  let nextPoll = POLL_MS
  for (let i = 0; i < seqs.length; i++) {
    const p: Play = startPlay(H, A, 'attacking', 'counter')
    playSequence(p, seqs[i], POLL_MS / 1000)
    const total = p.actions.reduce((s, a) => s + a.seconds, 0)
    const prevAt = wall; lastWant = 0
    const end = wall + POLL_MS
    while (wall < end) {
      const raw = (wall - last) / 1000
      const dt = clampN(raw, 0, 1 / 30)
      const rejoined = arm === 'old' ? raw > 0.5 : raw > 2
      last = wall
      const through = clampN((wall - prevAt) / POLL_MS, 0, 1)
      const want = through * total
      let steps = 0, guard = 0
      if (want - soFarOf(p) > 0) {
        if (arm === 'old') {
          const asked = Math.max(0, want - lastWant)
          if (want - soFarOf(p) > 2 || rejoined) {
            while (soFarOf(p) < want && !finished(p) && guard++ < 4000) { stepPlay(p, 1 / 120); steps++ }
          } else {
            const until = Math.min(want, soFarOf(p) + Math.max(asked * 1.5, dt))
            while (soFarOf(p) < until && !finished(p) && guard++ < 240) { stepPlay(p, 1 / 120); steps++ }
          }
        } else if (rejoined) {
          while (soFarOf(p) < want && !finished(p) && guard++ < 4000) { stepPlay(p, 1 / 120); steps++ }
        } else {
          const must = Math.min(want, soFarOf(p) + dt)
          const budget = clampN(raw * 500, 4, 12)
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
      let advance = Math.max(FRAME_MS, blockMs)
      if (wall + advance >= nextPoll) { advance += stallMs; nextPoll += POLL_MS }
      wall += advance
    }
  }
  const e = errs.sort((a, b) => a - b)
  return {
    longest,
    overPct: (over / rendered) * 100,
    desyncPct: (e.filter((v) => v > 0.25).length / e.length) * 100,
    worstSync: e[e.length - 1],
  }
}

const pad = (s: string | number, n: number) => String(s).padStart(n)
for (const slow of [1, 3, 6]) {
  console.log(`\n=== device ${slow}x slower than this desktop ===`)
  console.log('  stall    arm   longest   frames>16.7ms   frames >0.25s off   worst sync')
  for (const stall of [0, 25, 50, 100, 150, 200, 300]) {
    for (const arm of ['old', 'new'] as const) {
      const r = run(arm, slow, stall)
      console.log(
        '  ' + pad(stall + 'ms', 6) + '  ' + arm.padEnd(4) + ' ' + pad(r.longest.toFixed(0) + 'ms', 8) +
        '   ' + pad(r.overPct.toFixed(1) + '%', 13) + '   ' + pad(r.desyncPct.toFixed(1) + '%', 17) +
        '   ' + pad(r.worstSync.toFixed(2) + 's', 10))
    }
  }
}
