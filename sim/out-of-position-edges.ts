/**
 * Tactix FM — why does a side WITH attributes seem to suffer less from
 * playing a man out of position?
 *
 *   npx --yes tsx sim/out-of-position-edges.ts
 *
 * sim/out-of-position.ts showed the plain engine losing 0.31 points a match
 * when a centre-back and a striker swap places, and an attributed side
 * losing only 0.09. Both sides take the same hit to their line averages, so
 * the difference has to be in the quality edges. This prints them, and runs
 * the comparison over more matches and more than one seed, because 0.09 at
 * 1,500 matches is inside the noise and must not be reported as a finding.
 *
 * Nothing here changes the game.
 */

import { simulateMatch } from '../lib/engine/match-engine'
import { teamQuality, onTheDay, QUALITIES, qualityBaseline } from '../lib/engine/attributes'
import { generateAtPositions } from '../lib/playerGenerator'
import type { Player, Position, Team } from '../lib/engine/types'
import { arg, seedRandom, num } from './harness'

const MATCHES = arg('matches', 6000)
const RATING = 80

const ATK: Position[] = ['LW', 'RW', 'ST', 'CF']
const MID: Position[] = ['CDM', 'CM', 'CAM', 'LM', 'RM']
const DEF: Position[] = ['CB', 'LB', 'RB', 'LWB', 'RWB']
const SHAPE: Position[] = ['GK', 'LB', 'CB', 'CB', 'RB', 'LM', 'CM', 'CM', 'RM', 'ST', 'ST']

function eleven(attributes: boolean): Player[] {
  return generateAtPositions('Gold', SHAPE as never).map((g) => {
    const p: Player = { name: g.name, position: g.position as Position, rating: RATING, freshness: 100 }
    if (attributes) {
      const a: Record<string, number> = {}
      for (const k of Object.keys(g)) if (typeof g[k as never] === 'number') a[k] = g[k as never]
      p.attributes = a
    }
    return p
  })
}

function tell(xi: Player[], a: Position, b: Position): Player[] {
  const out = xi.map((p) => ({ ...p }))
  const one = out.find((p) => p.position === a && !p.plays)!
  const two = out.find((p) => p.position === b && !p.plays)!
  one.plays = b
  two.plays = a
  return out
}

const at = (p: Player) => p.plays ?? p.position
function lineAverage(xi: Player[], positions: Position[]): number {
  const inLine = xi.filter((p) => positions.includes(at(p)))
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
  return { gf: gf / matches, ga: ga / matches, pts: (w * 3 + d) / matches }
}

// --------------------------------------------------- the edges, side by side

const home = eleven(true)
const swapped = tell(home, 'CB', 'ST')

console.log('THE QUALITY EDGES, before and after a centre-back and a striker swap')
console.log('(edge = the side\'s quality, less its own line average, less what an')
console.log(' ordinary attributed side already carries)')
console.log('')
console.log('   group quality                 at home   swapped    change')

const rows: [Position[], 'ATK' | 'MID' | 'DEF', string][] = []
for (const q of QUALITIES.ATK) rows.push([ATK, 'ATK', q.name])
for (const q of QUALITIES.MID) rows.push([MID, 'MID', q.name])
for (const q of QUALITIES.DEF) rows.push([DEF, 'DEF', q.name])

for (const [positions, group, name] of rows) {
  const base = (xi: Player[]) => lineAverage(xi, positions)
  const edge = (xi: Player[]) =>
    teamQuality(xi, positions, group, name) - base(xi) - qualityBaseline(group, name)
  const a = edge(home)
  const b = edge(swapped)
  console.log(
    '   ' + (group + ' ' + name).padEnd(28) +
    num(a).padStart(8) + num(b).padStart(10) + num(b - a).padStart(10),
  )
}

console.log('')
console.log('   line averages            at home   swapped')
for (const [label, ps] of [['attack', ATK], ['midfield', MID], ['defence', DEF]] as [string, Position[]][]) {
  console.log('   ' + label.padEnd(24) + num(lineAverage(home, ps)).padStart(7) + num(lineAverage(swapped, ps)).padStart(10))
}

// ------------------------------------------------- and the results, properly

console.log('')
console.log(`RESULTS over ${MATCHES} matches a side, three seeds, so a small`)
console.log('difference is not mistaken for a real one.')
console.log('')

for (const withAttrs of [false, true]) {
  const h = eleven(withAttrs)
  const a = eleven(withAttrs)
  const s = tell(h, 'CB', 'ST')
  console.log(`   ${withAttrs ? 'with attributes' : 'plain engine'}`)
  console.log('   seed    at home pts   swapped pts    cost   goals for: home -> swapped')
  let totalCost = 0
  for (const seed of [1, 2, 3]) {
    const c = play(h, a, MATCHES, seed)
    const x = play(s, a, MATCHES, seed)
    totalCost += c.pts - x.pts
    console.log(
      '   ' + String(seed).padEnd(8) + num(c.pts).padStart(10) + num(x.pts).padStart(14) +
      num(c.pts - x.pts).padStart(9) + '   ' + num(c.gf) + ' -> ' + num(x.gf),
    )
  }
  console.log('   average cost of the swap: ' + num(totalCost / 3) + ' points a match')
  console.log('')
}
