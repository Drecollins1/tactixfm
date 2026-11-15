/**
 * Tactix FM — does an individual instruction do anything, and is it a trade?
 *
 *   npx --yes tsx sim/instructions-prototype.ts
 *   npx --yes tsx sim/instructions-prototype.ts --pairs=8000
 *
 * NO DATABASE. Squads are generated in memory; nothing is read from or
 * written to any Supabase project, bench or otherwise.
 *
 * HOW IT MEASURES. Paired, which matters more here than the number of
 * matches. For every match the two sides are built ONCE, then played twice
 * from the same seed: once with nobody instructed and once with the
 * instruction set. The squads are identical, the random stream starts
 * identical, and the only difference in the world is the instruction. The
 * number reported is the mean difference in the instructed side's points,
 * with a 95% interval from the spread of those paired differences -- so a
 * result that does not clear its own interval is noise and is printed as
 * such.
 *
 * WHY PAIRED AND NOT HEAD-TO-HEAD. An unpaired comparison of two 4,000-match
 * runs has to see through the variance of 8,000 different squads. Pairing
 * removes all of it: every difference is the same eleven men playing the
 * same afternoon twice.
 */
import { simulateMatch } from '../lib/engine/match-engine'
import { arg, buildTeam, num, type SideSpec } from './harness'
import type { Player, Team, Tactic } from '../lib/engine/types'
import { ATTRIBUTE_NAMES, groupOf } from '../lib/engine/attributes'

const PAIRS = arg('pairs', 4000)
const SEED = arg('seed', 90210)

// ------------------------------------------------------------------- seeding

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

const clone = (t: Team): Team => ({ ...t, players: t.players.map((p) => ({ ...p, attributes: p.attributes ? { ...p.attributes } : undefined })) })

// ------------------------------------------------------------ player surgery

const ATK = new Set(['LW', 'RW', 'ST', 'CF'])
const forwardsOf = (t: Team) => t.players.filter((p) => ATK.has((p.plays ?? p.position) as string))

/** Set some attributes without touching his rating, so only his SUITABILITY moves. */
function setAttrs(p: Player, values: Partial<Record<string, number>>) {
  const a: Record<string, number> = {}
  for (const n of ATTRIBUTE_NAMES) a[n] = (p.attributes?.[n] as number) ?? p.rating
  for (const [k, v] of Object.entries(values)) a[k] = v as number
  p.attributes = a
}

const QUICK = { pace: 95, dribbling: 92, crossing: 85, work_rate: 85, agility: 90 }
const SLOW = { pace: 30, dribbling: 32, crossing: 34, work_rate: 42, agility: 33 }
const BIG = { strength: 95, jumping: 95, physical: 93 }
const SMALL = { strength: 44, jumping: 42, physical: 45 }

/** every forward made the same man, so the ATK group has no spread at all */
function flatten(t: Team) {
  const fs = forwardsOf(t)
  const first = fs[0]
  if (!first) return
  for (const p of fs) {
    p.rating = first.rating
    setAttrs(p, Object.fromEntries(ATTRIBUTE_NAMES.map((n) => [n, (first.attributes?.[n] as number) ?? first.rating])))
  }
}

// ------------------------------------------------------------------ the runs

interface Cell {
  dPoints: number[]
  goalsA: number; goalsB: number
  shotsA: number; shotsB: number
  offsideA: number; offsideB: number
  concededA: number; concededB: number
}

const emptyCell = (): Cell => ({
  dPoints: [], goalsA: 0, goalsB: 0, shotsA: 0, shotsB: 0,
  offsideA: 0, offsideB: 0, concededA: 0, concededB: 0,
})

const pointsOf = (hs: number, as: number) => (hs > as ? 3 : hs === as ? 1 : 0)

function runCell(
  mine: SideSpec,
  theirs: SideSpec | ((i: number) => SideSpec),
  prepare: (t: Team) => void,
  instruct: (t: Team) => void,
): Cell {
  const cell = emptyCell()
  for (let i = 0; i < PAIRS; i++) {
    const build = reseed(SEED + i * 7919)
    const home = buildTeam('Mine', mine)
    const away = buildTeam('Theirs', typeof theirs === 'function' ? theirs(i) : theirs)
    build()
    prepare(home)

    const armA = clone(home)
    const armB = clone(home)
    instruct(armB)

    let stop = reseed(SEED + i * 7919 + 1)
    const a = simulateMatch(armA, clone(away))
    stop()
    stop = reseed(SEED + i * 7919 + 1)
    const b = simulateMatch(armB, clone(away))
    stop()

    cell.dPoints.push(pointsOf(b.homeScore, b.awayScore) - pointsOf(a.homeScore, a.awayScore))
    cell.goalsA += a.homeScore; cell.goalsB += b.homeScore
    cell.concededA += a.awayScore; cell.concededB += b.awayScore
    cell.shotsA += a.stats.home.shots; cell.shotsB += b.stats.home.shots
    cell.offsideA += a.events.filter((e) => e.type === 'offside' && e.team === 'home').length
    cell.offsideB += b.events.filter((e) => e.type === 'offside' && e.team === 'home').length
  }
  return cell
}

