/**
 * Tactix FM — was Da Newbreed FC 0-1 Arsenal a fair result or a broken one?
 *
 * Ola watched the recording and did not believe it: 59% of the ball, 20
 * shots, 8 on target, nothing to show for it, beaten by a side five rating
 * points worse from three on target.
 *
 * The honest way to answer is not to reason about the formulas. It is to
 * replay THAT fixture -- those twenty-two men, those ratings, that
 * freshness, those tactics, that ground -- thousands of times and see where
 * the real afternoon sits in the spread. If 0-1 is common the engine is
 * fine and the afternoon was cruel. If it is vanishingly rare, something is
 * wrong.
 *
 * Read only: it loads the match exactly as playMatch does and writes
 * nothing.
 *
 *   npx tsx sim/forensics.ts [matchId] [runs]
 */

import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { toEngineTeam } from '../lib/playMatch'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom } from './harness'
import { moraleForClubs } from '../lib/clubMorale'
import type { Team } from '../lib/engine/types'

const MATCH = process.argv[2] ?? '921f06d0-c3ce-4ccc-a981-77acbcd59aa6'
const RUNS = Number(process.argv[3] ?? 20000)

const COLS =
  'id, club_id, name, position, overall_rating, squad_role, profile, freshness, plays, push, ' +
  'pace, shooting, passing, defending, dribbling, physical, finishing, crossing, tackling, ' +
  'composure, decisions, leadership, work_rate, positioning, agility, stamina, strength, ' +
  'jumping, handling, reflexes, kicking'

/** the share of runs at or below x, as a percentage */
const atOrBelow = (xs: number[], x: number) =>
  (100 * xs.filter((v) => v <= x).length) / xs.length

function describe(label: string, t: Team) {
  const r = t.players.map((p) => p.rating)
  const mean = r.reduce((s, v) => s + v, 0) / r.length
  const fresh = t.players.map((p) => p.freshness ?? 100)
  console.log(
    `\n ${label}: ${t.name}   ${t.formation}  ${t.tactic}  ` +
      `morale ${t.morale ?? '(50)'}  ground ${t.stadium ?? 1}`,
  )
  console.log(
    `   XI rating mean ${mean.toFixed(1)}  (${Math.min(...r)}-${Math.max(...r)})   ` +
      `freshness mean ${(fresh.reduce((s, v) => s + v, 0) / fresh.length).toFixed(1)}  ` +
      `(${Math.min(...fresh)}-${Math.max(...fresh)})`,
  )
  for (const p of t.players) {
    const slot = p.plays && p.plays !== p.position ? ` -> ${p.plays}` : ''
    const push = p.push ? `  push ${p.push > 0 ? '+' : ''}${p.push}` : ''
    console.log(
      `     ${String(p.position + slot).padEnd(10)} ${String(p.name).padEnd(18)} ` +
        `${String(p.rating).padStart(3)}   fresh ${String(p.freshness ?? 100).padStart(3)}${push}`,
    )
  }
}

