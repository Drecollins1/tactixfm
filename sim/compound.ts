/**
 * Tactix FM — does skill compound? (chat 42)
 *
 *   npx --yes tsx sim/compound.ts
 *   npx --yes tsx sim/compound.ts --runs=40 --seasons=8
 *
 * THE QUESTION
 *
 * Everything measured so far was ONE season with a fixed squad, and it said an
 * attentive manager beats a dormant one in 64% of seasons. True, and outside
 * the margin of error -- but it also means the dormant one finishes higher
 * more than a third of the time, which is not much of a case for a game of
 * skill.
 *
 * The real argument, if there is one, is that skill COMPOUNDS. Win, earn
 * coins, buy a better player, win more. That loop is the heart of the game and
 * nobody has ever measured it. This does.
 *
 * HOW
 *
 * Two clubs start a league with THE SAME squad. Both are human, so both earn
 * coins the way the game pays them: 1,500 a win, 500 a draw, nothing for a
 * loss. The difference is what they do next:
 *
 *   attentive  gives the right team talk before every match, and between
 *              seasons spends his coins replacing his weakest starter with the
 *              best free agent he can afford
 *   dormant    does neither, and his coins pile up unspent
 *
 * Everything else is identical: same league, same fixtures, same shape, same
 * tactic. Season after season, the gap between them is the compounding.
 *
 * Prices follow the live curve in migration 007 and selling returns 70%, so
 * the money means what it means in the game.
 */

import { simulateMatch } from '../lib/engine/match-engine'
import { MORALE, moraleFromResults, rightTalk, talkWorth, type PastResult } from '../lib/morale'
import { generatePlayers, generateSquad, type GeneratedPlayer, type Tier } from '../lib/playerGenerator'
import { arg, buildTeam, num, seedRandom } from './harness'
import type { Team } from '../lib/engine/types'

const RUNS = arg('runs', 30)
const SEASONS = arg('seasons', 8)
const SEED = arg('seed', 1)
const CLUBS = 20
const TIER = (process.argv.find((a) => a.startsWith('--tier='))?.split('=')[1] ?? 'Bronze') as Tier

const ATT = 0
const DOR = 1

/** migration 007's curve, to the nearest 500 */
function priceOf(rating: number): number {
  const raw =
    rating < 60
      ? 10000 * Math.pow(3, (rating - 50) / 10)
      : rating < 70
        ? 30000 * Math.pow(80000 / 30000, (rating - 60) / 10)
        : rating < 80
          ? 80000 * Math.pow(2.5, (rating - 70) / 10)
          : 200000 * Math.pow(2.5, (rating - 80) / 10)
  return Math.round(raw / 500) * 500
}
const sellValue = (rating: number) => Math.round(priceOf(rating) * 0.7)

function schedule(n: number): [number, number][][] {
  const arr = [...Array(n).keys()]
  const first: [number, number][][] = []
  for (let r = 0; r < n - 1; r++) {
    const pairs: [number, number][] = []
    for (let i = 0; i < n / 2; i++) pairs.push(r % 2 === 0 ? [arr[i], arr[n - 1 - i]] : [arr[n - 1 - i], arr[i]])
    first.push(pairs)
    arr.splice(1, 0, arr.pop() as number)
  }
  return [...first, ...first.map((rd) => rd.map(([h, a]) => [a, h] as [number, number]))]
}

const clampMorale = (m: number) => Math.max(MORALE.floor, Math.min(MORALE.ceiling, Math.round(m)))

/**
 * Spend the summer. Sells the weakest man in the eleven and buys the best
 * free agent the coins will cover, if that is an upgrade. One signing a
 * season, which is deliberately modest -- the question is whether ANY
 * compounding happens, not how fast it can be forced.
 */
function shop(squad: GeneratedPlayer[], coins: number, market: GeneratedPlayer[]): { squad: GeneratedPlayer[]; coins: number; bought: number | null } {
  const worstIdx = squad.reduce((w, p, i) => (p.overall_rating < squad[w].overall_rating ? i : w), 0)
  const worst = squad[worstIdx]
  const purse = coins + sellValue(worst.overall_rating)

  let best: { i: number; p: GeneratedPlayer } | null = null
  market.forEach((p, i) => {
    if (priceOf(p.overall_rating) > purse) return
    if (p.overall_rating <= worst.overall_rating) return
    if (!best || p.overall_rating > best.p.overall_rating) best = { i, p }
  })
  if (!best) return { squad, coins, bought: null }

  const pick = best as { i: number; p: GeneratedPlayer }
  const next = [...squad]
  next[worstIdx] = pick.p
  market.splice(pick.i, 1)
  return { squad: next, coins: purse - priceOf(pick.p.overall_rating), bought: pick.p.overall_rating }
}

