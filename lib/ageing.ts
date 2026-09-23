/**
 * Tactix FM — a season older  (lib/ageing.ts)
 *
 * Runs once per season, straight after the rollover closes it (chat 41, Ola's
 * design: "B straight, we will eventually do it"). Builds a plan; the database
 * applies it as ONE all-or-nothing step (apply_ageing), exactly like the
 * rollover itself. If anything fails nothing changes, and the next scheduler
 * tick tries again. A season can only ever be aged once.
 *
 * WHAT HAPPENS TO EVERY PLAYER WITH A CLUB, AND EVERY PLAYER ON THE MARKET
 *
 *   A season is a year: everyone is a year older.
 *
 *   Up to 23   grows towards his potential -- 2 to 5 points if he played at
 *              least half the season, only 0 to 1 if he sat on the bench, in
 *              proportion between. Ola: "let players develop well please."
 *              Development is earned by picking him.
 *   24 to 29   grows 1 to 2 if he played, not at all if he did not.
 *   30 to 32   loses 1 to 2.
 *   33 on      loses 1 to 3.
 *
 *   Retirement is decided a season AHEAD, so the squad page can warn: 10 per
 *   cent at 33, 25 at 34, 45 at 35, 70 at 36, 90 at 37, certain at 38. A man
 *   flagged last season retires now.
 *
 * MEASURED before building, thirty simulated seasons of Bronze: the average
 * player settles at 54.8 against 56.9 today and a club's best eleven at 58.6
 * against 59.1; nobody outgrows the tier. AI clubs do not nurture youngsters,
 * which is the gap a real manager can use. An 18-year-old rated 52, potential
 * 64, played every week: 57, 59, 62, 64. Left on the bench: 52, 52, 52, 53.
 *
 * AFTER RETIREMENTS
 *   AI clubs    a youth player in each place, then the best 4-4-2 is picked
 *               again, as when the club was made.
 *   Humans      never below 18 players or 2 keepers: youth fill the gap. A
 *               retiree who was in the XI is replaced by the best man of his
 *               line from the bench, then the reserves, then a youth player.
 *   The market  retirees simply leave the pool; it tops itself up.
 *
 * TRAINING FOCUS adds to all of this for the few players a manager chooses:
 * see the growth rules below.
 *
 * Also here, because they belong to the same moment and the same single step:
 * the top three are paid (chat 41), and every player's legs and injuries reset
 * for the new season.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { ATTRIBUTE_NAMES } from './engine/attributes'
import {
  generateYouth,
  rescaleAttributes,
  type GeneratedPlayer,
  type Position,
  type Tier,
} from './playerGenerator'

const R = Math.random
const int = (lo: number, hi: number) => lo + Math.floor(R() * (hi - lo + 1))

/** Half a season of appearances earns full growth. */
const FULL_GROWTH_APPS = 19

const RETIRE_CHANCE: Record<number, number> = { 33: 0.1, 34: 0.25, 35: 0.45, 36: 0.7, 37: 0.9 }
const retireChance = (age: number) => (age >= 38 ? 1 : RETIRE_CHANCE[age] ?? 0)

/**
 * The top three of each league, paid on the tier's scale (chat 41). Bronze is
 * Ola's 40,000 / 25,000 / 15,000. Higher tiers scale with what a stadium level
 * costs there, since that is what the money is for.
 *
 * CONFIRMED by Ola, chat 42: Silver 100,000 / 62,500 / 37,500, Gold 220,000 /
 * 137,500 / 82,500, and so on up. No human club is above Bronze yet, but
 * eleven managers are playing Bronze League 1 and somebody goes up on Sunday.
 */
const PRIZE_BRONZE = [40000, 25000, 15000]
const TIER_SCALE: Record<string, number> = { Bronze: 1, Silver: 2.5, Gold: 5.5, Platinum: 11.25, Elite: 22.5 }

const LINE: Record<string, 'GK' | 'D' | 'M' | 'F'> = {
  GK: 'GK',
  CB: 'D', LB: 'D', RB: 'D', LWB: 'D', RWB: 'D',
  CDM: 'M', CM: 'M', CAM: 'M', LM: 'M', RM: 'M',
  ST: 'F', CF: 'F', LW: 'F', RW: 'F',
}

/** How an AI club lines up, as leagueCreator does it. */
const AI_XI: string[] = ['GK', 'LB', 'CB', 'CB', 'RB', 'LM', 'CM', 'CM', 'RM', 'ST', 'ST']

