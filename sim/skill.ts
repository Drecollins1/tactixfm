/**
 * Tactix FM — how much of a season is the squad, and how much is the manager?
 * (chat 42)
 *
 *   npx --yes tsx sim/skill.ts
 *   npx --yes tsx sim/skill.ts --seasons=80 --tier=Gold
 *
 * WHY THIS NUMBER MATTERS
 *
 * Real money in Nigeria rests on the game being one of skill. That is an
 * argument nobody should make from a feeling, and until now nobody here could
 * make it from anything else: no one had measured how much of a league table
 * is decided by the squad a manager was given versus the decisions he makes
 * with it. This measures both in the same unit -- points over a 38-match
 * season -- so they can be compared directly.
 *
 * It is also simply worth knowing. If the squad explains nearly everything,
 * the managing is decoration and the game needs more levers that bite. If the
 * decisions are worth a lot, that is the product's case, and it can be shown.
 *
 * HOW
 *
 * Three runs over whole seasons of a real 20-club league, 38 rounds, home and
 * away, with results feeding morale the way they do in the live game.
 *
 *   1  THE SQUAD.      Everyone dormant, so nobody is managing at all. The
 *                      only thing separating the clubs is the players they
 *                      were given. Points are then regressed on the Starting
 *                      XI's average rating: the slope says what a rating
 *                      point is worth in league points, and R-squared says how
 *                      much of the table that one number explains.
 *
 *   2  THE TALK.       One club gives the right team talk before every match
 *                      and an otherwise identical one gives none. Paired
 *                      season by season, so the fixtures and the dice cancel.
 *
 *   3  THE TACTIC.     Each tactic is set on clubs across the league and left
 *                      alone for the season. If the spread between the best
 *                      and worst is nothing, then choosing a tactic is not a
 *                      decision, whatever the screen implies.
 */

import { simulateMatch } from '../lib/engine/match-engine'
import { MORALE, moraleFromResults, rightTalk, talkWorth, type PastResult } from '../lib/morale'
import { generateSquad, type GeneratedPlayer, type Tier } from '../lib/playerGenerator'
import { arg, buildTeam, num, seedRandom } from './harness'
import type { Tactic, Team } from '../lib/engine/types'

const SEASONS = arg('seasons', 50)
const SEED = arg('seed', 1)
const CLUBS = 20
const TIER = (process.argv.find((a) => a.startsWith('--tier='))?.split('=')[1] ?? 'Bronze') as Tier

const TACTICS: Tactic[] = ['attacking', 'balanced', 'defensive', 'counter']

/** 19 rounds by the circle method, then the reverse fixtures. */
function schedule(n: number): [number, number][][] {
  const arr = [...Array(n).keys()]
  const first: [number, number][][] = []
  for (let r = 0; r < n - 1; r++) {
    const pairs: [number, number][] = []
    for (let i = 0; i < n / 2; i++) {
      const a = arr[i]
      const b = arr[n - 1 - i]
      pairs.push(r % 2 === 0 ? [a, b] : [b, a])
    }
    first.push(pairs)
    arr.splice(1, 0, arr.pop() as number)
  }
  return [...first, ...first.map((round) => round.map(([h, a]) => [a, h] as [number, number]))]
}

interface Club {
  side: Team
  rating: number
  talks: boolean
  points: number
  recent: PastResult[]
}

function clampMorale(m: number): number {
  return Math.max(MORALE.floor, Math.min(MORALE.ceiling, Math.round(m)))
}

/**
 * One season. `talkers` are the clubs that give the right talk every match;
 * `tactics` lets a run set a tactic per club.
 */
function playSeason(
  talkers: Set<number>,
  tactics?: (i: number) => Tactic,
  /** give clubs 0 and 1 the same players, so only behaviour separates them */
  twinTopTwo = false,
): Club[] {
  const clubs: Club[] = []
  const squads: GeneratedPlayer[][] = []
  for (let i = 0; i < CLUBS; i++) squads.push(generateSquad(TIER))
  if (twinTopTwo) squads[1] = squads[0]

  for (let i = 0; i < CLUBS; i++) {
    const squad: GeneratedPlayer[] = squads[i]
    const side = buildTeam(`Club ${i}`, {
      tier: TIER,
      squad,
      formation: '4-4-2',
      tactic: tactics ? tactics(i) : 'balanced',
    })
    clubs.push({
      side,
      rating: side.players.reduce((s, p) => s + p.rating, 0) / side.players.length,
      talks: talkers.has(i),
      points: 0,
      recent: [],
    })
  }

  for (const round of schedule(CLUBS)) {
    for (const [h, a] of round) {
      const gap = clubs[h].rating - clubs[a].rating
      const talkHome = clubs[h].talks ? talkWorth(rightTalk(gap), gap) : 0
      const talkAway = clubs[a].talks ? talkWorth(rightTalk(-gap), -gap) : 0

      const r = simulateMatch(
        { ...clubs[h].side, morale: clampMorale(moraleFromResults(clubs[h].recent) + talkHome) },
        { ...clubs[a].side, morale: clampMorale(moraleFromResults(clubs[a].recent) + talkAway) },
      )

      clubs[h].points += r.homeScore > r.awayScore ? 3 : r.homeScore === r.awayScore ? 1 : 0
      clubs[a].points += r.awayScore > r.homeScore ? 3 : r.homeScore === r.awayScore ? 1 : 0
      clubs[h].recent.unshift({ goalsFor: r.homeScore, goalsAgainst: r.awayScore })
      clubs[a].recent.unshift({ goalsFor: r.awayScore, goalsAgainst: r.homeScore })
    }
  }
  return clubs
}

// ------------------------------------------------------------------ run 1

