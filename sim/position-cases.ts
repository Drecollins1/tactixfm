/**
 * Tactix FM — one man out of position, or two?
 *
 *   npx --yes tsx sim/position-cases.ts
 *
 * Ola, chat 64: "Distinguish the effect of moving one player out of
 * position from swapping two players into unsuitable roles."
 *
 * Every case below fields eleven men of the SAME ELEVEN RATINGS against the
 * same opponent with the same dice, so the only thing that varies is who is
 * standing where. The replacements are given the rating of the man they
 * replace, so a case never measures a better or worse player by accident --
 * only a worse fit.
 *
 * It also guards the shipped rule: a man moved inside his own line must
 * still cost nothing, a man moved across a line must cost something, and
 * four men in nonsense roles must cost more than two. Those are assertions,
 * not just numbers, so a change that quietly undoes chat 64 fails here.
 */

import { simulateMatch } from '../lib/engine/match-engine'
import { generateAtPositions } from '../lib/playerGenerator'
import type { Player, Position, Team } from '../lib/engine/types'
import { arg, seedRandom, num, pct } from './harness'

const MATCHES = arg('matches', 2500)

const SHAPE: Position[] = ['GK', 'LB', 'CB', 'CB', 'RB', 'LM', 'CM', 'CM', 'RM', 'ST', 'ST']
/** spares, so a man can be replaced rather than only shuffled */
const SPARES: Position[] = ['CB', 'ST', 'CM']

function made(seed: number, list: Position[]): Player[] {
  const restore = seedRandom(seed)
  const g = generateAtPositions('Gold', list as never)
  restore()
  return g.map((x) => {
    const a: Record<string, number> = {}
    for (const k of Object.keys(x)) if (typeof x[k as never] === 'number') a[k] = x[k as never]
    return {
      name: x.name, position: x.position as Position, rating: x.overall_rating,
      profile: x.profile, freshness: 100, attributes: a,
    } as Player
  })
}

const team = (name: string, players: Player[]): Team =>
  ({ name, formation: '4-4-2', tactic: 'balanced', stadium: 1, morale: 50, players })

function play(home: Player[], away: Player[], seed: number) {
  const restore = seedRandom(seed)
  let gf = 0, ga = 0, w = 0, d = 0
  for (let i = 0; i < MATCHES; i++) {
    const r = simulateMatch(team('Home', home), team('Away', away))
    gf += r.homeScore; ga += r.awayScore
    if (r.homeScore > r.awayScore) w++; else if (r.homeScore === r.awayScore) d++
  }
  restore()
  return { gf: gf / MATCHES, ga: ga / MATCHES, pts: (w * 3 + d) / MATCHES, won: (w / MATCHES) * 100 }
}

/** Put `spare` in `victim`'s place, at `victim`'s rating, playing `victim`'s slot. */
function replace(xi: Player[], victimPos: Position, spare: Player): Player[] {
  const out = xi.map((p) => ({ ...p }))
  const i = out.findIndex((p) => p.position === victimPos && !p.plays)
  if (i < 0) throw new Error('no ' + victimPos)
  const victim = out[i]
  out[i] = { ...spare, rating: victim.rating, freshness: 100, plays: victimPos }
  return out
}

/** Two men already in the side exchange the positions they play. */
function swap(xi: Player[], a: Position, b: Position): Player[] {
  const out = xi.map((p) => ({ ...p }))
  const one = out.find((p) => p.position === a && !p.plays)!
  const two = out.find((p) => p.position === b && !p.plays)!
  one.plays = b
  two.plays = a
  return out
}

const howMany = (xi: Player[]) => {
  const LINE: Record<string, number> = {
    GK: 0, CB: 1, LB: 1, RB: 1, LWB: 1, RWB: 1,
    CDM: 2, CM: 2, CAM: 2, LM: 2, RM: 2, ST: 3, CF: 3, LW: 3, RW: 3,
  }
  return xi.filter((p) => p.plays && LINE[p.position] !== LINE[p.plays]).length
}

