/**
 * Tactix FM — the measuring harness (chat 42)
 *
 * The engine is tuned by measurement, not by feel: the formations were
 * balanced to within 48.9–51.1% of the points available over 3,000 matches per
 * pairing, and the nine quality knobs in TUNE were fitted until a point of any
 * quality was worth the same as a point of any other. The scripts that did all
 * of that lived in a chat sandbox and were never committed, so by chat 42 none
 * of those numbers could be re-derived and anything new added to the engine
 * would have been balanced by guesswork.
 *
 * This is that harness, rebuilt in the repo where it belongs. It plays matches
 * with the REAL player generator and the REAL engine, so what it measures is
 * what managers get.
 *
 * Two things it does that the originals did not:
 *
 *   - EVERY RUN IS SEEDED. The same seed gives the same matches, so after a
 *     change you can tell a real difference from a lucky one. Without this,
 *     3,000 matches still move 0.05 goals a game on the dice alone.
 *   - HEAD TO HEAD REPORTS A MARGIN OF ERROR. A 52% win rate over 500 matches
 *     means nothing; over 20,000 it means something. The number says which.
 */

import {
  generateAtPositions,
  rescaleAttributes,
  generateSquad,
  type GeneratedPlayer,
  type Tier,
} from '../lib/playerGenerator'
import { simulateMatch, FORMATIONS, DEFAULT_FORMATION } from '../lib/engine/match-engine'
import { ATTRIBUTE_NAMES, archetypeOf, groupOf } from '../lib/engine/attributes'
import type { Player, Position, Tactic, Team } from '../lib/engine/types'

export const TIERS: Tier[] = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Elite']
export const FORMATION_NAMES = Object.keys(FORMATIONS)

// ------------------------------------------------------------------ the dice

/**
 * Make Math.random repeatable for the duration of a run (mulberry32).
 *
 * The generator and the engine both reach for Math.random directly, so seeding
 * it here is what makes a whole measurement reproducible. Returns the function
 * that puts the real Math.random back; always call it.
 */
export function seedRandom(seed: number): () => void {
  const original = Math.random
  let s = seed >>> 0
  Math.random = () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return () => {
    Math.random = original
  }
}

// ------------------------------------------------------------------ squads

/**
 * `plain` leaves the attributes off.
 *
 * The engine treats a player without them as an average one of his rating and
 * says so in types.ts: "a team loaded without it behaves exactly as it did
 * before". That makes it a switch back to how the engine played in chat 39,
 * before attributes existed -- which is the only way to tell a change in the
 * engine apart from a change in the measuring.
 */
export type Attrs = 'real' | 'uniform' | 'none'

function toEnginePlayer(g: GeneratedPlayer, attrs: Attrs = 'real'): Player {
  const player: Player = {
    name: g.name,
    position: g.position as Position,
    rating: g.overall_rating,
    profile: g.profile,
    freshness: 100,
  }
  if (attrs === 'uniform') {
    /**
     * Attributes PRESENT but carrying no edge: every man is the archetype for
     * his position, rescaled so his group strength lands on his own rating.
     *
     * This is the bisect between the two ways attributes could be costing
     * goals. If a uniform side scores what a side with no attributes at all
     * scores, then the loss comes from players DIFFERING from each other. If
     * it still scores less, the attribute path itself reads a player lower
     * than his rating and the fault is in the calibration.
     */
    player.attributes = rescaleAttributes(
      g.position as never,
      archetypeOf(g.position as Position),
      g.overall_rating,
    )
  } else if (attrs === 'real') {
    const attributes: Record<string, number> = {}
    for (const name of ATTRIBUTE_NAMES) attributes[name] = g[name]
    player.attributes = attributes
  }
  return player
}

/**
 * The best legal XI for a shape: the strongest keeper, then the strongest
 * players in each line, exactly as the formation demands.
 *
 * This is deliberately the same decision a sensible manager makes, so a
 * measurement is not flattered by a squad no one would field. AI_SQUAD_SHAPE
 * carries 3 GK / 8 DEF / 9 MID / 5 ATK, which covers every shape in
 * FORMATIONS, so no line can come up short.
 */
