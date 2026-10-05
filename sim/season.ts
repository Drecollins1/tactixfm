/**
 * Tactix FM — an attentive manager against a dormant one, over a season
 * (chat 42)
 *
 *   npx --yes tsx sim/season.ts
 *   npx --yes tsx sim/season.ts --seasons=60 --tier=Silver
 *
 * This is the question morale exists to answer, in Ola's words: managers who
 * never log in were being promoted while managers who turned up every day
 * finished 8th and 15th.
 *
 * So it plays whole seasons of a real 20-club league -- 38 rounds, double
 * round robin, home and away -- and puts two clubs in it with THE SAME SQUAD,
 * the same shape and the same tactic. The only difference between them is that
 * one gives a team talk before every match and the other never turns up.
 * Everyone else is a club nobody is managing.
 *
 * It has to be a season rather than a pile of separate matches, because
 * results feed morale: a win lifts a side and the lift helps it win again.
 * That compounding is the thing most likely to run away, and it only shows up
 * when matches are played in order.
 *
 * Reported at the end: points, finishing position, and how often the attentive
 * manager finishes above the dormant one. That last number was 50% before
 * morale existed, because nothing in the engine could tell them apart.
 */

import { simulateMatch } from '../lib/engine/match-engine'
import { MORALE, moraleFromResults, rightTalk, talkWorth, type PastResult } from '../lib/morale'
import { generateSquad, type GeneratedPlayer, type Tier } from '../lib/playerGenerator'
import { arg, buildTeam, num, seedRandom } from './harness'
import type { Team } from '../lib/engine/types'

const SEASONS = arg('seasons', 40)
const SEED = arg('seed', 1)
const CLUBS = 20
const TIER = (process.argv.find((a) => a.startsWith('--tier='))?.split('=')[1] ?? 'Bronze') as Tier

const ATTENTIVE = 0
const DORMANT = 1

/** 19 rounds of a 20-club round robin by the circle method, then the reverse fixtures. */
function schedule(n: number): [number, number][][] {
  const arr = [...Array(n).keys()]
  const first: [number, number][][] = []
  for (let r = 0; r < n - 1; r++) {
    const pairs: [number, number][] = []
    for (let i = 0; i < n / 2; i++) {
      const a = arr[i]
      const b = arr[n - 1 - i]
      // alternate so nobody is always at home
      pairs.push(r % 2 === 0 ? [a, b] : [b, a])
    }
    first.push(pairs)
    arr.splice(1, 0, arr.pop() as number)
  }
  return [...first, ...first.map((round) => round.map(([h, a]) => [a, h] as [number, number]))]
}

interface Standing {
  played: number
  points: number
  goalsFor: number
  goalsAgainst: number
  recent: PastResult[] // most recent first
  moraleSum: number
}

function playSeason(): { table: Standing[]; order: number[] } {
  // Every club gets a squad for the season. The attentive and dormant clubs
  // get THE SAME one, so nothing but behaviour separates them.
  const squads: GeneratedPlayer[][] = []
  for (let i = 0; i < CLUBS; i++) squads.push(generateSquad(TIER))
  squads[DORMANT] = squads[ATTENTIVE]

  const sides: Team[] = squads.map((squad, i) =>
    buildTeam(`Club ${i}`, { tier: TIER, squad, formation: '4-4-2', tactic: 'balanced' }),
  )
  const xiAvg = sides.map((t) => t.players.reduce((s, p) => s + p.rating, 0) / t.players.length)

  const table: Standing[] = sides.map(() => ({
    played: 0, points: 0, goalsFor: 0, goalsAgainst: 0, recent: [], moraleSum: 0,
  }))

  for (const round of schedule(CLUBS)) {
    for (const [h, a] of round) {
      const gapHome = xiAvg[h] - xiAvg[a]

      // the talk: only a manager who is there gives one, and it dies at kickoff
      const talkHome = h === ATTENTIVE ? talkWorth(rightTalk(gapHome), gapHome) : 0
      const talkAway = a === ATTENTIVE ? talkWorth(rightTalk(-gapHome), -gapHome) : 0

      const moraleHome = clampMorale(moraleFromResults(table[h].recent) + talkHome)
      const moraleAway = clampMorale(moraleFromResults(table[a].recent) + talkAway)

      const r = simulateMatch(
        { ...sides[h], morale: moraleHome },
        { ...sides[a], morale: moraleAway },
      )

      record(table[h], r.homeScore, r.awayScore, moraleHome)
      record(table[a], r.awayScore, r.homeScore, moraleAway)
    }
  }

  const order = [...Array(CLUBS).keys()].sort((x, y) => {
    const d =
      table[y].points - table[x].points ||
      table[y].goalsFor - table[y].goalsAgainst - (table[x].goalsFor - table[x].goalsAgainst) ||
      table[y].goalsFor - table[x].goalsFor
    return d
  })
  return { table, order }
}

