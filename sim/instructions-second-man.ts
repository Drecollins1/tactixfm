/**
 * Tactix FM — does a SECOND instructed man buy anything?
 *
 *   npx --yes tsx sim/instructions-second-man.ts --pairs=3000
 *
 * NO DATABASE. The same paired method as sim/instructions-rest.ts, with one
 * difference: the control arm is already instructing one man. So the number
 * printed is what the SECOND man is worth, with the variance of the first
 * one removed rather than subtracted afterwards -- which is the only way to
 * tell saturation from noise at this effect size.
 */
import { simulateMatch } from '../lib/engine/match-engine'
import { arg, buildTeam, num, type SideSpec } from './harness'
import type { Player, Team, Tactic, Position } from '../lib/engine/types'
import { ATTRIBUTE_NAMES } from '../lib/engine/attributes'
import { generateFor, type Tier, type Position as GenPosition } from '../lib/playerGenerator'

const PAIRS = arg('pairs', 3000)
const SEED = arg('seed', 71077)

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
const inSlot = (t: Team, slots: Position[]) => t.players.filter((p) => slots.includes(at(p)))

function beProfile(slots: Position[], profile: string, howMany = 1) {
  return (t: Team) => {
    for (const p of inSlot(t, slots).slice(0, howMany)) {
      const made = generateFor('Gold' as Tier, at(p) as unknown as GenPosition, { rating: p.rating, profile }) as unknown as Record<string, number>
      const a: Record<string, number> = {}
      for (const n of ATTRIBUTE_NAMES) a[n] = made[n]
      p.attributes = a
      p.profile = profile
    }
  }
}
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
const give = (which: NonNullable<Player['instruction']>, slots: Position[], howMany = 1) =>
  (t: Team) => { for (const p of inSlot(t, slots).slice(0, howMany)) p.instruction = which }

const pointsOf = (hs: number, as: number) => (hs > as ? 3 : hs === as ? 1 : 0)

function run(label: string, mine: SideSpec, theirs: SideSpec, prepare: (t: Team) => void, more: (t: Team) => void) {
  const d: number[] = []
  let yA = 0, yB = 0, fA = 0, fB = 0, pA = 0, pB = 0, cA = 0, cB = 0
  for (let i = 0; i < PAIRS; i++) {
    const build = reseed(SEED + i * 7919)
    const home = buildTeam('Mine', mine)
    const away = buildTeam('Theirs', theirs)
    prepare(home)
    build()
    const armA = clone(home)
    const armB = clone(home)
    more(armB)
    let stop = reseed(SEED + i * 7919 + 1)
    const a = simulateMatch(armA, clone(away))
    stop()
    stop = reseed(SEED + i * 7919 + 1)
    const b = simulateMatch(armB, clone(away))
    stop()
    d.push(pointsOf(b.homeScore, b.awayScore) - pointsOf(a.homeScore, a.awayScore))
    yA += a.stats.home.yellowCards; yB += b.stats.home.yellowCards
    fA += a.stats.home.fouls; fB += b.stats.home.fouls
    pA += a.stats.home.possession; pB += b.stats.home.possession
    cA += a.awayScore; cB += b.awayScore
  }
  const n = d.length
  const mean = d.reduce((s, x) => s + x, 0) / n
  const v = d.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1)
  const ci = 1.96 * Math.sqrt(v / n)
  console.log(`${label.padEnd(46)} ${mean >= 0 ? '+' : ''}${num(mean, 4)} pts/match +-${num(ci, 4)}   ${Math.abs(mean) <= ci ? 'no effect (inside noise)' : mean > 0 ? 'BETTER' : 'WORSE'}`)
  console.log(`${''.padEnd(46)} poss ${num(pA / n, 1)}->${num(pB / n, 1)}  conceded ${num(cA / n, 3)}->${num(cB / n, 3)}  fouls ${num(fA / n, 2)}->${num(fB / n, 2)}  yel ${num(yA / n, 3)}->${num(yB / n, 3)}`)
}

const MIDDLING: SideSpec = { tier: 'Gold', formation: '4-4-2', tactic: 'balanced' as Tactic, tailored: true }
const MINE: SideSpec = { tier: 'Gold', formation: '4-4-2', tactic: 'balanced' as Tactic, tailored: true }
const MID: Position[] = ['CM']
const CB: Position[] = ['CB']

console.log(`${PAIRS} paired matches a line; the control arm ALREADY instructs one man.\n`)
run('a second Ball-Winner told to press', MINE, MIDDLING,
  both(beProfile(MID, 'Ball-Winner', 2), flatten(MID), give('press', MID, 1)), give('press', MID, 2))
run('a second ball-player told to bring it out', MINE, MIDDLING,
  both(beProfile(CB, 'Ball-Playing Defender', 2), flatten(CB), give('bringout', CB, 1)), give('bringout', CB, 2))
