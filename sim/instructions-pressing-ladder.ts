/**
 * Tactix FM — what a whole midfield pressing is actually worth
 *
 *   npx --yes tsx sim/instructions-pressing-ladder.ts --pairs=3000
 *
 * NO DATABASE. Squads are generated in memory.
 *
 * WHY THIS EXISTS. sim/instructions-second-man.ts answered what the SECOND
 * presser adds. That is not the question a manager asks. He has five
 * midfield slots and wants to know what happens if he tells all five, so
 * this measures the whole ladder -- one man, two, three, four, five --
 * against the same control of nobody instructed, with the cards that come
 * with it, and prints the interval on every line so a rise that is noise is
 * visible as noise.
 *
 * THE SHAPE IS THE ONE THAT WAS FILMED: four at the back, a left midfielder
 * and four attacking midfielders, one winger up front. The engine reads the
 * SLOT a man stands in, and INSTRUCTION_BASELINE differs by slot (a LM's
 * zero is not a CAM's), so a ladder measured in a tidy 4-4-2 would not be a
 * ladder measured in that side.
 *
 * TWO LADDERS, because they answer different things:
 *   identical  every midfielder the same Ball-Winner, so "k of five" means
 *              exactly k times the same man and the marginal value of each
 *              is unambiguous
 *   as drawn   the five as the generator made them, which is the mix a real
 *              manager has, and where telling everyone means telling the
 *              Playmaker too
 */
import { simulateMatch } from '../lib/engine/match-engine'
import { arg, buildTeam, num, type SideSpec } from './harness'
import type { Player, Team, Tactic, Position } from '../lib/engine/types'
import { ATTRIBUTE_NAMES } from '../lib/engine/attributes'
import { generateFor, type Tier, type Position as GenPosition } from '../lib/playerGenerator'

const PAIRS = arg('pairs', 3000)
const SEED = arg('seed', 51521)

function reseed(seed: number): () => void {
  const original = Math.random
  let s = seed >>> 0
  Math.random = () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return () => { Math.random = original }
}
const clone = (t: Team): Team => ({
  ...t,
  players: t.players.map((p) => ({ ...p, attributes: p.attributes ? { ...p.attributes } : undefined })),
})
const at = (p: Player) => (p.plays ?? p.position) as Position
const MIDS: Position[] = ['CDM', 'CM', 'CAM', 'LM', 'RM']
const ATKS: Position[] = ['ST', 'CF', 'LW', 'RW']

/**
 * THE FILMED SHAPE. 4-2-3-1 already fields four defenders, five midfielders
 * and one forward; this moves those five into LM and four CAM slots, and the
 * forward out to the left wing, so the side standing on the pitch is the one
 * in the recording.
 */
const SLOTS = ['LM', 'CAM', 'CAM', 'CAM', 'CAM'] as const
function asFilmed(t: Team) {
  const mids = t.players.filter((p) => MIDS.includes(at(p)))
  mids.forEach((p, i) => { if (i < SLOTS.length) p.plays = SLOTS[i] as Position })
  const forward = t.players.find((p) => ATKS.includes(at(p)))
  if (forward) forward.plays = 'LW'
}

function beBallWinner(t: Team, howMany: number) {
  for (const p of t.players.filter((x) => MIDS.includes(at(x))).slice(0, howMany)) {
    const made = generateFor('Gold' as Tier, at(p) as unknown as GenPosition, {
      rating: p.rating, profile: 'Ball-Winner',
    }) as unknown as Record<string, number>
    const a: Record<string, number> = {}
    for (const n of ATTRIBUTE_NAMES) a[n] = made[n]
    p.attributes = a
    p.profile = 'Ball-Winner'
  }
}

/** every midfielder the same man, so k of five is k times one thing */
function flattenMids(t: Team) {
  const mids = t.players.filter((p) => MIDS.includes(at(p)))
  const first = mids[0]
  if (!first) return
  for (const p of mids) {
    p.rating = first.rating
    p.attributes = first.attributes ? { ...first.attributes } : undefined
    p.profile = first.profile
  }
}

