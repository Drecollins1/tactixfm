/**
 * Tactix FM — does playing a man out of position actually cost anything?
 *
 *   npx --yes tsx sim/out-of-position.ts
 *   npx --yes tsx sim/out-of-position.ts --matches=4000 --seed=7
 *
 * Ola, chat 62: "I'm concerned that players may still perform at their full
 * rating when played out of position... does the match engine reduce his
 * effectiveness, or is the penalty only shown in the Squad interface?"
 *
 * This answers it with the real engine. Every side below is the same eleven
 * of identical men; the only difference is where their manager has told them
 * to play. Same seed, same opponent, so any difference in the results is the
 * positional penalty and nothing else.
 *
 * Nothing here changes the game. It measures it.
 */

import { simulateMatch } from '../lib/engine/match-engine'
import { slotFit, onTheDay, freshnessFactor } from '../lib/engine/attributes'
import { generateAtPositions } from '../lib/playerGenerator'
import type { Player, Position, Team } from '../lib/engine/types'
import { arg, seedRandom, num, pct } from './harness'

const MATCHES = arg('matches', 2000)
const SEED = arg('seed', 1)
/** every man the same, so a difference can only come from his position */
const RATING = 80

const ATK: Position[] = ['LW', 'RW', 'ST', 'CF']
const MID: Position[] = ['CDM', 'CM', 'CAM', 'LM', 'RM']
const DEF: Position[] = ['CB', 'LB', 'RB', 'LWB', 'RWB']
const GKP: Position[] = ['GK']

const SHAPE: Position[] = ['GK', 'LB', 'CB', 'CB', 'RB', 'LM', 'CM', 'CM', 'RM', 'ST', 'ST']

/** A side of identical men, each in his own position, fully fresh. */
function eleven(attributes: boolean): Player[] {
  const made = generateAtPositions('Gold', SHAPE as never)
  return made.map((g) => {
    const p: Player = {
      name: g.name,
      position: g.position as Position,
      rating: RATING,
      freshness: 100,
    }
    if (attributes) {
      const a: Record<string, number> = {}
      for (const k of Object.keys(g)) if (typeof g[k as never] === 'number') a[k] = g[k as never]
      p.attributes = a
    }
    return p
  })
}

/** Tell two men to swap the positions they play, leaving the eleven alone. */
function tell(xi: Player[], a: Position, b: Position): Player[] {
  const out = xi.map((p) => ({ ...p }))
  const one = out.find((p) => p.position === a && !p.plays)
  const two = out.find((p) => p.position === b && !p.plays)
  if (!one || !two) throw new Error(`no ${a} or ${b} to swap`)
  one.plays = b
  two.plays = a
  return out
}

const at = (p: Player) => p.plays ?? p.position
/** The engine's own line average, as avgRating computes it. */
function lineAverage(xi: Player[], positions: Position[]): number {
  const inLine = xi.filter((p) => positions.includes(at(p)))
  const pool = inLine.length > 0 ? inLine : xi
  return pool.reduce((s, p) => s + p.rating * onTheDay(p), 0) / pool.length
}

const team = (name: string, players: Player[]): Team =>
  ({ name, formation: '4-4-2', tactic: 'balanced', stadium: 1, morale: 50, players })

interface Totals { gf: number; ga: number; w: number; d: number; l: number }
function play(home: Player[], away: Player[], matches: number, seed: number): Totals {
  const restore = seedRandom(seed)
  const t: Totals = { gf: 0, ga: 0, w: 0, d: 0, l: 0 }
  for (let i = 0; i < matches; i++) {
    const r = simulateMatch(team('Home', home), team('Away', away))
    t.gf += r.homeScore
    t.ga += r.awayScore
    if (r.homeScore > r.awayScore) t.w++
    else if (r.homeScore < r.awayScore) t.l++
    else t.d++
  }
  restore()
  return t
}
const ppm = (t: Totals, n: number) => (t.w * 3 + t.d) / n

// ================================================= 1. what the rule says

