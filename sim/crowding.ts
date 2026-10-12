import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import { PITCH_X } from '../lib/engine/narrative'
import { startPlay, playSequence, step as stepPlay, type Play, type Slot } from '../lib/pitchPlay'
import type { Player, Position, Tactic, Team } from '../lib/engine/types'
const FPS = 30
function side(name: string, r: number, f: string, t: Tactic, st = 1): Team {
  const slots = FORMATION_XI[f] as Position[]
  return { name, formation: f, tactic: t, stadium: st,
    players: slots.map((pos, i) => ({ name: `${name}-${pos}${i}`, position: pos, rating: r, freshness: 100 } as Player)) }
}
const lineup = (t: Team): Slot[] => t.players.map((p) => ({ name: p.name, position: p.position as string }))
const restore = seedRandom(7)
const home = side('H', 74, '3-5-2', 'attacking', 3)
const away = side('A', 71, '4-5-1', 'counter')
const r = simulateMatch(home, away)
restore()
const play: Play = startPlay(lineup(home), lineup(away), home.tactic, away.tactic)

/**
 * WHAT A CLUMP ACTUALLY IS. "No two men inside 1.2 m" passed while six
 * men stood in a huddle eight metres across, because nobody was
 * TOUCHING. The eye does not count pairs; it sees a cluster. So: the
 * largest group of men who are all within 10 m of at least one other in
 * the group -- a blob -- and how often one gets large.
 */
function biggestBlob(pts: { x: number; y: number }[], within = 10) {
  const seen = new Set<number>()
  let best = 0
  for (let i = 0; i < pts.length; i++) {
    if (seen.has(i)) continue
    const stack = [i]; seen.add(i); let n = 0
    while (stack.length) {
      const k = stack.pop()!; n++
      for (let j = 0; j < pts.length; j++) {
        if (seen.has(j)) continue
        if (Math.hypot(pts[k].x - pts[j].x, pts[k].y - pts[j].y) <= within) { seen.add(j); stack.push(j) }
      }
    }
    best = Math.max(best, n)
  }
  return best
}

let frames = 0, sumBlob = 0, maxBlob = 0, bigFrames = 0
let inThird = 0, thirdFrames = 0
for (const ev of r.events) {
  if (!ev.sequence) continue
  const seq = ev.sequence
  const total = seq.actions.reduce((s, a) => s + a.seconds, 0)
  playSequence(play, seq, total)
  for (let f = 0; f < Math.round(total * FPS); f++) {
    stepPlay(play, 1 / FPS)
    if (f % 5 !== 0) continue
    frames++
    const blob = biggestBlob(play.men)
    sumBlob += blob; maxBlob = Math.max(maxBlob, blob)
    if (blob >= 8) bigFrames++
    // and specifically: how many men are in the attacking third?
    const h = play.holding
    const third = play.men.filter((m) =>
      (h === 'home' ? m.x : PITCH_X - m.x) > PITCH_X * 0.667).length
    inThird += third; thirdFrames++
  }
}
let nn = 0, nnN = 0, spanX = 0, spanY = 0
for (let i = 0; i < 1; i++) {}
console.log('=== CROWDING, WHICH THE PAIRWISE CHECK COULD NOT SEE ===')
console.log(`  biggest huddle, mean       ${(sumBlob / frames).toFixed(1)} men   (a real side: 4-7)`)
console.log(`  biggest huddle, worst      ${maxBlob} men`)
console.log(`  frames with 8 or more      ${((100 * bigFrames) / frames).toFixed(1)}%`)
console.log(`  men in the attacking third ${(inThird / thirdFrames).toFixed(1)}   (a real side: 5-9 of 22)`)
