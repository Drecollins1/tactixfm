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
 * every place is paid (chat 41 for the top three, 114 for the rest and for a
 * part season), and every player's legs and injuries reset for the new season.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { ATTRIBUTE_NAMES } from './engine/attributes'
import { rolesForShape } from './aiStyle'
import { PAID_PLACES, prizeAmount, prizeShare } from './prizes'
import {
  generateYouth,
  generateProspect,
  rescaleAttributes,
  type GeneratedPlayer,
  type Position,
  type Tier,
} from './playerGenerator'
import {
  ACADEMY_ROLE,
  INTAKE,
  intakeSize,
  leavesNow,
} from './academy'

const R = Math.random
const int = (lo: number, hi: number) => lo + Math.floor(R() * (hi - lo + 1))

/** Half a season of appearances earns full growth. */
const FULL_GROWTH_APPS = 19

const RETIRE_CHANCE: Record<number, number> = { 33: 0.1, 34: 0.25, 35: 0.45, 36: 0.7, 37: 0.9 }
const retireChance = (age: number) => (age >= 38 ? 1 : RETIRE_CHANCE[age] ?? 0)

/**
 * EVERY PLACE PAYS, and the table lives in lib/prizes.ts (114).
 *
 * It used to be three lines here -- `PRIZE_BRONZE = [40000, 25000, 15000]`
 * and the tier scale beside it -- with the same two figures written out again
 * in app/table/page.tsx, which is what PROMISES them to a manager. One table,
 * read by the payer and by the promise, is the point of the move; the top
 * three are the same amounts on the same tier scale they always were.
 */

/**
 * 103: the positions an academy intake is drawn from. One goalkeeper in
 * thirteen, which is roughly the share of a squad that keeps goal, so a
 * manager is not handed three of them.
 */
const INTAKE_SHAPE = [
  'GK',
  'CB', 'CB', 'LB', 'RB',
  'CDM', 'CM', 'CM', 'CAM', 'LM', 'RM',
  'ST', 'ST', 'CF', 'LW', 'RW',
]

const LINE: Record<string, 'GK' | 'D' | 'M' | 'F'> = {
  GK: 'GK',
  CB: 'D', LB: 'D', RB: 'D', LWB: 'D', RWB: 'D',
  CDM: 'M', CM: 'M', CAM: 'M', LM: 'M', RM: 'M',
  ST: 'F', CF: 'F', LW: 'F', RW: 'F',
}

interface Row {
  id: string
  /** read only so an intake can avoid a surname the squad already has */
  name: string
  club_id: string | null
  market_tier: string | null
  position: string
  age: number
  overall_rating: number
  potential_rating: number | null
  squad_role: string | null
  retiring: boolean | null
  apps: number | null
  academy_club_id: string | null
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
  /** 103: this season's academy intake, as whole player rows */
  academy: Record<string, unknown>[]
  /** 103: the ids of prospects who have aged out and are released */
  academy_out: string[]
  /** 103: one row per thing a manager must be told, written once */
  notices: {
    club_id: string
    kind: string
    title: string
    body: string
    href: string | null
    subject_id: string | null
  }[]
  prizes: { manager_id: string; amount: number }[]
}

