/**
 * A WHOLE MATCH, end to end, with the filler in it.
 *
 * Plays every passage the engine wrote -- real and idle -- over the
 * window it would actually get: one match minute is four real seconds.
 * Records positions so a browser can play the six minutes back.
 */
import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import { startPlay, playSequence, step, type Play, type Slot } from '../lib/pitchPlay'
import type { Player, Position, Tactic, Team, MatchEvent } from '../lib/engine/types'
import { writeFileSync } from 'node:fs'

const FPS = 20
const SECONDS_PER_MINUTE = 4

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
const lineup = (t: Team): Slot[] =>
  t.players.map((p) => ({ name: p.name, position: p.position as string }))

const p: Play = startPlay(lineup(home), lineup(away), home.tactic, away.tactic)
const frames: number[][] = []
const marks: { at: number; minute: number; label: string; filler: boolean }[] = []
const dt = 1 / FPS

const snap = () => frames.push(
  p.men.flatMap((m) => [Math.round(m.x * 10) / 10, Math.round(m.y * 10) / 10])
    .concat([Math.round(p.ball.x * 10) / 10, Math.round(p.ball.y * 10) / 10]))

for (let i = 0; i < events.length; i++) {
  const ev = events[i]
  const next = events[i + 1]
  const gap = next ? Math.max(0, next.minute - ev.minute) : 1
  const windowS = Math.max(1, gap * SECONDS_PER_MINUTE)

  marks.push({
    at: frames.length,
    minute: ev.minute,
    label: ev.filler ? 'background play' : ev.type.replace(/_/g, ' '),
    filler: Boolean(ev.filler),
  })

  if (ev.sequence) playSequence(p, ev.sequence as never, windowS)
  for (let f = 0; f < Math.round(windowS * FPS); f++) { step(p, dt); snap() }
}

// how much of the match has a moving ball, and how much is captioned
let stillBall = 0
for (let i = 1; i < frames.length; i++) {
  if (Math.hypot(frames[i][44] - frames[i - 1][44], frames[i][45] - frames[i - 1][45]) < 0.02) stillBall++
}

// where the stillness sits: a ball at a man's feet is football, a ball
// alone in an empty window is the thing we are trying to kill
const kinds = new Map<string, { still: number; total: number }>()
for (let s = 0; s < marks.length; s++) {
  const from = marks[s].at
  const to = s + 1 < marks.length ? marks[s + 1].at : frames.length
  const ev = events[s]
  const key = ev.filler ? 'background' : ev.sequence ? 'a real passage' : 'no football at all'
  const acc = kinds.get(key) ?? { still: 0, total: 0 }
  for (let i = Math.max(1, from); i < to; i++) {
    acc.total++
    if (Math.hypot(frames[i][44] - frames[i - 1][44], frames[i][45] - frames[i - 1][45]) < 0.02) acc.still++
  }
  kinds.set(key, acc)
}
console.log('\nwhere the ball sits still:')
for (const [k, v] of kinds) {
  console.log(`  ${k.padEnd(20)} ${((100 * v.still) / v.total).toFixed(1)}% of ${(v.total / FPS).toFixed(0)}s`)
}
console.log()
const real = events.filter((e) => !e.filler).length
const fill = events.filter((e) => e.filler).length
console.log(`${events.length} moments (${real} real, ${fill} background) over ${(frames.length / FPS).toFixed(0)}s`)
console.log(`frames with the ball not moving: ${((100 * stillBall) / frames.length).toFixed(1)}%`)
console.log(`captioned moments: ${real} of ${events.length}  (background is silent)`)

writeFileSync('match-data.json', JSON.stringify({ frames, marks, fps: FPS }))
console.log('wrote match-data.json')