interface Row {
  id: string
  club_id: string | null
  market_tier: string | null
  position: string
  age: number
  overall_rating: number
  potential_rating: number | null
  squad_role: string | null
  retiring: boolean | null
  apps: number | null
  is_star: boolean | null
  training_focus: boolean | null
  [attr: string]: unknown
}

export interface AgeingPlan {
  season_id: string
  new_season_id: string | null
  updates: Record<string, unknown>[]
  retire: { id: string; club_id: string | null }[]
  youth: Record<string, unknown>[]
  roles: { id: string; squad_role: string }[]
  prizes: { manager_id: string; amount: number }[]
}

export interface AgeingSummary {
  players: number
  grew: number
  declined: number
  retired: number
  flaggedToRetire: number
  youth: number
  prizes: { club: string; position: number; amount: number }[]
}

/** The season that has closed and not yet been aged, if there is one. */
export async function seasonToAge(db: SupabaseClient) {
  const { data } = await db
    .from('seasons')
    .select('id, season_number, aged_at, is_active')
    .eq('is_active', false)
    .order('season_number', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!data || data.aged_at) return null
  return data as { id: string; season_number: number }
}

export async function buildAgeingPlan(
  db: SupabaseClient,
  season: { id: string; season_number: number },
): Promise<{ plan: AgeingPlan; summary: AgeingSummary }> {
  const { data: next } = await db.from('seasons').select('id').eq('is_active', true).maybeSingle()

  const { data: clubRows, error: clubErr } = await db
    .from('clubs')
    .select('id, name, league_tier, claimed_by')
  if (clubErr) throw new Error(`Could not read clubs: ${clubErr.message}`)
  type ClubRow = { id: string; name: string; league_tier: string | null; claimed_by: string | null }
  const clubs = new Map<string, ClubRow>(
    ((clubRows ?? []) as ClubRow[]).map((c) => [c.id, c]),
  )

  // Everyone who is still playing: at a club, or on a market. Paged, because a
  // select returns at most 1,000 rows and the game already has more players.
  const rows: Row[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from('players')
      .select(
        'id, club_id, market_tier, position, age, overall_rating, potential_rating, squad_role, retiring, apps, is_star, training_focus, ' +
          'pace, shooting, passing, defending, dribbling, physical, finishing, crossing, tackling, composure, decisions, leadership, work_rate, positioning, agility, stamina, strength, jumping, handling, reflexes, kicking',
      )
      .or('club_id.not.is.null,market_tier.not.is.null')
      .order('id')
      .range(from, from + 999)
    if (error) throw new Error(`Could not read players: ${error.message}`)
    rows.push(...((data ?? []) as unknown as Row[]))
    if (!data || data.length < 1000) break
  }

  const plan: AgeingPlan = {
    season_id: season.id,
    new_season_id: (next?.id as string) ?? null,
    updates: [],
    retire: [],
    youth: [],
    roles: [],
    prizes: [],
  }
  const summary: AgeingSummary = { players: 0, grew: 0, declined: 0, retired: 0, flaggedToRetire: 0, youth: 0, prizes: [] }

  // what each club looks like once the season has done its work
  const squads = new Map<string, { id: string; position: string; rating: number; role: string; youth?: boolean }[]>()
  const retiredFrom = new Map<string, { position: string; role: string }[]>()

  for (const p of rows) {
    summary.players++

    if (p.retiring) {
      plan.retire.push({ id: p.id, club_id: p.club_id })
      summary.retired++
      if (p.club_id) {
        const list = retiredFrom.get(p.club_id) ?? []
        list.push({ position: p.position, role: p.squad_role ?? 'Reserve' })
        retiredFrom.set(p.club_id, list)
      }
      continue
    }

    const age = (p.age ?? 25) + 1
    const rating = p.overall_rating
    const potential = Math.max(rating, p.potential_rating ?? rating)
    const share = Math.min(1, (p.apps ?? 0) / FULL_GROWTH_APPS)

    // TRAINING FOCUS (chat 41): chosen at the club's training hub. A young man
    // gains 1-2 more -- even from the bench, which playing time alone cannot
    // do; 24-29 one more; 30 and over, a point less decline. Never past his
    // potential, whatever is spent.
    const focus = Boolean(p.training_focus)
    let next = rating
    if (age <= 23) next = Math.min(potential, rating + Math.round(int(2, 5) * share + int(0, 1) * (1 - share)) + (focus ? int(1, 2) : 0))
    else if (age <= 29) next = Math.min(potential, rating + Math.round(int(1, 2) * share) + (focus ? 1 : 0))
    else if (age <= 32) next = rating - Math.max(0, int(1, 2) - (focus ? 1 : 0))
    else next = rating - Math.max(0, int(1, 3) - (focus ? 1 : 0))
    next = Math.max(40, Math.min(99, next))

    if (next > rating) summary.grew++
    if (next < rating) summary.declined++

    const retiring = R() < retireChance(age)
    if (retiring) summary.flaggedToRetire++

    const update: Record<string, unknown> = {
      id: p.id,
      age,
      overall_rating: next,
      retiring,
    }
    if (next !== rating) {
      const attrs = rescaleAttributes(p.position as Position, p as never, next)
      for (const a of ATTRIBUTE_NAMES) update[a] = attrs[a]
    }
    plan.updates.push(update)

    if (p.club_id) {
      const list = squads.get(p.club_id) ?? []
      list.push({ id: p.id, position: p.position, rating: next, role: p.squad_role ?? 'Reserve' })
      squads.set(p.club_id, list)
    }
  }

  // ---- clubs after retirements
  for (const [clubId, club] of clubs) {
    const squad = squads.get(clubId) ?? []
    const gone = retiredFrom.get(clubId) ?? []
    if (squad.length === 0 && gone.length === 0) continue
    const tier = (club.league_tier as Tier) ?? 'Bronze'

    const addYouth = (position: string, role: string) => {
      const y: GeneratedPlayer = generateYouth(tier, position as Position)
      const id = crypto.randomUUID()
      plan.youth.push({ ...y, id, club_id: clubId, squad_role: role, freshness: 100, injured_for: 0, apps: 0, push: 0, retiring: false })
      squad.push({ id, position, rating: y.overall_rating, role, youth: true })
      summary.youth++
    }

    if (!club.claimed_by) {
      // AI: one youth for each retirement, then the best 4-4-2 again
      for (const g of gone) addYouth(g.position, 'Reserve')
      const taken = new Set<string>()
      for (const slot of AI_XI) {
        const pickFrom = (exact: boolean) =>
          squad
            .filter((x) => !taken.has(x.id) && (exact ? x.position === slot : LINE[x.position] === LINE[slot]))
            .sort((a, b) => b.rating - a.rating)[0]
        const man = pickFrom(true) ?? pickFrom(false)
        if (man) taken.add(man.id)
      }
      const rest = squad.filter((x) => !taken.has(x.id)).sort((a, b) => b.rating - a.rating)
      const bench = new Set(rest.slice(0, 7).map((x) => x.id))
      for (const x of squad) {
        const role = taken.has(x.id) ? 'Starting XI' : bench.has(x.id) ? 'Bench' : 'Reserve'
        if (role !== x.role) plan.roles.push({ id: x.id, squad_role: role })
      }
      continue
    }

    // Human: fill any hole a retiree left in the XI, keep 18 players and 2 keepers
    for (const g of gone.filter((x) => x.role === 'Starting XI')) {
      const cover =
        squad.filter((x) => x.role === 'Bench' && LINE[x.position] === LINE[g.position]).sort((a, b) => b.rating - a.rating)[0] ??
        squad.filter((x) => x.role === 'Reserve' && LINE[x.position] === LINE[g.position]).sort((a, b) => b.rating - a.rating)[0]
      if (cover) {
        cover.role = 'Starting XI'
        plan.roles.push({ id: cover.id, squad_role: 'Starting XI' })
      } else {
        addYouth(g.position, 'Starting XI')
      }
    }
    while (squad.filter((x) => x.position === 'GK').length < 2) addYouth('GK', 'Reserve')
    // keepers are topped up above; refill outfield places first
    const refill = [...gone.map((g) => g.position).filter((pos) => pos !== 'GK'), 'CM', 'CB', 'ST']
    let i = 0
    while (squad.length < 18) addYouth(refill[i++ % refill.length], 'Reserve')
  }

  // ---- prizes: the top three of each league, if they took part properly
  const { data: results } = await db
    .from('season_results')
    .select('club_id, club_name, manager_id, position, tier, eligible')
    .eq('season_id', season.id)
    .lte('position', 3)
  for (const r of results ?? []) {
    if (!r.eligible || !r.manager_id) continue
    const amount = Math.round((PRIZE_BRONZE[r.position - 1] ?? 0) * (TIER_SCALE[r.tier] ?? 1))
    if (amount <= 0) continue
    plan.prizes.push({ manager_id: r.manager_id, amount })
    summary.prizes.push({ club: r.club_name, position: r.position, amount })
  }

  return { plan, summary }
}
