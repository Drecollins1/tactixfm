/**
 * Tactix FM — what the normalisation change is worth, before and after.
 *
 *   npx --yes tsx sim/position-norm.ts
 *   TACTIX_POSITION_NORM=played npx --yes tsx sim/position-norm.ts
 *
 * Chat 62 found that slotFit charges a man for crossing a line and the
 * quality edges then hand most of it back, because a man's attributes are
 * marked against HIS OWN archetype. A centre-back sent up front is graded
 * as a perfectly good centre-back, so he looks like an ordinary forward
 * instead of a poor one. 0.30 points a match became 0.06 once attributes
 * were involved, and every live player has attributes.
 *
 * The proposed correction marks him against the job he has been given when
 * that job is in a different line, and leaves same-line moves exactly as
 * they are. This script measures both, with realistic squads at their own
 * ratings rather than a side of identical eighties.
 *
 * Run it twice -- once plain, once with TACTIX_POSITION_NORM=played -- and
 * compare. Nothing here is live: the switch is off unless set.
 */

import { simulateMatch } from '../lib/engine/match-engine'
import { onTheDay, teamQuality, qualityBaseline, QUALITIES } from '../lib/engine/attributes'
import { generateAtPositions } from '../lib/playerGenerator'
import type { Player, Position, Team } from '../lib/engine/types'
import { arg, seedRandom, num, pct } from './harness'

const MATCHES = arg('matches', 3000)
const ON = process.env.TACTIX_POSITION_NORM === 'played'

const ATK: Position[] = ['LW', 'RW', 'ST', 'CF']
const MID: Position[] = ['CDM', 'CM', 'CAM', 'LM', 'RM']
const DEF: Position[] = ['CB', 'LB', 'RB', 'LWB', 'RWB']
const SHAPE: Position[] = ['GK', 'LB', 'CB', 'CB', 'RB', 'LM', 'CM', 'CM', 'RM', 'ST', 'ST']

/** Real generated players at their own ratings, fully attributed and fresh. */
function eleven(seed: number): Player[] {
  const restore = seedRandom(seed)
  const made = generateAtPositions('Gold', SHAPE as never)
  restore()
  return made.map((g) => {
    const a: Record<string, number> = {}
    for (const k of Object.keys(g)) if (typeof g[k as never] === 'number') a[k] = g[k as never]
    return {
      name: g.name,
      position: g.position as Position,
      rating: g.overall_rating,
      profile: g.profile,
      freshness: 100,
      attributes: a,
    } as Player
  })
}

function tell(xi: Player[], a: Position, b: Position): Player[] {
  const out = xi.map((p) => ({ ...p }))
  const one = out.find((p) => p.position === a && !p.plays)
  const two = out.find((p) => p.position === b && !p.plays)
  if (!one || !two) throw new Error(`no ${a}/${b}`)
  one.plays = b
  two.plays = a
  return out
}

const at = (p: Player) => p.plays ?? p.position
const lineAverage = (xi: Player[], ps: Position[]) => {
  const inLine = xi.filter((p) => ps.includes(at(p)))
  const pool = inLine.length > 0 ? inLine : xi
  return pool.reduce((s, p) => s + p.rating * onTheDay(p), 0) / pool.length
}

const team = (name: string, players: Player[]): Team =>
  ({ name, formation: '4-4-2', tactic: 'balanced', stadium: 1, morale: 50, players })

function play(home: Player[], away: Player[], matches: number, seed: number) {
  const restore = seedRandom(seed)
  let gf = 0, ga = 0, w = 0, d = 0
  for (let i = 0; i < matches; i++) {
    const r = simulateMatch(team('Home', home), team('Away', away))
    gf += r.homeScore; ga += r.awayScore
    if (r.homeScore > r.awayScore) w++; else if (r.homeScore === r.awayScore) d++
  }
  restore()
  return { gf: gf / matches, ga: ga / matches, pts: (w * 3 + d) / matches, won: (w / matches) * 100 }
}

console.log(`NORMALISATION: ${ON ? 'the position he PLAYS (proposed)' : 'his OWN position (live today)'}`)
console.log(`${MATCHES} matches a side, three seeds, real Gold squads at their own ratings.`)
console.log('')

const CASES: [string, [Position, Position] | null][] = [
  ['everyone at home', null],
  ['centre-back and striker swapped', ['CB', 'ST']],
  ['striker and centre-back (same swap, named the other way)', ['ST', 'CB']],
  ['centre-back and centre mid swapped (one line)', ['CB', 'CM']],
  ['centre mid and striker swapped (one line)', ['CM', 'ST']],
  ['centre-back at right-back (same line)', ['CB', 'RB']],
  ['left mid and centre mid (same line)', ['LM', 'CM']],
]

console.log('   side                                               pts/match   goals for  against   won')
const control: Record<string, number> = {}
for (const [label, swap] of CASES) {
  let pts = 0, gf = 0, ga = 0, won = 0
  for (const seed of [11, 12, 13]) {
    const home = eleven(seed)
    const away = eleven(seed + 100)
    const side = swap ? tell(home, swap[0], swap[1]) : home
    const r = play(side, away, MATCHES, seed)
    pts += r.pts; gf += r.gf; ga += r.ga; won += r.won
  }
  control[label] = pts / 3
  console.log(
    '   ' + label.padEnd(50) +
    num(pts / 3).padStart(9) + num(gf / 3).padStart(11) + num(ga / 3).padStart(9) + pct(won / 3).padStart(8),
  )
}
console.log('')
console.log('   cost of each move, against everyone at home:')
for (const [label] of CASES.slice(1)) {
  console.log('     ' + label.padEnd(50) + num(control['everyone at home'] - control[label]).padStart(7) + ' pts/match')
}

// ------------------------------------------------------- the edges themselves

console.log('')
console.log('THE ATTACK EDGES when a centre-back goes up front')
const home = eleven(11)
const swapped = tell(home, 'CB', 'ST')
console.log('   quality            at home   swapped    change')
for (const q of QUALITIES.ATK) {
  const edge = (xi: Player[]) =>
    teamQuality(xi, ATK, 'ATK', q.name) - lineAverage(xi, ATK) - qualityBaseline('ATK', q.name)
  const a = edge(home)
  const b = edge(swapped)
  console.log('   ' + q.name.padEnd(18) + num(a).padStart(7) + num(b).padStart(10) + num(b - a).padStart(10))
}
console.log('')
console.log('   and the defence edges')
for (const q of QUALITIES.DEF) {
  const edge = (xi: Player[]) =>
    teamQuality(xi, DEF, 'DEF', q.name) - lineAverage(xi, DEF) - qualityBaseline('DEF', q.name)
  const a = edge(home)
  const b = edge(swapped)
  console.log('   ' + q.name.padEnd(18) + num(a).padStart(7) + num(b).padStart(10) + num(b - a).padStart(10))
}