async function main() {
  const { data: m } = await db
    .from('matches')
    .select('id, home_club_id, away_club_id, home_score, away_score, match_stats, is_friendly, league_id, season_id')
    .eq('id', MATCH)
    .maybeSingle()
  if (!m) throw new Error('no such match')

  const { data: clubs } = await db
    .from('clubs')
    .select('id, name, selected_formation, selected_tactic, stadium_level, league_tier')
    .in('id', [m.home_club_id, m.away_club_id])
  const home = clubs!.find((c) => c.id === m.home_club_id)!
  const away = clubs!.find((c) => c.id === m.away_club_id)!

  const { data: all } = await db
    .from('players')
    .select(COLS)
    .in('club_id', [home.id, away.id])
    .in('squad_role', ['Starting XI', 'Bench'])

  /**
   * Supabase reads the select string at COMPILE time to work out the row
   * type, and COLS is a variable -- so it gives up and types every row as
   * GenericStringError. playMatch.ts writes its columns out in full for
   * exactly this reason. Here the shape is known and the cast is honest.
   */
  const rows = (all ?? []) as unknown as Record<string, unknown>[]
  const xi = (clubId: string) =>
    rows.filter((p) => p.club_id === clubId && p.squad_role === 'Starting XI')

  const morale = await moraleForClubs(m.id as string, [home.id, away.id])

  /* eslint-disable @typescript-eslint/no-explicit-any */
  const H = toEngineTeam(home as any, xi(home.id) as any, morale[home.id])
  const A = toEngineTeam(away as any, xi(away.id) as any, morale[away.id])
  /* eslint-enable @typescript-eslint/no-explicit-any */

  console.log('=== THE FIXTURE AS THE ENGINE SAW IT ===')
  console.log(` ${home.name} (${home.league_tier}) v ${away.name} (${away.league_tier})`)
  console.log(` friendly: ${m.is_friendly}   league_id: ${m.league_id}   season_id: ${m.season_id}`)
  console.log(` recorded: ${m.home_score}-${m.away_score}`)
  console.log(` recorded stats: ${JSON.stringify(m.match_stats)}`)
  describe('HOME', H)
  describe('AWAY', A)

  console.log(`\n=== ${RUNS.toLocaleString()} SEEDED REPLAYS OF THIS EXACT FIXTURE ===`)
  const restore = seedRandom(20261011)
  const hg: number[] = [], ag: number[] = []
  const hs: number[] = [], as_: number[] = []
  const hot: number[] = [], aot: number[] = []
  const hpos: number[] = []
  let homeWin = 0, draw = 0, awayWin = 0
  let exact = 0, homeBlank = 0, blankWith8 = 0, with8 = 0
  try {
    for (let i = 0; i < RUNS; i++) {
      const r = simulateMatch(H, A)
      hg.push(r.homeScore); ag.push(r.awayScore)
      hs.push(r.stats.home.shots); as_.push(r.stats.away.shots)
      hot.push(r.stats.home.shotsOnTarget); aot.push(r.stats.away.shotsOnTarget)
      hpos.push(r.stats.home.possession)
      if (r.homeScore > r.awayScore) homeWin++
      else if (r.homeScore === r.awayScore) draw++
      else awayWin++
      if (r.homeScore === 0 && r.awayScore === 1) exact++
      if (r.homeScore === 0) homeBlank++
      if (r.stats.home.shotsOnTarget >= 8) {
        with8++
        if (r.homeScore === 0) blankWith8++
      }
    }
  } finally {
    restore()
  }

  const mean = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / xs.length
  const pct = (n: number) => `${((100 * n) / RUNS).toFixed(2)}%`

  console.log(`  home win ${pct(homeWin)}   draw ${pct(draw)}   away win ${pct(awayWin)}`)
  console.log(`  goals        home ${mean(hg).toFixed(2)}  away ${mean(ag).toFixed(2)}`)
  console.log(`  shots        home ${mean(hs).toFixed(1)}  away ${mean(as_).toFixed(1)}`)
  console.log(`  on target    home ${mean(hot).toFixed(1)}  away ${mean(aot).toFixed(1)}`)
  console.log(`  possession   home ${mean(hpos).toFixed(1)}%`)

  console.log('\n=== WHERE THE REAL AFTERNOON SITS ===')
  console.log(`  the exact 0-1                     : ${pct(exact)} of replays`)
  console.log(`  home failing to score at all      : ${pct(homeBlank)}`)
  console.log(`  home 20 shots or more             : ${(100 - atOrBelow(hs, 19)).toFixed(2)}%`)
  console.log(`  home 8 on target or more          : ${(100 - atOrBelow(hot, 7)).toFixed(2)}%`)
  console.log(`  away 3 on target or fewer         : ${atOrBelow(aot, 3).toFixed(2)}%`)
  console.log(`  home possession 59% or more       : ${(100 - atOrBelow(hpos, 58)).toFixed(2)}%`)
  console.log(
    `  blank DESPITE 8+ on target        : ${((100 * blankWith8) / Math.max(1, with8)).toFixed(2)}% ` +
      `(of the ${with8} replays where he managed 8+)`,
  )
}
main()