interface Cell {
  d: number[]
  goalsA: number; goalsB: number
  concA: number; concB: number
  possA: number; possB: number
  foulsA: number; foulsB: number
  yelA: number; yelB: number
  redA: number; redB: number
  shotsA: number; shotsB: number
}
const empty = (): Cell => ({
  d: [], goalsA: 0, goalsB: 0, concA: 0, concB: 0, possA: 0, possB: 0,
  foulsA: 0, foulsB: 0, yelA: 0, yelB: 0, redA: 0, redB: 0, shotsA: 0, shotsB: 0,
})
const pointsOf = (h: number, a: number) => (h > a ? 3 : h === a ? 1 : 0)

const MINE: SideSpec = { tier: 'Gold', formation: '4-2-3-1', tactic: 'balanced' as Tactic, tailored: true }
const THEIRS: SideSpec = { tier: 'Gold', formation: '4-4-2', tactic: 'balanced' as Tactic, tailored: true }

function run(howMany: number, identical: boolean): Cell {
  const cell = empty()
  for (let i = 0; i < PAIRS; i++) {
    const build = reseed(SEED + i * 7919)
    const home = buildTeam('Mine', MINE)
    const away = buildTeam('Theirs', THEIRS)
    asFilmed(home)
    if (identical) { beBallWinner(home, 5); flattenMids(home) }
    build()

    const armA = clone(home)
    const armB = clone(home)
    for (const p of armB.players.filter((x) => MIDS.includes(at(x))).slice(0, howMany)) {
      p.instruction = 'press'
    }

    let stop = reseed(SEED + i * 7919 + 1)
    const a = simulateMatch(armA, clone(away))
    stop()
    stop = reseed(SEED + i * 7919 + 1)
    const b = simulateMatch(armB, clone(away))
    stop()

    cell.d.push(pointsOf(b.homeScore, b.awayScore) - pointsOf(a.homeScore, a.awayScore))
    cell.goalsA += a.homeScore; cell.goalsB += b.homeScore
    cell.concA += a.awayScore; cell.concB += b.awayScore
    cell.possA += a.stats.home.possession; cell.possB += b.stats.home.possession
    cell.foulsA += a.stats.home.fouls; cell.foulsB += b.stats.home.fouls
    cell.yelA += a.stats.home.yellowCards; cell.yelB += b.stats.home.yellowCards
    cell.redA += a.stats.home.redCards; cell.redB += b.stats.home.redCards
    cell.shotsA += a.stats.home.shots; cell.shotsB += b.stats.home.shots
  }
  return cell
}

function line(label: string, c: Cell) {
  const n = c.d.length
  const mean = c.d.reduce((s, x) => s + x, 0) / n
  const v = c.d.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1)
  const ci = 1.96 * Math.sqrt(v / n)
  const verdict = Math.abs(mean) <= ci ? 'noise' : mean > 0 ? 'BETTER' : 'WORSE'
  console.log(
    `${label.padEnd(10)}${(mean >= 0 ? '+' : '') + num(mean, 4)} +-${num(ci, 4)}  ${verdict.padEnd(7)}`
    + `poss ${num(c.possA / n, 1)}->${num(c.possB / n, 1)}  `
    + `GF ${num(c.goalsA / n, 3)}->${num(c.goalsB / n, 3)}  `
    + `GA ${num(c.concA / n, 3)}->${num(c.concB / n, 3)}  `
    + `fouls ${num(c.foulsA / n, 2)}->${num(c.foulsB / n, 2)}  `
    + `yel ${num(c.yelA / n, 3)}->${num(c.yelB / n, 3)}  `
    + `red ${num(c.redA / n, 4)}->${num(c.redB / n, 4)}`,
  )
}

console.log(
  `${PAIRS} paired matches a line, in the filmed shape (4 at the back, LM + 4 CAM, LW).\n`
  + 'Every line is against the SAME control: nobody instructed.\n',
)

console.log('FIVE IDENTICAL BALL-WINNERS -- k of them told to press')
for (const k of [1, 2, 3, 4, 5]) line(`${k} of 5`, run(k, true))

console.log('\nTHE FIVE AS THE GENERATOR DREW THEM -- k of them told to press')
for (const k of [1, 2, 3, 4, 5]) line(`${k} of 5`, run(k, false))

console.log('\nCONTROL -- nobody instructed in either arm; this line must be exactly zero')
line('0 of 5', run(0, false))
