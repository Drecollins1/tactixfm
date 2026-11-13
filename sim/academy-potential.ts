/**
 * Tactix FM — how common is each academy ceiling?
 *
 *   npx --yes tsx sim/academy-potential.ts
 *   npx --yes tsx sim/academy-potential.ts 200000
 *
 * PURE ARITHMETIC. It touches no database, reads no environment and writes
 * nothing. It runs generateProspect -- the real one, not a copy -- and counts
 * what comes out, so the table below is the generator's own behaviour and not
 * a restatement of the weights.
 *
 * WHY IT EXISTS. Weights are easy to write and hard to feel. "One per cent
 * exceptional" means nothing until you know it is one boy in two seasons
 * across the whole game, and that a club has a one-in-four chance of ever
 * seeing one in ten seasons. That is the number a decision can be made on.
 */

import { generateProspect, type Position, type Tier } from '../lib/playerGenerator'
import { POTENTIAL_BANDS, bandOf, INTAKE, ACADEMY_CAP } from '../lib/academy'

const N = Number(process.argv[2] ?? 100000)
const TIERS: Tier[] = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Elite']
const POSITIONS: Position[] = ['GK', 'CB', 'LB', 'RB', 'CDM', 'CM', 'CAM', 'LM', 'RM', 'ST', 'CF', 'LW', 'RW']

const pct = (n: number, of: number) => `${((100 * n) / of).toFixed(2)}%`
const pad = (s: string | number, n: number) => String(s).padStart(n)

say(`THE WEIGHTS, as written in lib/academy.ts`)
say()
say('   band          ceiling   weight   share')
say('   ------------  --------  -------  ------')
const total = POTENTIAL_BANDS.reduce((n, b) => n + b.weight, 0)
for (const b of POTENTIAL_BANDS) {
  say(
    `   ${b.name.padEnd(12)}  ${pad(b.min, 2)}-${pad(b.max, 2)}     ${pad(b.weight, 5)}   ${pad(pct(b.weight, total), 6)}`,
  )
}
say()
say('   A ceiling is never below the boy’s own ability, and never less than')
say('   four above it, so a high-tier prospect who draws a low band is lifted')
say('   to his ability + 4. That is the only thing tier changes.')

for (const tier of TIERS) {
  const counts = new Map<string, number>()
  const byTen = new Map<number, number>()
  let sumPot = 0
  let sumRating = 0
  let atOrAbove80 = 0
  let atOrAbove90 = 0
  let lowestGap = 99

  for (let i = 0; i < N; i += 1) {
    const p = generateProspect(tier, POSITIONS[i % POSITIONS.length])
    const pot = p.potential_rating
    sumPot += pot
    sumRating += p.overall_rating
    counts.set(bandOf(pot), (counts.get(bandOf(pot)) ?? 0) + 1)
    const decade = Math.floor(pot / 10) * 10
    byTen.set(decade, (byTen.get(decade) ?? 0) + 1)
    if (pot >= 80) atOrAbove80 += 1
    if (pot >= 90) atOrAbove90 += 1
    lowestGap = Math.min(lowestGap, pot - p.overall_rating)
    if (pot < p.overall_rating) throw new Error('a ceiling below the ability: ' + JSON.stringify(p))
    if (pot > 99) throw new Error('a ceiling above 99: ' + pot)
  }

  say()
  say(`${tier.toUpperCase()}  --  ${N.toLocaleString('en-GB')} generated`)
  say('-'.repeat(40))
  say(`   mean ability ${(sumRating / N).toFixed(1)}, mean ceiling ${(sumPot / N).toFixed(1)}, smallest gap ${lowestGap}`)
  say()
  for (const b of POTENTIAL_BANDS) {
    const n = counts.get(b.name) ?? 0
    say(`   ${b.name.padEnd(12)} ${pad(n, 7)}  ${pad(pct(n, N), 7)}`)
  }
  const below = counts.get('Below the bands') ?? 0
  if (below > 0) say(`   ${'(below 55)'.padEnd(12)} ${pad(below, 7)}  ${pad(pct(below, N), 7)}`)

  say()
  say('   by decade:')
  for (const d of [40, 50, 60, 70, 80, 90]) {
    const n = byTen.get(d) ?? 0
    const bar = '#'.repeat(Math.round((60 * n) / N))
    say(`   ${d}s ${pad(pct(n, N), 7)} ${bar}`)
  }
  say()
  say(`   80 or better: ${pct(atOrAbove80, N)}      90 or better: ${pct(atOrAbove90, N)}`)

  // what a manager actually experiences
  const p80 = atOrAbove80 / N
  const p90 = atOrAbove90 / N
  const inSeason = (p: number) => 1 - (1 - p) ** INTAKE
  const inTen = (p: number) => 1 - (1 - p) ** (INTAKE * 10)
  say(`   a club's ${INTAKE}-boy intake contains one of 80+: ${(100 * inSeason(p80)).toFixed(1)}%`)
  say(`   ... one of 90+: ${(100 * inSeason(p90)).toFixed(2)}%`)
  say(`   over ten seasons (${INTAKE * 10} boys): 80+ ${(100 * inTen(p80)).toFixed(1)}%, 90+ ${(100 * inTen(p90)).toFixed(1)}%`)
}

say()
say('ACROSS THE WHOLE GAME, at 16 human clubs')
say('-'.repeat(40))
const perSeason = 16 * INTAKE
say(`   ${perSeason} prospects a season (a season is one week)`)
say(`   about ${(perSeason * 0.17).toFixed(1)} of them top out at 80 or better`)
say(`   about ${(perSeason * 0.01).toFixed(2)} of them at 90 or better -- roughly one every two seasons`)
say()
say(`   An academy holds ${ACADEMY_CAP}, so a manager chooses which to keep.`)

function say(s = '') {
  console.log(s)
}