export function bestXI(squad: GeneratedPlayer[], formation: string, attrs: Attrs = "real"): Player[] {
  const shape = (FORMATIONS[formation] ?? FORMATIONS[DEFAULT_FORMATION]).shape
  const byGroup = { GK: [], DEF: [], MID: [], ATK: [] } as Record<string, GeneratedPlayer[]>
  for (const p of squad) byGroup[groupOf(p.position as Position)].push(p)
  for (const group of Object.keys(byGroup)) {
    byGroup[group].sort((a, b) => b.overall_rating - a.overall_rating)
  }
  const want: [string, number][] = [
    ['GK', 1],
    ['DEF', shape.def],
    ['MID', shape.mid],
    ['ATK', shape.fwd],
  ]
  const xi: Player[] = []
  for (const [group, count] of want) {
    const line = byGroup[group].slice(0, count)
    if (line.length < count) {
      throw new Error(
        `${formation} wants ${count} ${group} but the squad has ${byGroup[group].length}`,
      )
    }
    for (const p of line) xi.push(toEnginePlayer(p, attrs))
  }
  return xi
}

/**
 * A natural XI for each shape, every man in a position of his own.
 *
 * Needed because picking the best XI out of a 25-man squad is not a fair test
 * of a SHAPE: AI_SQUAD_SHAPE carries 9 midfielders and only 5 forwards, so
 * 4-5-1 picks its five from a deep pool while 4-3-3 has to use three of the
 * five forwards there are. That difference belongs to the squad, not to the
 * formation, and it has to be taken out before any shape can be called
 * stronger than another.
 */
export const FORMATION_XI: Record<string, Position[]> = {
  '4-4-2':   ['GK','CB','CB','LB','RB','CM','CM','LM','RM','ST','ST'],
  '4-3-3':   ['GK','CB','CB','LB','RB','CDM','CM','CM','LW','ST','RW'],
  '3-5-2':   ['GK','CB','CB','CB','CDM','CM','CM','LM','RM','ST','ST'],
  '5-3-2':   ['GK','CB','CB','CB','LB','RB','CDM','CM','CM','ST','ST'],
  '4-2-3-1': ['GK','CB','CB','LB','RB','CDM','CDM','CAM','LM','RM','ST'],
  '4-5-1':   ['GK','CB','CB','LB','RB','CDM','CM','CM','LM','RM','ST'],
  '5-4-1':   ['GK','CB','CB','CB','LB','RB','CDM','CM','LM','RM','ST'],
}

export interface SideSpec {
  tier: Tier
  formation?: string
  tactic?: Tactic
  stadium?: number
  /** reuse one squad for every match instead of generating a fresh one */
  squad?: GeneratedPlayer[]
  /** field the side without attributes, i.e. how the engine played in chat 39 */
  plain?: boolean
  /**
   * 'real' (default) their own attributes; 'none' none at all, the chat-39
   * engine; 'uniform' attributes present but every man the archetype for his
   * position, so nobody differs from anybody. `plain: true` means 'none'.
   */
  attrs?: Attrs
  /** build the XI at the shape's own positions instead of picking from a squad */
  tailored?: boolean
  /** how settled the side is, 0-100; absent means 50 and changes nothing */
  morale?: number
}

export function buildTeam(name: string, spec: SideSpec): Team {
  const formation = spec.formation ?? DEFAULT_FORMATION
  const attrs: Attrs = spec.attrs ?? (spec.plain ? 'none' : 'real')
  const players = spec.tailored
    ? generateAtPositions(spec.tier, FORMATION_XI[formation] as never).map((p) =>
        toEnginePlayer(p, attrs),
      )
    : bestXI(spec.squad ?? generateSquad(spec.tier), formation, attrs)
  return {
    name,
    formation,
    tactic: spec.tactic ?? 'balanced',
    stadium: spec.stadium ?? 1,
    morale: spec.morale,
    players,
  }
}

// ------------------------------------------------------------------ running

export interface Totals {
  matches: number
  homeWins: number
  draws: number
  awayWins: number
  homeGoals: number
  awayGoals: number
  nilNil: number
  shots: number
  corners: number
  yellows: number
  reds: number
  moments: number
}

const emptyTotals = (): Totals => ({
  matches: 0, homeWins: 0, draws: 0, awayWins: 0,
  homeGoals: 0, awayGoals: 0, nilNil: 0,
  shots: 0, corners: 0, yellows: 0, reds: 0, moments: 0,
})

/**
 * Play `matches` games of home vs away and add up what happened.
 *
 * Fresh squads are generated for every match unless a spec carries its own,
 * because one unlucky squad repeated 3,000 times is one sample, not 3,000.
 */
