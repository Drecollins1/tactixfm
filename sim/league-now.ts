/**
 * Tactix FM — play the REAL league, with the real squads (chat 42)
 *
 *   npx --yes tsx sim/league-now.ts
 *   npx --yes tsx sim/league-now.ts --rounds=6
 *
 * Reads production, writes nothing.
 *
 * WHY
 *
 * Live matches were scoring 3.21 goals while sim/baseline.ts predicted 2.66,
 * and that gap was there before the attribute fix too (2.80 against 2.42). So
 * it is not something today broke -- it is that baseline.ts pairs two evenly
 * matched sides of the same tier, and a real division is nothing like that.
 * It has human clubs against AI ones, a 77-rated striker against a 56-rated
 * defender, and every manager on his own shape and tactic. Lopsided matches
 * score more.
 *
 * That matters because every number tuned today was set against the harness.
 * If the harness is not the game, the targets were not the game either.
 *
 * This takes the actual clubs -- their Starting XIs, attributes, legs,
 * formation, tactic and ground -- and plays them against each other, so the
 * only difference from the live game is the dice.
 */

import { createClient } from '@supabase/supabase-js'
import { readFileSync } from 'node:fs'
import { attributesFrom } from '../lib/engine/attributes'
import { simulateMatch } from '../lib/engine/match-engine'
import { shapeFor } from '../lib/lineup'
import { arg, num, seedRandom } from './harness'
import type { Player, Position, Tactic, Team } from '../lib/engine/types'

const ROUNDS = arg('rounds', 4)
const SEED = arg('seed', 1)

const TACTICS = ['attacking', 'balanced', 'defensive', 'counter']

function env(): { url: string; key: string } {
  const values = new Map<string, string>()
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    const at = line.indexOf('=')
    if (at < 1 || line.trim().startsWith('#')) continue
    const name = line.slice(0, at).trim()
    if (!values.has(name)) values.set(name, line.slice(at + 1).trim().replace(/^["']|["']$/g, ''))
  }
  return { url: values.get('NEXT_PUBLIC_SUPABASE_URL') ?? '', key: values.get('SUPABASE_SECRET_KEY') ?? '' }
}

const PLAYER_COLUMNS =
  'club_id, name, position, overall_rating, profile, freshness, plays, push, pace, shooting, ' +
  'passing, defending, dribbling, physical, finishing, crossing, tackling, composure, decisions, ' +
  'leadership, work_rate, positioning, agility, stamina, strength, jumping, handling, reflexes, kicking'

async function main() {
  const { url, key } = env()
  const db = createClient(url, key)

  const { data: leagues } = await db.from('leagues').select('id, name, tier')
  const { data: members } = await db.from('league_clubs').select('league_id, club_id')
  const { data: clubs } = await db
    .from('clubs')
    .select('id, name, selected_formation, selected_tactic, stadium_level, claimed_by')
  const { data: players } = await db.from('players').select(PLAYER_COLUMNS).eq('squad_role', 'Starting XI')

  const xiOf = new Map<string, Record<string, unknown>[]>()
  for (const p of (players ?? []) as unknown as Record<string, unknown>[]) {
    const id = String(p.club_id)
    if (!xiOf.has(id)) xiOf.set(id, [])
    xiOf.get(id)?.push(p)
  }

  const teamOf = new Map<string, Team>()
  for (const c of clubs ?? []) {
    const xi = xiOf.get(String(c.id)) ?? []
    if (xi.length !== 11) continue // a club that cannot field a side cannot play
    const tactic = TACTICS.includes(String(c.selected_tactic)) ? (c.selected_tactic as Tactic) : 'balanced'
    teamOf.set(String(c.id), {
      name: String(c.name),
      formation: shapeFor(
        xi as unknown as { position: string; plays?: string | null }[],
        c.selected_formation as string | null,
      ),
      tactic,
      stadium: Number(c.stadium_level ?? 1),
      players: xi.map((p) => ({
        name: String(p.name),
        position: p.position as Position,
        rating: Number(p.overall_rating),
        profile: (p.profile as string) ?? null,
        freshness: typeof p.freshness === 'number' ? p.freshness : 100,
        plays: (typeof p.plays === 'string' ? p.plays : undefined) as Position | undefined,
        push: typeof p.push === 'number' ? p.push : 0,
        attributes: attributesFrom(p),
      })) as Player[],
    })
  }

  const restore = seedRandom(SEED)
  try {
    console.log(`\nThe real leagues, ${ROUNDS} times over, seed ${SEED}. Nothing is written.\n`)
    console.log('league            clubs  matches  goals  draws  home  0-0   human v AI')

    let allGoals = 0
    let allMatches = 0
    let allDraws = 0
    let allHome = 0
    let allNil = 0

    for (const lg of leagues ?? []) {
      const ids = (members ?? [])
        .filter((m) => m.league_id === lg.id)
        .map((m) => String(m.club_id))
        .filter((id) => teamOf.has(id))

      let goals = 0
      let matches = 0
      let draws = 0
      let home = 0
      let nil = 0
      let mixed = 0
      let mixedGoals = 0

      const humanOf = new Map(
        (clubs ?? []).map((c) => [String(c.id), Boolean(c.claimed_by)] as const),
      )

      for (let r = 0; r < ROUNDS; r++) {
        for (const h of ids) {
          for (const a of ids) {
            if (h === a) continue
            const res = simulateMatch(teamOf.get(h) as Team, teamOf.get(a) as Team)
            const total = res.homeScore + res.awayScore
            goals += total
            matches++
            if (res.homeScore === res.awayScore) draws++
            if (res.homeScore > res.awayScore) home++
            if (total === 0) nil++
            if (humanOf.get(h) !== humanOf.get(a)) {
              mixed++
              mixedGoals += total
            }
          }
        }
      }

      if (matches === 0) continue
      allGoals += goals
      allMatches += matches
      allDraws += draws
      allHome += home
      allNil += nil

      console.log(
        `${String(lg.name).padEnd(17)} ${String(ids.length).padStart(4)}  ${String(matches).padStart(7)}  ` +
          `${num(goals / matches, 2).padStart(5)}  ${num((100 * draws) / matches, 0).padStart(4)}%  ` +
          `${num((100 * home) / matches, 0).padStart(3)}%  ${num((100 * nil) / matches, 0).padStart(3)}%  ` +
          `${mixed ? num(mixedGoals / mixed, 2) : '-'}`,
      )
    }

    console.log(
      `\nall three        ${String(allMatches).padStart(11)}  ${num(allGoals / allMatches, 2).padStart(5)}  ` +
        `${num((100 * allDraws) / allMatches, 0).padStart(4)}%  ${num((100 * allHome) / allMatches, 0).padStart(3)}%  ` +
        `${num((100 * allNil) / allMatches, 0).padStart(3)}%`,
    )
    console.log('\nlive, since the attribute fix: 3.21 goals, 20% draws, 47% home, 4% nil-nil')
    console.log('sim/baseline.ts, evenly matched sides: 2.66 goals, 26% draws, 43% home, 7% nil-nil\n')
  } finally {
    restore()
  }
}

main().catch((e) => console.error(e instanceof Error ? e.message : e))
