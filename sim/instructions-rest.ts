/**
 * Tactix FM — the same question for the rest of the side
 *
 *   npx --yes tsx sim/instructions-rest.ts
 *   npx --yes tsx sim/instructions-rest.ts --pairs=4000
 *
 * NO DATABASE. Squads are generated in memory; nothing is read from or
 * written to any Supabase project, bench or otherwise.
 *
 * HOW IT MEASURES. Exactly as sim/instructions-prototype.ts measured the two
 * forward instructions: paired. For every match the two sides are built
 * ONCE, then played twice from the same seed -- once with nobody instructed
 * and once with the instruction set. The only difference in the world is the
 * instruction, so the mean paired difference needs no variance budget for
 * squads, and a result that does not clear its own 95% interval is printed
 * as noise rather than read as an effect.
 *
 * WHO THE SUITED MAN IS. Not hand-set attributes: a genuinely generated
 * player of the same rating and position carrying the profile in question,
 * so the man being measured is one the game actually produces and the
 * INSTRUCTION_BASELINE he is judged against is the one measured over that
 * same population (sim/instructions-room.ts).
 */
import { simulateMatch } from '../lib/engine/match-engine'
import { arg, buildTeam, num, type SideSpec } from './harness'
import type { Player, Team, Tactic, Position } from '../lib/engine/types'
import { ATTRIBUTE_NAMES } from '../lib/engine/attributes'
import { generateFor, type Tier, type Position as GenPosition } from '../lib/playerGenerator'

const PAIRS = arg('pairs', 1500)
const SEED = arg('seed', 71077)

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

const clone = (t: Team): Team => ({
  ...t,
  players: t.players.map((p) => ({ ...p, attributes: p.attributes ? { ...p.attributes } : undefined })),
})

// ------------------------------------------------------------ player surgery

const at = (p: Player) => (p.plays ?? p.position) as Position
const inSlot = (t: Team, slots: Position[]) => t.players.filter((p) => slots.includes(at(p)))

/**
 * Make the man in this slot a real player of that profile, at his own rating.
 * His RATING never moves, so only his suitability for the instruction does.
 */
function beProfile(slots: Position[], profile: string, howMany = 1) {
  return (t: Team) => {
    for (const p of inSlot(t, slots).slice(0, howMany)) {
      const made = generateFor('Gold' as Tier, at(p) as unknown as GenPosition, {
        rating: p.rating,
        profile,
      }) as unknown as Record<string, number>
      const a: Record<string, number> = {}
      for (const n of ATTRIBUTE_NAMES) a[n] = made[n]
      p.attributes = a
      p.profile = profile
    }
  }
}

/** Same man in every one of those slots, so the group has no spread at all. */
function flatten(slots: Position[]) {
  return (t: Team) => {
    const men = inSlot(t, slots)
    const first = men[0]
    if (!first) return
    for (const p of men) {
      p.rating = first.rating
      p.attributes = first.attributes ? { ...first.attributes } : undefined
      p.profile = first.profile
    }
  }
}

const both = (...fs: ((t: Team) => void)[]) => (t: Team) => { for (const f of fs) f(t) }
const nothing = () => {}

const give = (which: NonNullable<Player['instruction']>, slots: Position[], howMany = 1) =>
  (t: Team) => { for (const p of inSlot(t, slots).slice(0, howMany)) p.instruction = which }

// ------------------------------------------------------------------ the runs

interface Cell {
  dPoints: number[]
  goalsA: number; goalsB: number
  concededA: number; concededB: number
  shotsA: number; shotsB: number
  possA: number; possB: number
  foulsA: number; foulsB: number
  yellowA: number; yellowB: number
  redA: number; redB: number
}

const emptyCell = (): Cell => ({
  dPoints: [], goalsA: 0, goalsB: 0, concededA: 0, concededB: 0, shotsA: 0, shotsB: 0,
  possA: 0, possB: 0, foulsA: 0, foulsB: 0, yellowA: 0, yellowB: 0, redA: 0, redB: 0,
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
    prepare(home)
    build()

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
    cell.possA += a.stats.home.possession; cell.possB += b.stats.home.possession
    cell.foulsA += a.stats.home.fouls; cell.foulsB += b.stats.home.fouls
    cell.yellowA += a.stats.home.yellowCards; cell.yellowB += b.stats.home.yellowCards
    cell.redA += a.stats.home.redCards; cell.redB += b.stats.home.redCards
  }
  return cell
}

