/**
 * MEASURED, modelling what the browser actually does: exactly ONE live
 * Play at a time, as PitchStage holds in play.current. Repeated so the
 * figure is stable rather than one sample.
 */
import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import { startPlay, playSequence, step as stepPlay, finished, type Play, type Slot } from '../lib/pitchPlay'
import type { Player, Position, Tactic, Team } from '../lib/engine/types'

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
const seqs = (result.events ?? []).filter((e) => (e as { sequence?: unknown }).sequence)
  .map((e) => (e as { sequence?: unknown }).sequence as never)
const H = lineup(home), A = lineup(away)

function pass(seq: never): { ms: number; steps: number } {
  const p: Play = startPlay(H, A, 'attacking', 'counter')
  playSequence(p, seq, 4)
  let g = 0
  const t0 = process.hrtime.bigint()
  while (!finished(p) && g++ < 4000) stepPlay(p, 1 / 120)
  return { ms: Number(process.hrtime.bigint() - t0) / 1e6, steps: g }
}

for (let w = 0; w < 3; w++) for (const s of seqs) pass(s)   // warm the JIT

const all: number[] = []
let steps = 0
for (let round = 0; round < 5; round++) {
  for (const s of seqs) { const r = pass(s); all.push(r.ms); steps += r.steps }
}
all.sort((a, b) => a - b)
const sum = all.reduce((a, b) => a + b, 0)
const per = sum / steps

console.log(`=== ${all.length} cuts measured, one live Play at a time ===`)
console.log(`  step()  ${(per * 1000).toFixed(1)} us   (${Math.round(steps / all.length)} steps in a passage)`)
console.log(`\n  a cut:  median ${all[Math.floor(all.length / 2)].toFixed(0)} ms` +
            `   p90 ${all[Math.floor(all.length * 0.9)].toFixed(0)} ms` +
            `   worst ${all[all.length - 1].toFixed(0)} ms`)
console.log('\n=== one animation frame ===')
for (const [n, label] of [[2, 'steady state, 60fps'], [240, 'catch-up cap (normal)'], [4000, 'cut cap, worst case']] as [number, string][]) {
  const c = per * n
  console.log(`  ${label.padEnd(26)} ${String(n).padStart(4)} steps ${c.toFixed(2).padStart(8)} ms  ${(c / 16.67 * 100).toFixed(0).padStart(5)}% of a frame`)
}
const med = all[Math.floor(all.length / 2)], worst = all[all.length - 1]
console.log('\n=== the 500 ms rejoin threshold ===')
for (const m of [1, 2, 3, 4, 5, 6]) {
  const verdict = med * m > 500 ? 'YES - every cut feeds the next' : worst * m > 500 ? 'on the worst cuts' : 'no'
  console.log(`  x${m} slower:  median cut ${(med * m).toFixed(0).padStart(4)} ms, worst ${(worst * m).toFixed(0).padStart(4)} ms   self-sustaining? ${verdict}`)
}
