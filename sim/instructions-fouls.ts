/**
 * Tactix FM — who actually gives the free kick away when men are pressing?
 *
 *   npx --yes tsx sim/instructions-fouls.ts --matches=4000
 *
 * NO DATABASE. Squads are generated in memory.
 *
 * THE WORRY THIS ANSWERS. foulCommitter() counts a pressing man twice in the
 * pool a foul is drawn from, so the booking lands on the man who was told to
 * get tight rather than on whoever happened to be standing there. Done
 * carelessly that would REASSIGN his team-mates' fouls to him: the side would
 * give away the same free kicks, and an ordinary centre-back would stop
 * conceding them because a midfielder had been given an instruction.
 *
 * That is not what it does, and this is how to see it. For 0, 1, 2 and 3
 * instructed men it prints the fouls a match for the side, for the men told
 * to press, and for the men who were not. The number that matters is the
 * last one: an uninstructed team-mate must go on fouling at about the rate he
 * always did, with the EXTRA fouls -- and only the extra -- landing on the
 * pressers.
 */
import { simulateMatch } from '../lib/engine/match-engine'
import { arg, buildTeam, num, seedRandom, type SideSpec } from './harness'
import type { Player, Team, Tactic, Position } from '../lib/engine/types'
import { ATTRIBUTE_NAMES } from '../lib/engine/attributes'
import { generateFor, type Tier, type Position as GenPosition } from '../lib/playerGenerator'

const MATCHES = arg('matches', 4000)
const SEED = arg('seed', 33117)

const at = (p: Player) => (p.plays ?? p.position) as Position
const MID: Position[] = ['CM', 'LM', 'RM', 'CDM', 'CAM']
const DEF: Position[] = ['CB', 'LB', 'RB', 'LWB', 'RWB']

const MINE: SideSpec = { tier: 'Gold', formation: '4-4-2', tactic: 'balanced' as Tactic, tailored: true }
const THEIRS: SideSpec = { tier: 'Gold', formation: '4-4-2', tactic: 'balanced' as Tactic, tailored: true }

/** Make the first `howMany` midfielders real Ball-Winners at their own rating. */
function ballWinners(t: Team, howMany: number) {
  for (const p of t.players.filter((x) => MID.includes(at(x))).slice(0, howMany)) {
    const made = generateFor('Gold' as Tier, at(p) as unknown as GenPosition, {
      rating: p.rating, profile: 'Ball-Winner',
    }) as unknown as Record<string, number>
    const a: Record<string, number> = {}
    for (const n of ATTRIBUTE_NAMES) a[n] = made[n]
    p.attributes = a
    p.profile = 'Ball-Winner'
  }
}

interface Row {
  matches: number
  fouls: number
  byPresser: number
  byOther: number
  yellows: number
  yellowPresser: number
  pressers: number
  others: number
}

function run(howMany: number): Row {
  const row: Row = {
    matches: 0, fouls: 0, byPresser: 0, byOther: 0,
    yellows: 0, yellowPresser: 0, pressers: 0, others: 0,
  }
  for (let i = 0; i < MATCHES; i++) {
    const build = seedRandom(SEED + i * 7919)
    const home = buildTeam('Mine', MINE)
    const away = buildTeam('Theirs', THEIRS)
    ballWinners(home, howMany)
    const told = new Set<string>()
    for (const p of home.players.filter((x) => MID.includes(at(x))).slice(0, howMany)) {
      p.instruction = 'press'
      told.add(p.name)
    }
    build()

    // who COULD be drawn: the pool foulCommitter uses, defenders and midfielders
    const pool = home.players.filter((p) => DEF.includes(at(p)) || MID.includes(at(p)))
    row.pressers += told.size
    row.others += pool.length - told.size

    const r = simulateMatch(home, away)
    row.matches++
    for (const e of r.events) {
      if (e.team !== 'home') continue
      if (e.type === 'foul') {
        row.fouls++
        if (e.player && told.has(e.player)) row.byPresser++
        else row.byOther++
      }
      if (e.type === 'yellow_card') {
        row.yellows++
        if (e.player && told.has(e.player)) row.yellowPresser++
      }
    }
  }
  return row
}

console.log(`${MATCHES} matches a line. "a man" divides the group's fouls by how many men are in it.\n`)
console.log(
  'pressing  fouls/match   by a presser   by the rest   '
  + 'a presser   one of the rest   yellows/match  on a presser',
)

const base = run(0)
const perOther0 = base.byOther / base.matches / (base.others / base.matches)

for (const n of [0, 1, 2, 3]) {
  const r = n === 0 ? base : run(n)
  const nPress = r.pressers / r.matches
  const nOther = r.others / r.matches
  const perPress = nPress > 0 ? r.byPresser / r.matches / nPress : 0
  const perOther = r.byOther / r.matches / nOther
  console.log(
    `${String(n).padEnd(9)} ${num(r.fouls / r.matches, 2).padEnd(13)} `
    + `${num(r.byPresser / r.matches, 2).padEnd(14)} ${num(r.byOther / r.matches, 2).padEnd(13)} `
    + `${num(perPress, 3).padEnd(11)} ${num(perOther, 3).padEnd(17)} `
    + `${num(r.yellows / r.matches, 3).padEnd(14)} ${num(r.yellowPresser / r.matches, 3)}`,
  )
}

console.log(
  `\nAn uninstructed man fouled ${num(perOther0, 3)} times a match with nobody pressing.`
  + ' The "one of the rest" column must stay near that figure at every line:'
  + ' if it falls, his fouls are being handed to the presser instead of added to him.',
)