function report(label: string, cell: Cell) {
  const n = cell.dPoints.length
  const mean = cell.dPoints.reduce((s, d) => s + d, 0) / n
  const variance = cell.dPoints.reduce((s, d) => s + (d - mean) ** 2, 0) / (n - 1)
  const ci = 1.96 * Math.sqrt(variance / n)
  const verdict = Math.abs(mean) <= ci ? 'no effect (inside noise)' : mean > 0 ? 'BETTER' : 'WORSE'
  console.log(
    `${label.padEnd(50)} ${mean >= 0 ? '+' : ''}${num(mean, 4)} pts/match ` +
    `+-${num(ci, 4)}   ${verdict}`,
  )
  console.log(
    `${''.padEnd(50)} goals ${num(cell.goalsA / n, 3)}->${num(cell.goalsB / n, 3)}  ` +
    `conceded ${num(cell.concededA / n, 3)}->${num(cell.concededB / n, 3)}  ` +
    `shots ${num(cell.shotsA / n, 2)}->${num(cell.shotsB / n, 2)}  ` +
    `poss ${num(cell.possA / n, 1)}->${num(cell.possB / n, 1)}  ` +
    `fouls ${num(cell.foulsA / n, 2)}->${num(cell.foulsB / n, 2)}  ` +
    `yel ${num(cell.yellowA / n, 3)}->${num(cell.yellowB / n, 3)}  ` +
    `red ${num(cell.redA / n, 4)}->${num(cell.redB / n, 4)}`,
  )
}

// --------------------------------------------------------------- the opponents

const SHALLOW: SideSpec = { tier: 'Gold', formation: '4-3-3', tactic: 'attacking' as Tactic, tailored: true }
const DEEP: SideSpec = { tier: 'Gold', formation: '5-3-2', tactic: 'balanced' as Tactic, tailored: true }
const MIDDLING: SideSpec = { tier: 'Gold', formation: '4-4-2', tactic: 'balanced' as Tactic, tailored: true }

/** my own side: 4-4-2, which fields CB CB LB RB CM CM LM RM ST ST */
const MINE: SideSpec = { tier: 'Gold', formation: '4-4-2', tactic: 'balanced' as Tactic, tailored: true }

const MID: Position[] = ['CM']
const FB: Position[] = ['LB']
const CB: Position[] = ['CB']

console.log(`${PAIRS} paired matches a line; every pair is the same squads and the same seed played twice.\n`)

console.log('PRESS THEM -- a central midfielder, ordinary opponent')
report('Ball-Winner CM told to press', runCell(MINE, MIDDLING, beProfile(MID, 'Ball-Winner'), give('press', MID)))
report('Playmaker CM told to press', runCell(MINE, MIDDLING, beProfile(MID, 'Playmaker'), give('press', MID)))
report('Box-to-Box CM told to press', runCell(MINE, MIDDLING, beProfile(MID, 'Box-to-Box'), give('press', MID)))
report('ORDINARY CM (no profile) told to press', runCell(MINE, MIDDLING, beProfile(MID, 'none'), give('press', MID)))

console.log('\nPRESS THEM -- how it stacks, two identical ball-winners')
report('one of two identical Ball-Winners pressing',
  runCell(MINE, MIDDLING, both(beProfile(MID, 'Ball-Winner', 2), flatten(MID)), give('press', MID, 1)))
report('both of two identical Ball-Winners pressing',
  runCell(MINE, MIDDLING, both(beProfile(MID, 'Ball-Winner', 2), flatten(MID)), give('press', MID, 2)))

console.log('\nOVERLAP -- a full-back, against each depth')
report('attacking LB overlapping, opponent high line', runCell(MINE, SHALLOW, beProfile(FB, 'Full-Back (Attacking)'), give('overlap', FB)))
report('attacking LB overlapping, ordinary opponent', runCell(MINE, MIDDLING, beProfile(FB, 'Full-Back (Attacking)'), give('overlap', FB)))
report('attacking LB overlapping, opponent sits deep', runCell(MINE, DEEP, beProfile(FB, 'Full-Back (Attacking)'), give('overlap', FB)))
report('ball-playing LB overlapping, high line', runCell(MINE, SHALLOW, beProfile(FB, 'Ball-Playing Defender'), give('overlap', FB)))

console.log('\nBRING IT OUT -- a centre-back')
report('Ball-Playing CB bringing it out, ordinary opp', runCell(MINE, MIDDLING, beProfile(CB, 'Ball-Playing Defender'), give('bringout', CB)))
report('Stopper CB bringing it out, ordinary opp', runCell(MINE, MIDDLING, beProfile(CB, 'Stopper'), give('bringout', CB)))
report('ORDINARY CB (no profile) bringing it out', runCell(MINE, MIDDLING, beProfile(CB, 'none'), give('bringout', CB)))
report('ball-playing LB bringing it out, ordinary opp', runCell(MINE, MIDDLING, beProfile(FB, 'Ball-Playing Defender'), give('bringout', FB)))
report('Ball-Playing CB bringing it out, opponent deep', runCell(MINE, DEEP, beProfile(CB, 'Ball-Playing Defender'), give('bringout', CB)))
report('both CBs bringing it out (identical ball-players)',
  runCell(MINE, MIDDLING, both(beProfile(CB, 'Ball-Playing Defender', 2), flatten(CB)), give('bringout', CB, 2)))

console.log('\nNOBODY INSTRUCTED -- the control: this line must be noise')
report('no instruction at all, ordinary opponent', runCell(MINE, MIDDLING, nothing, nothing))