function clampMorale(m: number): number {
  return Math.max(MORALE.floor, Math.min(MORALE.ceiling, Math.round(m)))
}

function record(s: Standing, scored: number, conceded: number, morale: number) {
  s.played++
  s.goalsFor += scored
  s.goalsAgainst += conceded
  s.points += scored > conceded ? 3 : scored === conceded ? 1 : 0
  s.recent.unshift({ goalsFor: scored, goalsAgainst: conceded })
  s.moraleSum += morale
}

// --------------------------------------------------------------------- run

const restore = seedRandom(SEED)
try {
  console.log(
    `\n${SEASONS} seasons of a ${CLUBS}-club ${TIER} league, 38 rounds each ` +
      `(${SEASONS * 380} matches), seed ${SEED}.\n` +
      `The attentive and dormant clubs share one squad; only behaviour differs.\n`,
  )

  const att = { points: 0, position: 0, morale: 0, promoted: 0, relegated: 0 }
  const dor = { points: 0, position: 0, morale: 0, promoted: 0, relegated: 0 }
  let attHigher = 0
  /**
   * The two clubs share a squad and a league, so each season gives a PAIRED
   * comparison: the same fixtures, the same opponents, the same dice. Taking
   * the difference season by season cancels nearly all of the noise that
   * swamps two separate averages.
   */
  const diffs: number[] = []

  for (let s = 0; s < SEASONS; s++) {
    const { table, order } = playSeason()
    const posOf = (club: number) => order.indexOf(club) + 1

    for (const [club, acc] of [[ATTENTIVE, att], [DORMANT, dor]] as const) {
      acc.points += table[club].points
      acc.position += posOf(club)
      acc.morale += table[club].moraleSum / table[club].played
      if (posOf(club) <= 3) acc.promoted++
      if (posOf(club) >= 18) acc.relegated++
    }
    if (posOf(ATTENTIVE) < posOf(DORMANT)) attHigher++
    diffs.push(table[ATTENTIVE].points - table[DORMANT].points)
  }

  const row = (label: string, a: typeof att) =>
    `  ${label.padEnd(10)} ${num(a.points / SEASONS, 1).padStart(6)}   ` +
    `${num(a.position / SEASONS, 1).padStart(8)}   ${num(a.morale / SEASONS, 1).padStart(6)}   ` +
    `${num((100 * a.promoted) / SEASONS, 0).padStart(7)}%   ${num((100 * a.relegated) / SEASONS, 0).padStart(9)}%`

  console.log('             points   position   morale   top 3   bottom 3')
  console.log('  ' + '-'.repeat(62))
  console.log(row('attentive', att))
  console.log(row('dormant', dor))

  const p = attHigher / SEASONS
  const shareMargin = 1.96 * Math.sqrt((p * (1 - p)) / SEASONS)

  // paired difference in points, season by season
  const gap = diffs.reduce((s, d) => s + d, 0) / SEASONS
  const spread = diffs.reduce((s, d) => s + (d - gap) ** 2, 0) / SEASONS
  const gapMargin = 1.96 * Math.sqrt(spread / SEASONS)

  console.log(
    `\n  Points a season, attentive minus dormant: ${gap > 0 ? '+' : ''}${num(gap, 2)} ` +
      `+/-${num(gapMargin, 2)}`,
  )
  console.log(
    `  He finished above the dormant one in ${num(100 * p, 0)}% of seasons ` +
      `(+/-${num(100 * shareMargin, 0)}).`,
  )

  const real = Math.abs(gap) > gapMargin
  console.log(
    real
      ? `  Turning up is worth something, and it is outside the margin of error.`
      : `  *** Not outside the margin of error. Either the dial is too small or\n` +
        `      there are not enough seasons here to tell. ***`,
  )
  console.log()
} finally {
  restore()
}
