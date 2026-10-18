/**
 * Three questions, measured.
 *
 *  1. what is actually happening around 05:47 in the full-match viewer
 *  2. do corner and dead-ball handovers behave
 *  3. the 59.7% stationary ball: football, or animation dead time
 */
import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import { startPlay, playSequence, step, finished, type Play, type Slot } from '../lib/pitchPlay'
import type { Player, Position, Tactic, Team, MatchEvent } from '../lib/engine/types'

const FPS = 20
const SPM = 4

function side(name: string, r: number, f: string, t: Tactic, st = 1): Team {
  const slots = FORMATION_XI[f] as Position[]
  return {
    name, formation: f, tactic: t, stadium: st,
    players: slots.map((pos, i) => ({
      name: `${name}-${pos}${i}`, position: pos, rating: r, freshness: 100,
    } as Player)),
  }
}
const restore = seedRandom(7)
const home = side('Da Newbreed FC', 74, '3-5-2', 'attacking', 3)
const away = side('Jos City', 71, '4-4-2', 'counter')
const result = simulateMatch(home, away)
restore()
const events = (result.events as MatchEvent[]).slice().sort((a, b) => a.minute - b.minute)
const lineup = (t: Team): Slot[] => t.players.map((p) => ({ name: p.name, position: p.position as string }))

// rebuild the same timeline the viewer used
const p: Play = startPlay(lineup(home), lineup(away), home.tactic, away.tactic)
const dt = 1 / FPS
let frame = 0
interface Seg {
  ev: MatchEvent; from: number; to: number; windowS: number
  finishedAt: number | null       // frame the passage ran out, if it did
  stillFrames: number; deadFrames: number; total: number
}
const segs: Seg[] = []

for (let i = 0; i < events.length; i++) {
  const ev = events[i]
  const next = events[i + 1]
  const gap = next ? Math.max(0, next.minute - ev.minute) : 1
  const windowS = Math.max(1, gap * SPM)
  const from = frame
  if (ev.sequence) playSequence(p, ev.sequence as never, windowS)
  let finishedAt: number | null = null
  let still = 0, dead = 0, total = 0
  const n = Math.round(windowS * FPS)
  for (let f = 0; f < n; f++) {
    const b0 = { x: p.ball.x, y: p.ball.y }
    step(p, dt)
    frame++
    total++
    const moved = Math.hypot(p.ball.x - b0.x, p.ball.y - b0.y)
    const over = ev.sequence ? finished(p) : true
    if (finishedAt === null && over && ev.sequence) finishedAt = frame
    if (moved < 0.02) { still++; if (over) dead++ }
  }
  segs.push({ ev, from, to: frame, windowS, finishedAt, stillFrames: still, deadFrames: dead, total })
}

const at = (s: number) => Math.round(s * FPS)
const mmss = (f: number) => {
  const s = f / FPS
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(Math.floor(s % 60)).padStart(2, '0')
}

console.log('=== 1. WHAT IS AT 05:47 ===')
const lo = at(5 * 60 + 44), hi = at(5 * 60 + 54)
for (const s of segs) {
  if (s.to < lo || s.from > hi) continue
  console.log(`  ${mmss(s.from)}-${mmss(s.to)}  ${s.ev.minute}' ${s.ev.type}` +
    `${s.ev.filler ? ' (background)' : ''}  window ${s.windowS}s`)
  if (s.ev.sequence) {
    for (const a of s.ev.sequence.actions) {
      console.log(`       ${a.kind.padEnd(8)} ${a.side}  (${a.from.x.toFixed(1)},${a.from.y.toFixed(1)})` +
        ` -> (${a.to.x.toFixed(1)},${a.to.y.toFixed(1)})  ${a.seconds.toFixed(1)}s`)
    }
    const sq = s.ev.sequence
    console.log(`       ends ball (${sq.ball.x.toFixed(1)},${sq.ball.y.toFixed(1)})` +
      `  ${sq.possession}  ${sq.dead ? 'DEAD' : 'alive'}`)
  }
}

console.log('\n=== 2. CORNERS AND DEAD BALLS ===')
let corners = 0, deadEnds = 0, restartsAfterDead = 0, badRestart = 0
for (let i = 0; i < events.length; i++) {
  const sq = events[i].sequence
  if (!sq) continue
  if (events[i].type === 'corner') corners++
  if (!sq.dead) continue
  deadEnds++
  // the next passage with football must open with a restart
  let j = i + 1
  while (j < events.length && !events[j].sequence) j++
  const nxt = events[j]?.sequence
  if (!nxt) continue
  const a0 = nxt.actions[0]
  if (a0 && a0.kind === 'restart') restartsAfterDead++
  else {
    badRestart++
    console.log(`  ${events[i].minute}' ${events[i].type} ends DEAD but ${events[j].minute}'` +
      ` opens with ${a0?.kind}`)
  }
}
console.log(`  corners ${corners}, passages ending dead ${deadEnds}`)
console.log(`  of those, next passage opens with a restart: ${restartsAfterDead}` +
  (badRestart ? `  (${badRestart} do NOT)` : '  (all of them)'))

console.log('\n=== 3. THE 59.7%: FOOTBALL OR DEAD TIME ===')
const group = (pick: (s: Seg) => boolean, label: string) => {
  let still = 0, dead = 0, total = 0, ran = 0, win = 0
  for (const s of segs) {
    if (!pick(s)) continue
    still += s.stillFrames; dead += s.deadFrames; total += s.total
    win += s.total
    ran += s.finishedAt !== null ? s.finishedAt - s.from : s.total
  }
  if (total === 0) return
  console.log(`  ${label.padEnd(20)} still ${((100 * still) / total).toFixed(1)}%` +
    `   of which AFTER the passage ran out: ${((100 * dead) / total).toFixed(1)}%` +
    `   (ball at feet: ${((100 * (still - dead)) / total).toFixed(1)}%)`)
  console.log(`  ${''.padEnd(20)} the passage filled ${((100 * ran) / win).toFixed(0)}% of its window`)
}
group((s) => !s.ev.filler && Boolean(s.ev.sequence), 'a real passage')
group((s) => Boolean(s.ev.filler), 'background')
group((s) => !s.ev.sequence, 'no football at all')
