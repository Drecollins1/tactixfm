import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import type { Player, Position, Tactic, Team } from '../lib/engine/types'

/** the kinds PitchStage captions */
const TAG: Record<string, string> = {
  goal: 'GOAL', save: 'SAVE', block: 'BLOCKED', offside: 'OFFSIDE',
  foul: 'FOUL', wide: 'WIDE', shot: 'SHOT', header: 'HEADER',
  recover: 'WON IT', clear: 'CLEARED',
}
const SHOWN = 1.2

/** what the shipped formula does */
const oldVisible = (secs: number) => {
  let last = 0
  for (let t = 0; t <= secs + 2; t += 1 / 30) {
    const since = Math.max(0, t - Math.max(0, secs - SHOWN))
    const fade = since < SHOWN ? 1 : Math.max(0, 1 - (since - SHOWN) * 3)
    if (fade > 0.02) last = t
  }
  return last
}
/** what it should do: from the moment it happens, and gone */
const newVisible = (secs: number) => {
  let last = 0
  for (let t = 0; t <= secs + 2; t += 1 / 30) {
    const fade = t < SHOWN ? 1 : Math.max(0, 1 - (t - SHOWN) * 3)
    if (fade > 0.02) last = t
  }
  return Math.min(last, secs + 0.4)
}

function side(name: string, r: number, f: string, t: Tactic, st = 1): Team {
  const slots = FORMATION_XI[f] as Position[]
  return { name, formation: f, tactic: t, stadium: st,
    players: slots.map((pos, i) => ({ name: `${name}-${pos}${i}`, position: pos, rating: r, freshness: 100 } as Player)) }
}
const restore = seedRandom(7)
const r = simulateMatch(side('H', 74, '3-5-2', 'attacking', 3), side('A', 71, '4-5-1', 'counter'))
restore()

let n = 0, oldSum = 0, newSum = 0, oldWorst = 0
const longOnes: string[] = []
for (const ev of r.events) {
  if (!ev.sequence) continue
  for (const a of ev.sequence.actions) {
    const word = TAG[a.kind]
    if (!word) continue
    n++
    const o = oldVisible(a.seconds)
    oldSum += o; newSum += newVisible(a.seconds); oldWorst = Math.max(oldWorst, o)
    if (o > 3 && longOnes.length < 6) longOnes.push(`${ev.minute}' ${word} ${a.actor} action ${a.seconds.toFixed(1)}s -> on screen ${o.toFixed(1)}s`)
  }
}
console.log('=== HOW LONG A LABEL IS ON SCREEN ===')
console.log(`  labels in the match     ${n}`)
console.log(`  shipped formula, mean   ${(oldSum / n).toFixed(1)} s   worst ${oldWorst.toFixed(1)} s`)
console.log(`  corrected formula, mean ${(newSum / n).toFixed(1)} s`)
console.log('\n  the long ones:')
for (const l of longOnes) console.log('   ', l)