console.log('1. THE RULE, from lib/engine/attributes.ts')
console.log('')
console.log('   slotFit(own, played) -- the multiplier on everything a man gives:')
for (const [a, b] of [['CB', 'CB'], ['CB', 'RB'], ['CAM', 'CDM'], ['CB', 'CM'],
  ['CM', 'ST'], ['CB', 'ST'], ['ST', 'CB'], ['GK', 'CB'], ['CB', 'GK']] as [Position, Position][]) {
  console.log(`     ${a.padEnd(4)} playing ${b.padEnd(4)} ${slotFit(a, b).toFixed(2)}x`)
}
console.log('')
console.log('   onTheDay = freshnessFactor(legs) x slotFit(position, plays)')
console.log(`     fully fresh, own position : ${onTheDay({ position: 'CB', freshness: 100 }).toFixed(3)}`)
console.log(`     fully fresh, playing ST   : ${onTheDay({ position: 'CB', plays: 'ST', freshness: 100 }).toFixed(3)}`)
console.log(`     legs at 50, own position  : ${onTheDay({ position: 'CB', freshness: 50 }).toFixed(3)}`)
console.log(`     legs at 50, playing ST    : ${onTheDay({ position: 'CB', plays: 'ST', freshness: 50 }).toFixed(3)}`)
console.log('')
console.log(`   so an ${RATING}-rated centre-back played at striker, fully fresh, is worth`)
console.log(`   ${RATING} x ${freshnessFactor(100).toFixed(2)} x ${slotFit('CB', 'ST').toFixed(2)} = ` +
  `${(RATING * freshnessFactor(100) * slotFit('CB', 'ST')).toFixed(1)} to his side.`)

// ======================================= 2. what it does to a real side

console.log('')
console.log('2. WHAT THAT DOES TO THE SIDE, through the engine\'s own line averages')
console.log('')

const base = eleven(false)
const cases: [string, Player[]][] = [
  ['everyone at home', base],
  ['centre-back and striker swapped', tell(base, 'CB', 'ST')],
  ['centre-back at right-back (same line)', tell(base, 'CB', 'RB')],
  ['left mid and centre mid swapped (same line)', tell(base, 'LM', 'CM')],
  ['keeper and centre-back swapped', tell(base, 'GK', 'CB')],
]

console.log('   side                                          attack  midfield  defence  keeper')
for (const [label, xi] of cases) {
  console.log(
    '   ' + label.padEnd(44) +
    num(lineAverage(xi, ATK)).padStart(6) +
    num(lineAverage(xi, MID)).padStart(10) +
    num(lineAverage(xi, DEF)).padStart(9) +
    num(lineAverage(xi, GKP)).padStart(8),
  )
}

// ============================= 3. and what it does to the actual results

console.log('')
console.log(`3. AND TO THE RESULTS. ${MATCHES} matches of each against the same opponent,`)
console.log('   the same dice, every man rated ' + RATING + ' and fully fresh.')
console.log('')

for (const withAttrs of [false, true]) {
  const home = eleven(withAttrs)
  const away = eleven(withAttrs)
  const control = play(home, away, MATCHES, SEED)
  console.log(`   ${withAttrs ? 'with attributes' : 'without attributes (the plain engine)'}`)
  console.log('   side                                          goals for  against   pts/match   won')
  const show = (label: string, t: Totals) => {
    console.log(
      '     ' + label.padEnd(42) +
      num(t.gf / MATCHES).padStart(7) +
      num(t.ga / MATCHES).padStart(9) +
      num(ppm(t, MATCHES)).padStart(11) +
      pct((t.w / MATCHES) * 100).padStart(8),
    )
  }
  show('everyone at home', control)
  for (const [label, swapWith] of [
    ['centre-back and striker swapped', ['CB', 'ST']],
    ['centre-back at right-back (same line)', ['CB', 'RB']],
    ['left mid and centre mid swapped (same line)', ['LM', 'CM']],
    ['keeper and centre-back swapped', ['GK', 'CB']],
  ] as [string, [Position, Position]][]) {
    show(label, play(tell(home, swapWith[0], swapWith[1]), away, MATCHES, SEED))
  }
  console.log('')
}

// ===================================== 4. is a same-line move really free?

console.log('4. IS A MOVE INSIDE A LINE REALLY FREE?')
console.log('')
const home = eleven(true)
const away = eleven(true)
const scores = (xi: Player[]) => {
  const restore = seedRandom(SEED)
  const out: string[] = []
  for (let i = 0; i < 400; i++) {
    const r = simulateMatch(team('Home', xi), team('Away', away))
    out.push(`${r.homeScore}-${r.awayScore}`)
  }
  restore()
  return out.join(',')
}
const control = scores(home)
for (const [a, b] of [['CB', 'RB'], ['LM', 'CM'], ['ST', 'ST']] as [Position, Position][]) {
  let same: boolean
  try { same = scores(tell(home, a, b)) === control } catch { continue }
  console.log(`   ${a} and ${b} swapped: 400 matches ${same ? 'IDENTICAL to the control' : 'DIFFERENT'}`)
}
const across = scores(tell(home, 'CB', 'ST'))
console.log(`   CB and ST swapped: 400 matches ${across === control ? 'IDENTICAL' : 'DIFFERENT from the control'}`)