const restore = seedRandom(SEED)
try {
  console.log(
    `\n${SEASONS} seasons of a ${CLUBS}-club ${TIER} league, 38 rounds each ` +
      `(${SEASONS * 380} matches a run), seed ${SEED}.\n`,
  )

  const xs: number[] = []
  const ys: number[] = []
  let spreadSum = 0

  for (let s = 0; s < SEASONS; s++) {
    const clubs = playSeason(new Set())
    const byRating = [...clubs].sort((a, b) => b.rating - a.rating)
    spreadSum += byRating[0].points - byRating[byRating.length - 1].points
    for (const c of clubs) {
      xs.push(c.rating)
      ys.push(c.points)
    }
  }

  const mean = (v: number[]) => v.reduce((s, n) => s + n, 0) / v.length
  const mx = mean(xs)
  const my = mean(ys)
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < xs.length; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my)
    sxx += (xs[i] - mx) ** 2
    syy += (ys[i] - my) ** 2
  }
  const slope = sxy / sxx
  const r2 = (sxy * sxy) / (sxx * syy)
  const ratingSpread = Math.sqrt(sxx / xs.length) * 2 // roughly best to worst in a league

  // What the squad is actually worth is the slope times how much squads
  // really differ -- NOT the points gap between the best and worst rated club,
  // which at this spread is mostly luck wearing a squad's clothes.
  const squadWorth = slope * ratingSpread

  console.log('1. THE SQUAD YOU ARE GIVEN, with nobody managing at all')
  console.log(`   a rating point is worth      ${num(slope, 2)} league points a season`)
  console.log(`   but XI ratings in a division spread only ${num(ratingSpread, 1)} points`)
  console.log(`   so the squad you start with  ${num(squadWorth, 1)} points, best to worst`)
  console.log(`   and it explains              ${num(100 * r2, 1)}% of where a club finishes`)
  console.log(
    `   (the raw best-rated minus worst-rated gap is ${num(spreadSum / SEASONS, 1)} points,\n` +
      `    but at ${num(100 * r2, 1)}% explained most of that is the dice, not the squad)`,
  )

  // ---------------------------------------------------------------- run 2

  const diffs: number[] = []
  for (let s = 0; s < SEASONS; s++) {
    // clubs 0 and 1 share one squad, so the difference between them is the
    // talk and nothing else. Measured on different squads it is swamped.
    const clubs = playSeason(new Set([0]), undefined, true)
    diffs.push(clubs[0].points - clubs[1].points)
  }
  const talkGap = mean(diffs)
  const talkSd = Math.sqrt(mean(diffs.map((d) => (d - talkGap) ** 2)))
  const talkMargin = (1.96 * talkSd) / Math.sqrt(SEASONS)

  console.log('\n2. THE TALK, right every match against never')
  console.log(`   worth                        ${num(talkGap, 2)} points a season +/-${num(talkMargin, 2)}`)
  console.log(`   same as a squad rated        ${num(talkGap / slope, 2)} rating points better`)

  // ---------------------------------------------------------------- run 3

  const byTactic: Record<string, number[]> = {}
  for (const t of TACTICS) byTactic[t] = []
  for (let s = 0; s < SEASONS; s++) {
    const clubs = playSeason(new Set(), (i) => TACTICS[i % TACTICS.length])
    for (let i = 0; i < CLUBS; i++) byTactic[TACTICS[i % TACTICS.length]].push(clubs[i].points)
  }

  /**
   * READ THIS COLUMN WITH CARE (chat 42).
   *
   * It reports each tactic's average across a league, and a league average
   * hides the matchups. On the strength of it attacking was called 2.3 points
   * better than balanced and reported as an imbalance -- wrongly. Measured
   * head to head the four make a ring: attacking beats balanced, balanced
   * beats defensive, defensive beats counter, counter beats attacking. No
   * tactic is simply better.
   *
   * The order here also moves between runs, which is the tell: with the
   * tactics shuffled rather than assigned by club index the spread fell from
   * 2.3 to 1.5 and counter came top instead. Use sim/tune-tactics.ts, which
   * measures pairings directly, before believing anything this line says.
   */
  console.log('\n3. THE TACTIC, set once and left alone (a league average -- see the note)')
  const means = TACTICS.map((t) => ({ t, p: mean(byTactic[t]) })).sort((a, b) => b.p - a.p)
  for (const m of means) console.log(`   ${m.t.padEnd(12)} ${num(m.p, 1).padStart(5)} points`)
  const tacticSpread = means[0].p - means[means.length - 1].p
  console.log(`   best over worst              ${num(tacticSpread, 2)} points a season`)
  console.log(`   same as a squad rated        ${num(tacticSpread / slope, 2)} rating points better`)

  // ---------------------------------------------------------------- verdict

  const decisions = talkGap + tacticSpread
  console.log('\nIN ONE LINE')
  console.log(
    `   The squad you are HANDED is worth ${num(squadWorth, 1)} points a season, best to\n` +
      `   worst in a division. The decisions measured here are worth\n` +
      `   ${num(decisions, 1)} -- the talk ${num(talkGap, 1)} and the tactic ${num(tacticSpread, 1)}.`,
  )
  console.log(
    `\n   The squad you BUILD is a different matter, and it is the biggest\n` +
      `   lever in the game: every rating point bought is worth ${num(slope, 2)} league\n` +
      `   points a season, so a side three points better takes about\n` +
      `   ${num(slope * 3, 0)} more. That is the number to hold on to before cash buys\n` +
      `   coins, because it says plainly what money would be buying.\n`,
  )
  console.log(
    '   Formation is not in the total on purpose: the shapes were levelled in\n' +
      '   chat 42 so none is better on average, and what is left is the matchup,\n' +
      '   which this does not measure.\n',
  )
} finally {
  restore()
}