console.log(`${MATCHES} matches a case, three seeds, Gold squads, eleven ratings held constant.`)
console.log('')
console.log('   case                                              men out   pts/match   goals for  against     won')

const results: Record<string, number> = {}
for (const [label, build] of [
  ['everyone in his own position', (xi: Player[]) => xi],
  ['ONE man out: a centre-back in at striker', (xi: Player[], sp: Player[]) => replace(xi, 'ST', sp[0])],
  ['ONE man out: a striker in at centre-back', (xi: Player[], sp: Player[]) => replace(xi, 'CB', sp[1])],
  ['ONE man out: a midfielder in at striker', (xi: Player[], sp: Player[]) => replace(xi, 'ST', sp[2])],
  ['TWO men out: centre-back and striker swap', (xi: Player[]) => swap(xi, 'CB', 'ST')],
  ['TWO men out: both strikers swap with both centre-backs',
    (xi: Player[]) => swap(swap(xi, 'CB', 'ST'), 'CB', 'ST')],
  ['SAME LINE: centre-back and right-back swap', (xi: Player[]) => swap(xi, 'CB', 'RB')],
  ['SAME LINE: left mid and centre mid swap', (xi: Player[]) => swap(xi, 'LM', 'CM')],
] as [string, (xi: Player[], sp: Player[]) => Player[]][]) {
  let pts = 0, gf = 0, ga = 0, won = 0, out = 0
  for (const seed of [11, 12, 13]) {
    const xi = made(seed, SHAPE)
    const spares = made(seed + 500, SPARES)
    const side = build(xi, spares)
    out = howMany(side)
    const r = play(side, made(seed + 100, SHAPE), seed)
    pts += r.pts; gf += r.gf; ga += r.ga; won += r.won
  }
  results[label] = pts / 3
  console.log(
    '   ' + label.padEnd(54) + String(out).padStart(5) +
    num(pts / 3).padStart(11) + num(gf / 3).padStart(11) + num(ga / 3).padStart(9) + pct(won / 3).padStart(9),
  )
}

console.log('')
console.log('   what each costs, against everyone in his own position:')
const control = results['everyone in his own position']
for (const k of Object.keys(results)) {
  if (k === 'everyone in his own position') continue
  console.log('     ' + k.padEnd(54) + num(control - results[k]).padStart(7) + ' pts/match')
}

// ------------------------------------------------------------- the rules

let fail = 0
function must(name: string, cond: boolean, detail: string) {
  console.log((cond ? '   PASS  ' : '   FAIL  ') + name + (cond ? '' : '  -- ' + detail))
  if (!cond) fail++
}

const cost = (k: string) => control - results[k]
console.log('')
console.log('   what must stay true:')
must('a move inside a line costs nothing',
  Math.abs(cost('SAME LINE: centre-back and right-back swap')) < 0.02 &&
  Math.abs(cost('SAME LINE: left mid and centre mid swap')) < 0.02,
  'same-line swaps moved the result')
must('a centre-back at striker costs real points',
  cost('ONE man out: a centre-back in at striker') > 0.15,
  'got ' + num(cost('ONE man out: a centre-back in at striker')))
must('a striker at centre-back costs something too',
  cost('ONE man out: a striker in at centre-back') > 0.05,
  'got ' + num(cost('ONE man out: a striker in at centre-back')))
must('four men out cost more than two',
  cost('TWO men out: both strikers swap with both centre-backs') >
  cost('TWO men out: centre-back and striker swap'),
  'four cost ' + num(cost('TWO men out: both strikers swap with both centre-backs')) +
  ', two cost ' + num(cost('TWO men out: centre-back and striker swap')))
must('two men out cost more than one',
  cost('TWO men out: centre-back and striker swap') >
  cost('ONE man out: a striker in at centre-back'),
  'two cost ' + num(cost('TWO men out: centre-back and striker swap')))

console.log('')
console.log(fail === 0 ? '   all rules hold' : '   ' + fail + ' rule(s) broken')
process.exit(fail === 0 ? 0 : 1)