function report(label: string, cell: Cell) {
  const n = cell.dPoints.length
  const mean = cell.dPoints.reduce((s, d) => s + d, 0) / n
  const variance = cell.dPoints.reduce((s, d) => s + (d - mean) ** 2, 0) / (n - 1)
  const ci = 1.96 * Math.sqrt(variance / n)
  const verdict = Math.abs(mean) <= ci ? 'no effect (inside noise)' : mean > 0 ? 'BETTER' : 'WORSE'
  const perSeason = mean * 38
  console.log(
    `${label.padEnd(52)} ${mean >= 0 ? '+' : ''}${num(mean, 4)} pts/match ` +
    `+-${num(ci, 4)}   ${verdict.padEnd(24)} ` +
    `(${mean >= 0 ? '+' : ''}${num(perSeason, 2)} over 38)`,
  )
  console.log(
    `${''.padEnd(52)} goals ${num(cell.goalsA / n, 3)} -> ${num(cell.goalsB / n, 3)}   ` +
    `shots ${num(cell.shotsA / n, 2)} -> ${num(cell.shotsB / n, 2)}   ` +
    `offside ${num(cell.offsideA / n, 3)} -> ${num(cell.offsideB / n, 3)}   ` +
    `conceded ${num(cell.concededA / n, 3)} -> ${num(cell.concededB / n, 3)}`,
  )
}

// --------------------------------------------------------------- the opponents

/** 4-3-3 attacking: fromShape -0.072, tactic -0.20, so deepness clamps to 0 */
const SHALLOW: SideSpec = { tier: 'Gold', formation: '4-3-3', tactic: 'attacking' as Tactic, tailored: true }
/** 5-3-2 balanced: fromShape +1.037, so deepness clamps to 1 */
const DEEP: SideSpec = { tier: 'Gold', formation: '5-3-2', tactic: 'balanced' as Tactic, tailored: true }
/** an ordinary opponent: 4-4-2 balanced, deepness 0.224 */
const MIDDLING: SideSpec = { tier: 'Gold', formation: '4-4-2', tactic: 'balanced' as Tactic, tailored: true }

/** one forward only */
const LONE: SideSpec = { tier: 'Gold', formation: '4-2-3-1', tactic: 'balanced' as Tactic, tailored: true }
/** three forwards */
const THREE: SideSpec = { tier: 'Gold', formation: '4-3-3', tactic: 'balanced' as Tactic, tailored: true }

const give = (which: 'behind' | 'hold', howMany = 1) => (t: Team) => {
  for (const p of forwardsOf(t).slice(0, howMany)) p.instruction = which
}
const makeQuick = (t: Team) => { const f = forwardsOf(t)[0]; if (f) setAttrs(f, QUICK) }
const makeSlow = (t: Team) => { const f = forwardsOf(t)[0]; if (f) setAttrs(f, SLOW) }
const makeBig = (t: Team) => { const f = forwardsOf(t)[0]; if (f) setAttrs(f, BIG) }
const makeSmall = (t: Team) => { const f = forwardsOf(t)[0]; if (f) setAttrs(f, SMALL) }
const quickAll = (t: Team) => { for (const p of forwardsOf(t)) setAttrs(p, QUICK) }
const nothing = () => {}

console.log(`${PAIRS} paired matches a line; every pair is the same squads and the same seed played twice.\n`)

console.log('GET IN BEHIND -- a LONE striker, so a group mean of one man')
report('quick lone striker, opponent high line (deep 0)', runCell(LONE, SHALLOW, makeQuick, give('behind')))
report('quick lone striker, ordinary opponent (deep .22)', runCell(LONE, MIDDLING, makeQuick, give('behind')))
report('quick lone striker, opponent sits deep (deep 1)', runCell(LONE, DEEP, makeQuick, give('behind')))
report('SLOW lone striker, opponent high line (deep 0)', runCell(LONE, SHALLOW, makeSlow, give('behind')))

console.log('\nGET IN BEHIND -- three forwards of IDENTICAL quality')
report('one of three identical forwards, high line', runCell(THREE, SHALLOW, (t) => { quickAll(t); flatten(t) }, give('behind', 1)))
report('two of three identical forwards, high line', runCell(THREE, SHALLOW, (t) => { quickAll(t); flatten(t) }, give('behind', 2)))
report('all three identical forwards, high line', runCell(THREE, SHALLOW, (t) => { quickAll(t); flatten(t) }, give('behind', 3)))

console.log('\nHOLD IT UP -- a LONE striker')
report('big lone striker, opponent sits deep (deep 1)', runCell(LONE, DEEP, makeBig, give('hold')))
report('big lone striker, ordinary opponent (deep .22)', runCell(LONE, MIDDLING, makeBig, give('hold')))
report('big lone striker, opponent high line (deep 0)', runCell(LONE, SHALLOW, makeBig, give('hold')))
report('SMALL lone striker, opponent sits deep (deep 1)', runCell(LONE, DEEP, makeSmall, give('hold')))

console.log('\nAN ORDINARY FORWARD, told to do either -- None should be as good')
report('ordinary lone striker, get in behind, ordinary opp', runCell(LONE, MIDDLING, nothing, give('behind')))
report('ordinary lone striker, hold it up, ordinary opp', runCell(LONE, MIDDLING, nothing, give('hold')))

console.log('\nA WHOLE SEASON -- opponents of every depth in turn')
const SEASON = (i: number) => (i % 3 === 0 ? SHALLOW : i % 3 === 1 ? MIDDLING : DEEP)
report('quick lone striker, get in behind, all depths', runCell(LONE, SEASON, makeQuick, give('behind')))
report('big lone striker, hold it up, all depths', runCell(LONE, SEASON, makeBig, give('hold')))

console.log('\nNOBODY INSTRUCTED -- the control: this line must be noise')
report('no instruction at all, ordinary opponent', runCell(LONE, MIDDLING, nothing, nothing))
