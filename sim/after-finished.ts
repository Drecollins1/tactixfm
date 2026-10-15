/**
 * DOES step() STILL MOVE ANYBODY ONCE finished() IS TRUE?
 *
 * The proposed fix is to keep stepping the play after a passage ends, so
 * the men settle instead of standing frozen. That is worth nothing if
 * step() is itself inert once the account runs out. Measured before the
 * change is written, because if the answer is no the fix is different.
 *
 * Also checks the two things that must NOT happen: the ball must stay
 * where the passage left it, and nobody may teleport.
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
const H = lineup(home), A = lineup(away)
const seqs = (result.events ?? []).filter((e) => (e as { sequence?: unknown }).sequence)
  .map((e) => (e as { sequence?: unknown }).sequence as never)

const snap = (p: Play) => p.men.map((m) => ({ x: m.x, y: m.y }))
const moved = (a: { x: number; y: number }[], b: { x: number; y: number }[]) => {
  let total = 0, worst = 0, movers = 0
  for (let i = 0; i < a.length; i++) {
    const d = Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y)
    total += d; if (d > worst) worst = d; if (d > 0.01) movers++
  }
  return { total, worst, movers }
}

const DT = 1 / 60
const SECONDS = 2            // the length of a real freeze, from the video
let anyMovement = 0, ballMoved = 0
const perPassage: number[] = []
const worstStep: number[] = []

for (const s of seqs) {
  const p: Play = startPlay(H, A, 'attacking', 'counter')
  playSequence(p, s, 2)
  let g = 0
  while (!finished(p) && g++ < 4000) stepPlay(p, 1 / 120)
  if (!finished(p)) continue                       // never reached the end

  const ball0 = { x: p.ball.x, y: p.ball.y }
  const at0 = snap(p)
  let biggestStep = 0
  for (let f = 0; f < SECONDS * 60; f++) {
    const before = snap(p)
    stepPlay(p, DT)                                 // the proposed settling step
    const d = moved(before, snap(p))
    if (d.worst > biggestStep) biggestStep = d.worst
  }
  const end = moved(at0, snap(p))
  perPassage.push(end.total)
  worstStep.push(biggestStep)
  if (end.total > 0.1) anyMovement++
  if (Math.hypot(p.ball.x - ball0.x, p.ball.y - ball0.y) > 0.01) ballMoved++
}

const q = (a: number[], f: number) => { const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * f))] ?? NaN }
console.log(`passages that reached their end: ${perPassage.length}\n`)
console.log('=== does anything move in the 2 seconds after the account runs out? ===')
console.log(`  passages where the men moved at all   ${anyMovement} of ${perPassage.length}`)
console.log(`  total distance moved by the 22 men    median ${q(perPassage, 0.5).toFixed(2)} m` +
            `   p90 ${q(perPassage, 0.9).toFixed(2)} m   worst ${q(perPassage, 1).toFixed(2)} m`)
console.log('\n=== and is it SETTLING, not teleporting? ===')
console.log(`  biggest single-frame move by any man  median ${q(worstStep, 0.5).toFixed(3)} m` +
            `   worst ${q(worstStep, 1).toFixed(3)} m`)
console.log(`  (a man at top speed covers ${(8.2 / 60).toFixed(3)} m in one 60fps frame)`)
console.log('\n=== and does the ball stay put? ===')
console.log(`  passages where the ball moved         ${ballMoved} of ${perPassage.length}`)