const avg = (s: GeneratedPlayer[]) => s.reduce((t, p) => t + p.overall_rating, 0) / s.length

interface Club {
  squad: GeneratedPlayer[]
  side: Team
  rating: number
  coins: number
  talks: boolean
  points: number
  recent: PastResult[]
}

const restore = seedRandom(SEED)
try {
  console.log(
    `\n${RUNS} runs of ${SEASONS} seasons, ${TIER}, a ${CLUBS}-club league ` +
      `(${RUNS * SEASONS * 380} matches).\n` +
      `Both clubs start with the SAME squad and both earn coins. One reads the\n` +
      `game and reinvests; the other does neither.\n`,
  )

  const pts: number[][] = Array.from({ length: SEASONS }, () => [])
  const gap: number[][] = Array.from({ length: SEASONS }, () => [])
  const rat: number[][] = Array.from({ length: SEASONS }, () => [])

  for (let run = 0; run < RUNS; run++) {
    const squads = Array.from({ length: CLUBS }, () => generateSquad(TIER))
    squads[DOR] = [...squads[ATT]]

    const clubs: Club[] = squads.map((squad, i) => ({
      squad,
      side: buildTeam(`C${i}`, { tier: TIER, squad, formation: '4-4-2', tactic: 'balanced' }),
      rating: 0,
      coins: 0,
      talks: i === ATT,
      points: 0,
      recent: [],
    }))

    for (let s = 0; s < SEASONS; s++) {
      for (const c of clubs) {
        c.side = buildTeam(c.side.name, { tier: TIER, squad: c.squad, formation: '4-4-2', tactic: 'balanced' })
        c.rating = c.side.players.reduce((t, p) => t + p.rating, 0) / c.side.players.length
        c.points = 0
        c.recent = []
      }

      for (const round of schedule(CLUBS)) {
        for (const [h, a] of round) {
          const d = clubs[h].rating - clubs[a].rating
          const th = clubs[h].talks ? talkWorth(rightTalk(d), d) : 0
          const ta = clubs[a].talks ? talkWorth(rightTalk(-d), -d) : 0
          const r = simulateMatch(
            { ...clubs[h].side, morale: clampMorale(moraleFromResults(clubs[h].recent) + th) },
            { ...clubs[a].side, morale: clampMorale(moraleFromResults(clubs[a].recent) + ta) },
          )
          const hw = r.homeScore > r.awayScore
          const dr = r.homeScore === r.awayScore
          clubs[h].points += hw ? 3 : dr ? 1 : 0
          clubs[a].points += !hw && !dr ? 3 : dr ? 1 : 0
          // the game pays both of them the same way
          clubs[h].coins += hw ? 1500 : dr ? 500 : 0
          clubs[a].coins += !hw && !dr ? 1500 : dr ? 500 : 0
          clubs[h].recent.unshift({ goalsFor: r.homeScore, goalsAgainst: r.awayScore })
          clubs[a].recent.unshift({ goalsFor: r.awayScore, goalsAgainst: r.homeScore })
        }
      }

      pts[s].push(clubs[ATT].points)
      gap[s].push(clubs[ATT].points - clubs[DOR].points)
      rat[s].push(clubs[ATT].rating - clubs[DOR].rating)

      // the summer: only the attentive manager spends
      const market = generatePlayers(TIER, 30)
      const done = shop(clubs[ATT].squad, clubs[ATT].coins, market)
      clubs[ATT].squad = done.squad
      clubs[ATT].coins = done.coins
    }
  }

  const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length
  const sd = (a: number[]) => {
    const m = mean(a)
    return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length)
  }

  console.log('season   points gap   +/-    rating gap   attentive finishes above')
  for (let s = 0; s < SEASONS; s++) {
    const g = gap[s]
    const margin = (1.96 * sd(g)) / Math.sqrt(g.length)
    const above = (100 * g.filter((v) => v > 0).length) / g.length
    console.log(
      `${String(s + 1).padStart(5)}   ${num(mean(g), 2).padStart(9)}  ${num(margin, 2).padStart(5)}   ` +
        `${num(mean(rat[s]), 2).padStart(10)}   ${num(above, 0).padStart(21)}%`,
    )
  }

  const first = mean(gap[0])
  const last = mean(gap[SEASONS - 1])
  console.log(
    `\nSeason 1 the gap is ${num(first, 2)} points. By season ${SEASONS} it is ${num(last, 2)}.`,
  )
  console.log(
    last > first
      ? '   The advantage grows: skill compounds.'
      : '   It does not grow: one season is as good as the game gets.',
  )
  console.log()
} finally {
  restore()
}