export function play(matches: number, home: SideSpec, away: SideSpec): Totals {
  const t = emptyTotals()
  for (let i = 0; i < matches; i++) {
    const h = buildTeam('Home', home)
    const a = buildTeam('Away', away)
    const r = simulateMatch(h, a)
    t.matches++
    t.homeGoals += r.homeScore
    t.awayGoals += r.awayScore
    if (r.winner === 'home') t.homeWins++
    else if (r.winner === 'away') t.awayWins++
    else t.draws++
    if (r.homeScore === 0 && r.awayScore === 0) t.nilNil++
    t.shots += r.stats.home.shots + r.stats.away.shots
    t.corners += r.stats.home.corners + r.stats.away.corners
    t.yellows += r.stats.home.yellowCards + r.stats.away.yellowCards
    t.reds += r.stats.home.redCards + r.stats.away.redCards
    t.moments += r.events.length
  }
  return t
}

export interface Profile {
  goalsPerMatch: number
  homeWinPct: number
  drawPct: number
  awayWinPct: number
  nilNilPct: number
  shotsPerMatch: number
  cornersPerMatch: number
  cardsPerMatch: number
  momentsPerMatch: number
}

export function profileOf(t: Totals): Profile {
  const per = (n: number) => n / t.matches
  const pct = (n: number) => (100 * n) / t.matches
  return {
    goalsPerMatch: per(t.homeGoals + t.awayGoals),
    homeWinPct: pct(t.homeWins),
    drawPct: pct(t.draws),
    awayWinPct: pct(t.awayWins),
    nilNilPct: pct(t.nilNil),
    shotsPerMatch: per(t.shots),
    cornersPerMatch: per(t.corners),
    cardsPerMatch: per(t.yellows + t.reds),
    momentsPerMatch: per(t.moments),
  }
}

// ------------------------------------------------------------- head to head

export interface HeadToHead {
  matches: number
  /** share of the points available that side A took, 50 means dead level */
  pointsSharePct: number
  /** 95% margin of error on that share, in points */
  marginPct: number
  /** true when the gap is wider than the margin of error */
  significant: boolean
  aWins: number
  draws: number
  bWins: number
  aGoalsPerMatch: number
  bGoalsPerMatch: number
}

/**
 * How much better is A than B?
 *
 * Every pairing is played twice, once with A at home and once with B at home,
 * so the home advantage cancels and what is left is the sides themselves.
 *
 * The answer is A's share of the points available (3 a win, 1 a draw), with a
 * 95% margin of error from the spread of the match results. `significant` is
 * the only honest way to read it: if a 51% share carries a margin of 1.4, A
 * and B are level and the extra 1% is the dice.
 */
export function headToHead(pairs: number, a: SideSpec, b: SideSpec): HeadToHead {
  const home = play(pairs, a, b)
  const away = play(pairs, b, a)

  const aWins = home.homeWins + away.awayWins
  const bWins = home.awayWins + away.homeWins
  const draws = home.draws + away.draws
  const matches = home.matches + away.matches

  const aPoints = 3 * aWins + draws
  const bPoints = 3 * bWins + draws

  /**
   * A DRAW AWARDS TWO POINTS, NOT THREE.
   *
   * This divided by 3 * matches until the morale run showed a side on 50
   * taking 45.3% against an identical side on 50. Every match with a draw in
   * it leaves a point unawarded, so the whole pool is smaller than 3 a match
   * and every share came out about 3.5 points low.
   *
   * On its own that was only an offset, but formations.ts adds `share` to one
   * shape and `100 - share` to the other, so whichever shape came FIRST in the
   * list was biased down and whichever came LAST was biased up. 4-4-2 is first
   * and 4-5-1 is last, which is exactly the order it reported. The fix is to
   * divide by the points actually awarded. See sim/selftest.ts.
   */
  const share = aPoints / (aPoints + bPoints)

  // A's points per match are 3 / 1 / 0; the margin comes from their spread
  const meanA = aPoints / matches
  const varianceA =
    (aWins * (3 - meanA) ** 2 + draws * (1 - meanA) ** 2 + bWins * (0 - meanA) ** 2) / matches
  const perMatchPool = (aPoints + bPoints) / matches
  const margin = (1.96 * Math.sqrt(varianceA / matches)) / perMatchPool

  return {
    matches,
    pointsSharePct: 100 * share,
    marginPct: 100 * margin,
    significant: Math.abs(share - 0.5) > margin,
    aWins,
    draws,
    bWins,
    aGoalsPerMatch: (home.homeGoals + away.awayGoals) / matches,
    bGoalsPerMatch: (home.awayGoals + away.homeGoals) / matches,
  }
}

// ------------------------------------------------------------------ output

export const pct = (n: number) => `${n.toFixed(1)}%`
export const num = (n: number, dp = 2) => n.toFixed(dp)

export function arg(name: string, fallback: number): number {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  if (!hit) return fallback
  const value = Number(hit.split('=')[1])
  return Number.isFinite(value) ? value : fallback
}
