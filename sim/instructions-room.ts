/**
 * Tactix FM — is there anything to instruct, outside the forward line?
 *
 *   npx --yes tsx sim/instructions-room.ts
 *   npx --yes tsx sim/instructions-room.ts --each=4000
 *
 * NO DATABASE. Players are generated in memory.
 *
 * WHAT IT ANSWERS. An instruction pays a man for the one thing it asks of
 * him, measured against his own all-round quality in his own group -- the
 * rule the forward instructions already use. That only buys a manager
 * anything if real generated players DIFFER from each other in that
 * dimension. A dimension where every CM scores the same is a control that
 * does nothing whoever holds it.
 *
 * So for each position and each candidate dimension this prints:
 *   mean   what an ordinary player of that position already carries, which
 *          is the zero an instruction has to be measured from
 *   sd     the spread -- how much a manager can actually choose between
 *   p10/p90  the man at each end of a real squad
 *
 * Read the mean as INSTRUCTION_BASELINE and the spread as the room.
 */
import { generateFor, type Tier } from '../lib/playerGenerator'
import {
  ATTRIBUTE_NAMES, QUALITIES, groupOf, playerQuality,
  type Attributes, type Group,
} from '../lib/engine/attributes'
import type { Player, Position } from '../lib/engine/types'
import { arg, num, seedRandom, TIERS } from './harness'

const EACH = arg('each', 2000)
const SEED = arg('seed', 4242)

const CANDIDATES: { group: Group; name: string }[] = [
  { group: 'ATK', name: 'creation' },
  { group: 'ATK', name: 'conversion' },
  { group: 'ATK', name: 'aerial' },
  { group: 'MID', name: 'control' },
  { group: 'MID', name: 'bite' },
  { group: 'DEF', name: 'duel' },
  { group: 'DEF', name: 'cover' },
]

const POSITIONS: Position[] = [
  'CB', 'LB', 'RB', 'LWB', 'RWB',
  'CDM', 'CM', 'CAM', 'LM', 'RM',
  'ST', 'CF', 'LW', 'RW',
]

function asPlayer(g: Record<string, unknown>, position: Position): Player {
  const attributes: Partial<Attributes> = {}
  for (const n of ATTRIBUTE_NAMES) attributes[n] = g[n] as number
  return { name: 'x', position, rating: g.rating as number, attributes }
}

/** His all-round quality in his OWN group: the reference an instruction uses. */
function selfOf(p: Player): number {
  let total = 0
  for (const q of QUALITIES[groupOf(p.position)]) total += q.share * playerQuality(p, q)
  return total
}

function stats(xs: number[]) {
  const sorted = [...xs].sort((a, b) => a - b)
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length
  const sd = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length)
  const at = (f: number) => sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))]
  return { mean, sd, p10: at(0.1), p90: at(0.9) }
}

const restore = seedRandom(SEED)
try {
  const head = ['pos', ...CANDIDATES.map((c) => `${c.name}`)]
  console.log(`${EACH} players a position, all five tiers, excess over his own group quality\n`)
  console.log(`${'pos'.padEnd(5)}${CANDIDATES.map((c) => c.name.padStart(22)).join('')}`)
  for (const pos of POSITIONS) {
    const men: Player[] = []
    for (let i = 0; i < EACH; i++) {
      const tier = TIERS[i % TIERS.length] as Tier
      men.push(asPlayer(generateFor(tier, pos as never) as unknown as Record<string, unknown>, pos))
    }
    const selves = men.map(selfOf)
    const cells: string[] = []
    for (const c of CANDIDATES) {
      const q = QUALITIES[c.group].find((x) => x.name === c.name)!
      const xs = men.map((m, i) => playerQuality(m, q) - selves[i])
      const s = stats(xs)
      cells.push(`${num(s.mean, 1)}±${num(s.sd, 1)} [${num(s.p10, 0)},${num(s.p90, 0)}]`.padStart(22))
    }
    console.log(`${pos.padEnd(5)}${cells.join('')}`)
  }
  void head
} finally {
  restore()
}