export interface AgeingSummary {
  players: number
  grew: number
  declined: number
  retired: number
  flaggedToRetire: number
  youth: number
  academyIntake: number
  academyOut: number
  academyFull: number
  /**
   * 114: `playedUnderManager` and `played` are the share this amount was cut
   * by, kept so the rollover log says WHY a manager was paid less than his
   * place. null means the row predates 114 and the old gate decided.
   */
  prizes: {
    club: string
    position: number
    amount: number
    playedUnderManager: number | null
    played: number
  }[]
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
    .select('id, name, league_tier, claimed_by, selected_formation')
  if (clubErr) throw new Error(`Could not read clubs: ${clubErr.message}`)
  type ClubRow = {
    id: string
    name: string
    league_tier: string | null
    claimed_by: string | null
    selected_formation: string | null
  }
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
        'id, name, club_id, market_tier, academy_club_id, position, age, overall_rating, potential_rating, squad_role, retiring, apps, is_star, training_focus, ' +
          'pace, shooting, passing, defending, dribbling, physical, finishing, crossing, tackling, composure, decisions, leadership, work_rate, positioning, agility, stamina, strength, jumping, handling, reflexes, kicking',
      )
      // A PROSPECT IS AT NO CLUB AND ON NO MARKET (103), so the two-way or
      // that has selected everyone since 031 would leave him out -- and a boy
      // who is never read is never aged and never grows, which is the one
      // thing an academy has to do.
      .or('club_id.not.is.null,market_tier.not.is.null,academy_club_id.not.is.null')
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
    academy: [],
    academy_out: [],
    notices: [],
    prizes: [],
  }
  const summary: AgeingSummary = { players: 0, grew: 0, declined: 0, retired: 0, flaggedToRetire: 0, youth: 0, academyIntake: 0, academyOut: 0, academyFull: 0, prizes: [] }

  // what each club looks like once the season has done its work
  const squads = new Map<string, { id: string; name: string; position: string; rating: number; role: string; youth?: boolean }[]>()
  /** 103: each club's academy, keyed by club, with each boy's age AFTER ageing */
  const academies = new Map<string, { id: string; name: string; age: number }[]>()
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

    /**
     * 103: a prospect is aged and grown by the rule above like anybody else
     * -- no second system, no separate curve. All that is different is what
     * happens next: he is asked whether he is still young enough to be in
     * there, and he is NOT added to the senior squad below, because
     * `if (p.club_id)` is false for him and always will be while he is a
     * prospect.
     */
    if (p.academy_club_id) {
      const list = academies.get(p.academy_club_id) ?? []
      list.push({ id: p.id, name: p.name, age })
      academies.set(p.academy_club_id, list)
    }

    if (p.club_id) {
      const list = squads.get(p.club_id) ?? []
      list.push({ id: p.id, name: p.name, position: p.position, rating: next, role: p.squad_role ?? 'Reserve' })
      squads.set(p.club_id, list)
    }
  }

  // ---- clubs after retirements
  for (const [clubId, club] of clubs) {
    const squad = squads.get(clubId) ?? []
    const gone = retiredFrom.get(clubId) ?? []
    if (squad.length === 0 && gone.length === 0) continue
    const tier = (club.league_tier as Tier) ?? 'Bronze'

    /**
     * A REPLACEMENT IS NAMED AGAINST THE SQUAD HE JOINS. The squad list is
     * already in hand and already has the retirements taken out of it, so the
     * names passed here are exactly the men he will stand beside -- and
     * because each new boy is pushed back onto that list, the second
     * replacement of the same season avoids the first as well.
     *
     * A retiring player's surname is freed by his leaving, which is right:
     * the name is not reserved, the clash is.
     */
    const addYouth = (position: string, role: string) => {
      const y: GeneratedPlayer = generateYouth(tier, position as Position, squad.map((x) => x.name))
      const id = crypto.randomUUID()
      plan.youth.push({ ...y, id, club_id: clubId, squad_role: role, freshness: 100, injured_for: 0, apps: 0, push: 0, retiring: false })
      squad.push({ id, name: y.name, position, rating: y.overall_rating, role, youth: true })
      summary.youth++
    }

    if (!club.claimed_by) {
      /**
       * AI: a youth for each retirement, then its side picked again -- FOR THE
       * SHAPE IT PLAYS (chat 42). This used to re-pick the best 4-4-2 every
       * season, which would have quietly undone the styles the clubs were
       * given and put every computer club back to playing the same way.
       */
      for (const g of gone) addYouth(g.position, 'Reserve')
      const roles = rolesForShape(
        squad.map((x) => ({ position: x.position, overall_rating: x.rating })),
        club.selected_formation ?? '4-4-2',
      )
      squad.forEach((x, i) => {
        if (roles[i] !== x.role) plan.roles.push({ id: x.id, squad_role: roles[i] })
      })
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

  /**
   * ---- the academy (103)
   *
   * AFTER the senior squads are settled, because promotion is the manager's
   * act and nothing here may put a boy into a first team -- not to replace a
   * retirement, not to make up eighteen, not ever. The holes above are filled
   * by generateYouth exactly as they were before this file knew about
   * academies.
   *
   * THREE THINGS HAPPEN, IN THIS ORDER, AND THE ORDER MATTERS:
   *
   *   1. the boys who have aged out leave, which frees their places;
   *   2. the intake is sized against what is left, so a departure this
   *      rollover makes room for an arrival in the same rollover;
   *   3. the manager is told which of the two happened to him.
   *
   * HUMAN CLUBS ONLY. An AI club has nobody to choose whom to promote, and an
   * academy nobody tends is a pile of rows. A club that LOSES its manager
   * therefore stops receiving an intake and keeps whatever it has -- see the
   * note on that decision in the release report; it is not settled.
   */
  for (const [clubId, club] of clubs) {
    if (!club.claimed_by) continue
    const tier = (club.league_tier as Tier) ?? 'Bronze'
    const here = academies.get(clubId) ?? []

    const leaving = here.filter((b) => leavesNow(b.age))
    for (const b of leaving) {
      plan.academy_out.push(b.id)
      summary.academyOut++
    }

    const staying = here.length - leaving.length
    const take = intakeSize(staying)

    /**
     * A PROSPECT AVOIDS BOTH LISTS -- the academy he arrives in AND the senior
     * squad he may one day be promoted into, because a promotion does not get
     * to rename him. The boys leaving this season are not counted: they are
     * gone before he arrives.
     */
    const leavingIds = new Set(leaving.map((b) => b.id))
    const takenHere = new Set<string>([
      ...here.filter((b) => !leavingIds.has(b.id)).map((b) => b.name),
      ...(squads.get(clubId) ?? []).map((x) => x.name),
    ])

    for (let i = 0; i < take; i += 1) {
      const position = INTAKE_SHAPE[Math.floor(R() * INTAKE_SHAPE.length)]
      const y: GeneratedPlayer = generateProspect(tier, position as Position, takenHere)
      takenHere.add(y.name)
      plan.academy.push({
        ...y,
        id: crypto.randomUUID(),
        academy_club_id: clubId,
        squad_role: ACADEMY_ROLE,
        freshness: 100,
        injured_for: 0,
        apps: 0,
        push: 0,
        retiring: false,
      })
      summary.academyIntake++
    }

    if (take === 0) summary.academyFull++

    const told =
      take === INTAKE
        ? `${take} prospects joined your academy.`
        : take > 0
          ? `${take} ${take === 1 ? 'prospect' : 'prospects'} joined your academy. There was room for ${take} of ${INTAKE}.`
          : 'Your academy was full, so no prospects joined this season. Release someone to make room.'

    const left =
      leaving.length > 0
        ? ` ${leaving.length} ${leaving.length === 1 ? 'boy has' : 'boys have'} aged out and left.`
        : ''

    plan.notices.push({
      club_id: clubId,
      kind: 'academy',
      title: take > 0 ? 'Your academy intake' : 'Your academy is full',
      body: told + left,
      href: '/academy',
      subject_id: season.id,
    })
  }

  /**
   * ---- prizes: EVERY PLACE, for the part of the season each manager
   * managed  (114)
   *
   * WHAT CHANGED. It paid `.lte('position', 3)` and skipped anybody whose
   * `eligible` was false. It now reads every paid place and pays each
   * manager his place times his share of the season. A manager who was
   * there throughout has a share of 1 and is paid the same figure to the
   * coin as before.
   *
   * THE SHARE IS READ, NOT COMPUTED. Its numerator was counted at rollover
   * time by buildRolloverPlan, while the fixtures still existed, and kept on
   * this row beside `manager_id`. By the time this function runs
   * apply_rollover has deleted them (004:145), so nothing here could count
   * them again -- which is also why a row written before 114 falls back to
   * the old gate instead of having a share invented for it. See prizeShare().
   *
   * ONE ROUNDING, at the end, inside prizeAmount(). A share of 0 is not
   * pushed at all, so nobody is sent a notice about nothing and `v_paid`
   * counts only managers who were actually paid.
   */
  const { data: results, error: resErr } = await db
    .from('season_results')
    .select('club_id, club_name, manager_id, position, tier, eligible, played, played_under_manager')
    .eq('season_id', season.id)
    .lte('position', PAID_PLACES)
  if (resErr) throw new Error(`Could not read the season's results: ${resErr.message}`)
  for (const r of results ?? []) {
    if (!r.manager_id) continue
    const share = prizeShare(r.played ?? 0, r.played_under_manager, r.eligible)
    const amount = prizeAmount(r.position, r.tier, share)
    if (amount <= 0) continue
    plan.prizes.push({ manager_id: r.manager_id, amount })
    summary.prizes.push({
      club: r.club_name,
      position: r.position,
      amount,
      playedUnderManager: r.played_under_manager,
      played: r.played ?? 0,
    })
  }

  return { plan, summary }
}
