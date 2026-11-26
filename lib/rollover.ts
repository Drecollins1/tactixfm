/**
 * Tactix FM — Sunday rollover planner
 *
 * Works out the WHOLE rollover in memory without touching the database:
 * final positions, who is eligible, who moves where, which AI clubs are
 * dropped or created, and every fixture for next season. The plan is then
 * handed to the apply_rollover() database function, which applies it as one
 * all-or-nothing unit (see supabase/migrations/004_rollover.sql).
 *
 * Rules (decided by Ola, chat 39):
 *   - Only HUMAN clubs (clubs.claimed_by set) promote or relegate. AI clubs
 *     are filler: they never move; they are created and deleted as needed.
 *   - Promotion by POSITION: a human must finish 1st-3rd; 18th-20th go down.
 *     If AI clubs take those places, nobody moves.
 *   - Bronze has no relegation. Elite has no promotion.
 *   - A human only moves if their OWN squad was in place before the
 *     season's first kickoff (clubs.squad_selected_at). Mid-week joiners
 *     stay put until their first full week.
 *   - Arriving humans take a place someone just left empty; if there is
 *     none, they replace the AI club that finished lowest; if the tier has
 *     no room at all, a new league is created.
 *   - Every league always has 20 clubs. A league with no humans is deleted.
 *   - Last season's matches are wiped. A one-line record per human club is
 *     kept in season_results.
 *   - Tie-break order matches the table page: points, goal difference,
 *     goals scored, then name.
 */

import { randomUUID } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { generateSquad, type GeneratedPlayer, type Tier } from './playerGenerator'
import { CLUBS_PER_INSTANCE, generateClubNames, seasonWindows } from './leagueCreator'
import { generateRounds, scheduleFixtures } from './fixtureGenerator'
import { pickAiStyle, rolesForShape } from './aiStyle'

const TIERS: Tier[] = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Elite']
const PROMOTED = 3
const RELEGATED = 3
const WEEK_MS = 7 * 24 * 60 * 60 * 1000

/** English placeholder that the old name generator always includes. */
const PLACEHOLDER_NAME = 'Ashford Town'

const AI_COLORS = [
  '#1B5E20', '#0D47A1', '#B71C1C', '#4A148C', '#E65100', '#004D40',
  '#880E4F', '#1A237E', '#33691E', '#3E2723', '#006064', '#F57F17',
  '#311B92', '#BF360C', '#01579B', '#827717', '#4E342E', '#263238',
]

export type Outcome = 'promoted' | 'relegated' | 'stayed'

interface Standing {
  league_id: string
  club_id: string
  rotation_slot: number | null
  played: number | null
  won: number | null
  drawn: number | null
  lost: number | null
  goals_for: number | null
  goals_against: number | null
  points: number | null
}

interface ClubRow {
  id: string
  name: string
  claimed_by: string | null
  squad_selected_at: string | null
}

interface LeagueRow {
  id: string
  name: string
  tier: string
}

interface Member {
  clubId: string
  name: string
  human: boolean
  oldSlot: number   // for ordering; arrivals and new clubs go last
  finalPos: number  // position in its old league; 999 for new clubs
}

interface NextLeague {
  id: string
  name: string
  tier: Tier
  number: number
  isNew: boolean
  members: Member[]
  newAiClubs: number
  replacedAiClubs: number
}

export interface SeasonResult {
  club_id: string
  manager_id: string
  club_name: string
  league_name: string
  tier: string
  position: number
  played: number
  won: number
  drawn: number
  lost: number
  goals_for: number
  goals_against: number
  points: number
  outcome: Outcome
  eligible: boolean
  /**
   * 114: how many of this club's completed league fixtures were played at or
   * after the present manager's squad setup. The numerator of the prize
   * share; `played` above is the denominator.
   *
   * COUNTED HERE BECAUSE IT CANNOT BE COUNTED LATER. apply_rollover deletes
   * the season's matches (004:145) and the prize is not worked out until
   * ageIfDue runs afterwards, so by then there is nothing left to count. It
   * travels in the frozen plan beside `manager_id`, which is the other half
   * of the same decision: who is paid, and for how much of the season.
   *
   * Never null when a plan is built by this code. Null means a row written
   * before 114, or a plan frozen by older code and resumed -- see
   * prizeShare(), which falls back to `eligible` rather than guess.
   */
  played_under_manager: number | null
}

export interface RolloverPlan {
  old_season_id: string
  new_season: {
    id: string
    season_number: number
    start_date: string
    end_date: string
    transfer_window_1_open: string
    transfer_window_1_close: string
    transfer_window_2_open: string
    transfer_window_2_close: string
  }
  results: SeasonResult[]
  delete_club_ids: string[]
  delete_league_ids: string[]
  keep_league_ids: string[]
  new_leagues: { id: string; name: string; tier: string }[]
  new_clubs: {
    id: string
    name: string
    league_tier: string
    badge_color: string
    home_kit_color: string
    away_kit_color: string
    /** how this club plays, decided once and kept (chat 42) */
    selected_formation: string
    selected_tactic: string
  }[]
  new_players: Record<string, unknown>[]
  tier_changes: { club_id: string; league_tier: string }[]
  memberships: { league_id: string; club_id: string; rotation_slot: number }[]
  fixtures: {
    league_id: string
    round: number
    home_club_id: string
    away_club_id: string
    match_date: string
  }[]
}

export interface RolloverSummary {
  /** what each eligibility call compared, kept in rollover_log (chat 41) */
  eligibility: {
    club: string
    squadSelectedAt: string | null
    firstKickoff: string
    eligible: boolean
    /** 114: the prize share's numerator, counted from the fixtures */
    playedUnderManager: number
    /** 114: fixtures counted here, and what the league table recorded */
    fixturesCounted: number
    standingsPlayed: number
  }[]
  closingSeason: number
  openingSeason: number
  reusesExistingSeason: boolean
  firstKickoffWAT: string
  humans: {
    club: string
    league: string
    position: number
    eligible: boolean
    outcome: Outcome
    nextLeague: string
  }[]
  leagues: {
    name: string
    tier: string
    action: 'kept' | 'new' | 'deleted'
    humans: number
    newAiClubs: number
    replacedAiClubs: number
  }[]
  counts: {
    aiClubsDeleted: number
    aiClubsCreated: number
    playersCreated: number
    fixtures: number
  }
}

export interface RolloverBuild {
  ready: boolean
  remainingMatches: number
  plan: RolloverPlan | null
  summary: RolloverSummary | null
}

// ---------------------------------------------------------------- helpers

function leagueNumber(name: string): number {
  const m = name.match(/(\d+)\s*$/)
  return m ? Number(m[1]) : 0
}

function formatWAT(d: Date): string {
  return (
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Lagos',
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d) + ' WAT'
  )
}

/** one completed league fixture, as the prize share needs to see it */
export interface FixtureRow {
  home_club_id: string | null
  away_club_id: string | null
  match_date: string
  started_at: string | null
}

/** a club's own completed fixtures, and how many its present manager's squad played */
export interface Tenure {
  played: number
  under: number
}

/**
 * 114: COUNT THE PRIZE SHARE'S NUMERATOR.
 *
 * Exported, and separate from the paging around it, so the harness can put
 * the awkward fixtures through the very code the rollover runs rather than
 * through a second copy of its arithmetic. `into` is accumulated across
 * pages, which is why it is a parameter and not a return value.
 *
 * WHICH INSTANT A FIXTURE IS JUDGED ON: coalesce(started_at, match_date).
 * `started_at` (010) is when the engine actually kicked off, recorded by
 * playMatch -- a fixture can start later than it was scheduled, and the real
 * instant is the one that says whose squad played it. It is null on exactly
 * one route, forfeit_fixture (085:130), which takes a fixture from scheduled
 * straight to completed without the engine; for a fixture nobody played, the
 * date it was due is the only fact there is.
 *
 * A FORFEIT COUNTS IN BOTH HALVES, because 085:153-168 has already done
 * `played = played + 1` for it. Counting it in the denominator only would
 * dock a manager for a fixture the league table charged him with.
 *
 * COMPUTER CLUBS ARE SKIPPED ENTIRELY: they are paid nothing, and they have
 * no season_results row to carry a share on.
 */
export function countFixturesUnderManager(
  rows: FixtureRow[],
  clubs: Map<string, { claimed_by: string | null; squad_selected_at: string | null }>,
  into: Map<string, Tenure> = new Map(),
): Map<string, Tenure> {
  for (const m of rows) {
    const at = new Date(m.started_at ?? m.match_date).getTime()
    for (const id of [m.home_club_id, m.away_club_id]) {
      if (!id) continue
      const club = clubs.get(id)
      if (!club || club.claimed_by === null) continue
      const t = into.get(id) ?? { played: 0, under: 0 }
      t.played += 1
      if (club.squad_selected_at !== null && at >= new Date(club.squad_selected_at).getTime()) {
        t.under += 1
      }
      into.set(id, t)
    }
  }
  return into
}

/** A club name not already used ANYWHERE. Skips the English placeholder. */
function freshName(taken: Set<string>): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    for (const n of generateClubNames(CLUBS_PER_INSTANCE)) {
      if (n === PLACEHOLDER_NAME) continue
      const key = n.toLowerCase()
      if (!taken.has(key)) {
        taken.add(key)
        return n
      }
    }
  }
  throw new Error('Could not find a unique club name.')
}

/**
 * Same squad-role logic as leagueCreator: best player for each slot of a
 * 4-4-2, next 7 on the bench, the rest reserves.
 */
const STARTING_XI_SHAPE = [
  'GK',
  'LB', 'CB', 'CB', 'RB',
  'LM', 'CM', 'CM', 'RM',
  'ST', 'ST',
]

function aiRoles(players: GeneratedPlayer[]): (GeneratedPlayer & { squad_role: string })[] {
  const pool = players.map((p) => ({ ...p, squad_role: 'Reserve' }))
  const taken = new Set<number>()

  for (const slot of STARTING_XI_SHAPE) {
    let bestIdx = -1
    let bestRating = -1
    pool.forEach((p, idx) => {
      if (taken.has(idx) || p.position !== slot) return
      if (p.overall_rating > bestRating) {
        bestRating = p.overall_rating
        bestIdx = idx
      }
    })
    if (bestIdx === -1) {
      pool.forEach((p, idx) => {
        if (taken.has(idx)) return
        if (p.overall_rating > bestRating) {
          bestRating = p.overall_rating
          bestIdx = idx
        }
      })
    }
    if (bestIdx !== -1) {
      pool[bestIdx].squad_role = 'Starting XI'
      taken.add(bestIdx)
    }
  }

  pool
    .map((p, idx) => ({ p, idx }))
    .filter(({ idx }) => !taken.has(idx))
    .sort((a, b) => b.p.overall_rating - a.p.overall_rating)
    .slice(0, 7)
    .forEach(({ idx }) => {
      pool[idx].squad_role = 'Bench'
    })

  return pool
}

// ---------------------------------------------------------------- planner

/**
 * Build the rollover plan for the active season.
 *
 * requireReady: stop early (cheaply) if any match is still unplayed. The
 * preview passes false, so it can show "what would happen if the season
 * ended now".
 */
export async function buildRolloverPlan(
  db: SupabaseClient,
  opts: { requireReady: boolean },
): Promise<RolloverBuild> {
  // ---- the season being closed ----------------------------------------
  const { data: activeRows, error: activeErr } = await db
    .from('seasons')
    .select('id, season_number, start_date')
    .eq('is_active', true)

  if (activeErr) throw new Error(`Could not read seasons: ${activeErr.message}`)
  if (!activeRows || activeRows.length !== 1) {
    throw new Error(`Expected exactly 1 active season, found ${activeRows?.length ?? 0}.`)
  }

  const season = activeRows[0] as { id: string; season_number: number; start_date: string }

  const { count: remainingCount, error: remErr } = await db
    .from('matches')
    .select('id', { count: 'exact', head: true })
    .eq('season_id', season.id)
    .neq('status', 'completed')

  if (remErr) throw new Error(`Could not count matches: ${remErr.message}`)

  const remainingMatches = remainingCount ?? 0
  const ready = remainingMatches === 0

  if (opts.requireReady && !ready) {
    return { ready, remainingMatches, plan: null, summary: null }
  }

  const { data: firstMatch, error: firstErr } = await db
    .from('matches')
    .select('match_date')
    .eq('season_id', season.id)
    .order('match_date', { ascending: true })
    .limit(1)
    .maybeSingle()

  if (firstErr) throw new Error(`Could not read fixtures: ${firstErr.message}`)

  const firstKickoff = new Date(firstMatch?.match_date ?? season.start_date)
  const evidence: RolloverSummary['eligibility'] = []

  // ---- the season being opened ----------------------------------------
  const nextStart = new Date(new Date(season.start_date).getTime() + WEEK_MS)

  const { data: allSeasons, error: seasonsErr } = await db
    .from('seasons')
    .select('id, season_number, start_date')

  if (seasonsErr) throw new Error(`Could not read seasons: ${seasonsErr.message}`)

  const seasonList = (allSeasons ?? []) as { id: string; season_number: number; start_date: string }[]

  const existingNext = seasonList
    .filter((s) => s.id !== season.id)
    .filter((s) => new Date(s.start_date).getTime() === nextStart.getTime())
    .sort((a, b) => a.season_number - b.season_number)[0]

  const w = seasonWindows(nextStart)
  const maxNumber = Math.max(0, ...seasonList.map((s) => s.season_number))

  const newSeason = {
    id: existingNext?.id ?? randomUUID(),
    season_number: existingNext?.season_number ?? maxNumber + 1,
    start_date: w.start_date.toISOString(),
    end_date: w.end_date.toISOString(),
    transfer_window_1_open: w.transfer_window_1_open.toISOString(),
    transfer_window_1_close: w.transfer_window_1_close.toISOString(),
    transfer_window_2_open: w.transfer_window_2_open.toISOString(),
    transfer_window_2_close: w.transfer_window_2_close.toISOString(),
  }

  // ---- leagues, tables and clubs --------------------------------------
  const { data: leagueRows, error: leagueErr } = await db
    .from('leagues')
    .select('id, name, tier')
    .eq('season_id', season.id)

  if (leagueErr) throw new Error(`Could not read leagues: ${leagueErr.message}`)

  const oldLeagues = (leagueRows ?? []) as LeagueRow[]

  for (const l of oldLeagues) {
    if (!TIERS.includes(l.tier as Tier)) {
      throw new Error(`League "${l.name}" has an unknown tier "${l.tier}".`)
    }
  }

  let standings: Standing[] = []
  if (oldLeagues.length > 0) {
    const { data, error } = await db
      .from('league_clubs')
      .select('league_id, club_id, rotation_slot, played, won, drawn, lost, goals_for, goals_against, points')
      .in('league_id', oldLeagues.map((l) => l.id))

    if (error) throw new Error(`Could not read league tables: ${error.message}`)
    standings = (data ?? []) as Standing[]
  }

  const clubMap = new Map<string, ClubRow>()
  if (standings.length > 0) {
    const { data, error } = await db
      .from('clubs')
      .select('id, name, claimed_by, squad_selected_at')
      .in('id', standings.map((s) => s.club_id))

    if (error) throw new Error(`Could not read clubs: ${error.message}`)
    for (const c of (data ?? []) as ClubRow[]) clubMap.set(c.id, c)
  }

  /**
   * ---- 114: HOW MUCH OF THE SEASON EACH MANAGER'S OWN SQUAD PLAYED -------
   *
   * Counted now, because apply_rollover deletes these fixtures at step 4 and
   * the prize is not worked out until ageIfDue runs after that.
   *
   * WHICH INSTANT EACH FIXTURE IS JUDGED ON: coalesce(started_at,
   * match_date). `started_at` (010) is when the engine actually kicked the
   * fixture off, recorded by playMatch; a fixture can start later than it was
   * scheduled, and the real instant is the one that decides whose squad
   * played it. It is null on exactly one route -- forfeit_fixture (085:130)
   * takes a fixture straight from scheduled to completed without the engine
   * -- and for a fixture nobody played, the date it was due is the only fact
   * there is.
   *
   * FORFEITS COUNT IN BOTH HALVES. They must: 085:153-168 does
   * `played = played + 1` for a walkover and for a double forfeit alike, so
   * the league table has already charged the club with them. Leaving them out
   * of the numerator only would dock a manager for a fixture he was counted
   * for; leaving them out of both would put this count at odds with
   * `played`, which is the denominator.
   *
   * squad_selected_at IS NOT A TAKEOVER TIME -- nothing in the schema records
   * one. It is when THIS manager's squad was registered: a one-time slot,
   * claimed by replace_squad (003), refused a second time by the squad-select
   * route, and set back to null by claimClub for the next manager. So no
   * earlier manager's setup can survive it, and the measure is deliberately
   * conservative: a fixture played between a claim and the squad going in was
   * played with the setup the club was handed, and is not credited.
   *
   * Ordered by id, not match_date: paging a range over a non-unique sort key
   * can drop or repeat a row where the dates tie.
   */
  const tenure = new Map<string, Tenure>()
  if (standings.length > 0) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db
        .from('matches')
        .select('home_club_id, away_club_id, match_date, started_at')
        .eq('season_id', season.id)
        .eq('status', 'completed')
        .not('league_id', 'is', null)
        .order('id')
        .range(from, from + 999)

      if (error) throw new Error(`Could not read fixtures for the prize share: ${error.message}`)

      countFixturesUnderManager((data ?? []) as FixtureRow[], clubMap, tenure)

      if (!data || data.length < 1000) break
    }
  }

  // ---- rank every league and decide each human's outcome ---------------
  const results: SeasonResult[] = []
  const nextLeagues: NextLeague[] = []
  const movers: {
    clubId: string
    name: string
    pos: number
    outcome: Outcome
    targetTier: Tier
  }[] = []

  const sortedOld = [...oldLeagues].sort((a, b) => {
    const t = TIERS.indexOf(a.tier as Tier) - TIERS.indexOf(b.tier as Tier)
    return t !== 0 ? t : leagueNumber(a.name) - leagueNumber(b.name)
  })

  for (const league of sortedOld) {
    const tier = league.tier as Tier
    const tierIdx = TIERS.indexOf(tier)
    const rows = standings.filter((s) => s.league_id === league.id)

    const ranked = [...rows].sort((a, b) => {
      const ap = a.points ?? 0
      const bp = b.points ?? 0
      if (bp !== ap) return bp - ap
      const agd = (a.goals_for ?? 0) - (a.goals_against ?? 0)
      const bgd = (b.goals_for ?? 0) - (b.goals_against ?? 0)
      if (bgd !== agd) return bgd - agd
      if ((b.goals_for ?? 0) !== (a.goals_for ?? 0)) return (b.goals_for ?? 0) - (a.goals_for ?? 0)
      const an = clubMap.get(a.club_id)?.name ?? ''
      const bn = clubMap.get(b.club_id)?.name ?? ''
      return an.localeCompare(bn)
    })

    const next: NextLeague = {
      id: league.id,
      name: league.name,
      tier,
      number: leagueNumber(league.name),
      isNew: false,
      members: [],
      newAiClubs: 0,
      replacedAiClubs: 0,
    }

    const n = ranked.length

    ranked.forEach((s, i) => {
      const pos = i + 1
      const club = clubMap.get(s.club_id)
      if (!club) throw new Error(`League "${league.name}" lists a club that does not exist.`)

      if (club.claimed_by === null) {
        next.members.push({
          clubId: club.id,
          name: club.name,
          human: false,
          oldSlot: s.rotation_slot ?? 999,
          finalPos: pos,
        })
        return
      }

      const eligible =
        club.squad_selected_at !== null &&
        new Date(club.squad_selected_at).getTime() <= firstKickoff.getTime()

      // WRITTEN DOWN (chat 41). Season 5 ruled Da Newbreed ineligible with a
      // squad date three days before the season's first kickoff, and nobody
      // could say why: the rollover deletes the old fixtures, so the evidence
      // went with them. Now every decision is kept with what it compared.
      const part = tenure.get(club.id) ?? { played: 0, under: 0 }

      evidence.push({
        club: club.name,
        squadSelectedAt: club.squad_selected_at,
        firstKickoff: firstKickoff.toISOString(),
        eligible,
        playedUnderManager: part.under,
        fixturesCounted: part.played,
        standingsPlayed: s.played ?? 0,
      })

      let outcome: Outcome = 'stayed'
      if (eligible && pos <= PROMOTED && tierIdx < TIERS.length - 1) outcome = 'promoted'
      else if (eligible && pos > n - RELEGATED && tierIdx > 0) outcome = 'relegated'

      results.push({
        club_id: club.id,
        manager_id: club.claimed_by,
        club_name: club.name,
        league_name: league.name,
        tier,
        position: pos,
        played: s.played ?? 0,
        won: s.won ?? 0,
        drawn: s.drawn ?? 0,
        lost: s.lost ?? 0,
        goals_for: s.goals_for ?? 0,
        goals_against: s.goals_against ?? 0,
        points: s.points ?? 0,
        outcome,
        eligible,
        played_under_manager: part.under,
      })

      if (outcome === 'stayed') {
        next.members.push({
          clubId: club.id,
          name: club.name,
          human: true,
          oldSlot: s.rotation_slot ?? 999,
          finalPos: pos,
        })
      } else {
        movers.push({
          clubId: club.id,
          name: club.name,
          pos,
          outcome,
          targetTier: TIERS[tierIdx + (outcome === 'promoted' ? 1 : -1)],
        })
      }
    })

    nextLeagues.push(next)
  }

  // ---- place every moving human ----------------------------------------
  const deleteClubIds: string[] = []
  const tierChanges: { club_id: string; league_tier: string }[] = []

  movers.sort((a, b) => {
    const t = TIERS.indexOf(a.targetTier) - TIERS.indexOf(b.targetTier)
    if (t !== 0) return t
    if (a.outcome !== b.outcome) return a.outcome === 'promoted' ? -1 : 1
    return a.pos - b.pos
  })

  for (const m of movers) {
    const candidates = nextLeagues
      .filter((l) => l.tier === m.targetTier)
      .sort((a, b) => a.number - b.number)

    let target = candidates.find(
      (l) => l.members.length < CLUBS_PER_INSTANCE || l.members.some((x) => !x.human),
    )

    if (!target) {
      const number = Math.max(0, ...candidates.map((l) => l.number)) + 1
      target = {
        id: randomUUID(),
        name: `${m.targetTier} League ${number}`,
        tier: m.targetTier,
        number,
        isNew: true,
        members: [],
        newAiClubs: 0,
        replacedAiClubs: 0,
      }
      nextLeagues.push(target)
    }

    if (target.members.length >= CLUBS_PER_INSTANCE) {
      // no empty place: replace the AI club that finished lowest
      const lowest = target.members
        .filter((x) => !x.human)
        .sort((a, b) => b.finalPos - a.finalPos)[0]

      target.members = target.members.filter((x) => x.clubId !== lowest.clubId)
      deleteClubIds.push(lowest.clubId)
      target.replacedAiClubs++
    }

    target.members.push({
      clubId: m.clubId,
      name: m.name,
      human: true,
      oldSlot: 999,
      finalPos: 999,
    })
    tierChanges.push({ club_id: m.clubId, league_tier: m.targetTier })
  }

  // ---- finalise every league -------------------------------------------
  const deleteLeagueIds: string[] = []
  const keepLeagueIds: string[] = []
  const newLeaguesOut: { id: string; name: string; tier: string }[] = []
  const newClubs: RolloverPlan['new_clubs'] = []
  const newPlayers: Record<string, unknown>[] = []
  const memberships: RolloverPlan['memberships'] = []
  const fixtures: RolloverPlan['fixtures'] = []
  const destination = new Map<string, string>()
  const leagueSummary: RolloverSummary['leagues'] = []

  let colorIdx = Math.floor(Math.random() * AI_COLORS.length)

  /**
   * A CLUB NAME IS UNIQUE IN THE WORLD, NOT IN ITS DIVISION (chat 45).
   *
   * freshName() took a set of names already in use, and the caller built
   * it from that league's members alone -- "not already used in this
   * league", as its comment said. So a name taken in Gold looked free in
   * Platinum, and with 35 prefixes against 18 suffixes and a hundred
   * clubs, collisions were not unlikely but expected.
   *
   * They duly arrived. The season 10 rollover left Oshogbo City in two
   * divisions, Calabar Rangers in two, and Jos City in three. Nothing
   * breaks -- they are separate clubs with separate ids -- but a results
   * feed or a transfer list showing two Jos Citys reads as a bug.
   *
   * One set for the whole world, built from every league's members before
   * any of them is filled, and passed to each in turn. freshName adds
   * what it allocates, so a name taken while filling Bronze is already
   * spoken for by the time Elite is filled.
   */
  const usedNames = new Set<string>(
    nextLeagues.flatMap((x) => x.members.map((m) => m.name.toLowerCase())),
  )

  for (const l of nextLeagues) {
    const humans = l.members.filter((x) => x.human).length

    if (humans === 0) {
      // no humans left: the league and all its AI clubs go
      if (!l.isNew) deleteLeagueIds.push(l.id)
      for (const x of l.members) deleteClubIds.push(x.clubId)
      leagueSummary.push({
        name: l.name,
        tier: l.tier,
        action: 'deleted',
        humans: 0,
        newAiClubs: 0,
        replacedAiClubs: l.replacedAiClubs,
      })
      continue
    }

    // fill any empty places with fresh AI clubs at this tier
    const taken = usedNames
    while (l.members.length < CLUBS_PER_INSTANCE) {
      const id = randomUUID()
      const name = freshName(taken)
      const color = AI_COLORS[colorIdx++ % AI_COLORS.length]

      // a style of its own (chat 42): every AI club used to play 4-4-2
      // balanced, so the right answer against a computer club never changed.
      const style = pickAiStyle()

      newClubs.push({
        id,
        name,
        league_tier: l.tier,
        badge_color: color,
        home_kit_color: color,
        away_kit_color: '#FFFFFF',
        selected_formation: style.formation,
        selected_tactic: style.tactic,
      })

      const squad = generateSquad(l.tier)
      const roles = rolesForShape(squad, style.formation)
      squad.forEach((p, i) => {
        newPlayers.push({ ...p, squad_role: roles[i], club_id: id })
      })

      l.members.push({ clubId: id, name, human: false, oldSlot: 1000, finalPos: 999 })
      l.newAiClubs++
    }

    if (l.isNew) newLeaguesOut.push({ id: l.id, name: l.name, tier: l.tier })
    else keepLeagueIds.push(l.id)

    // places 1-20 and a fresh 38-round schedule
    const ordered = [...l.members].sort((a, b) => a.oldSlot - b.oldSlot)
    ordered.forEach((x, i) => {
      memberships.push({ league_id: l.id, club_id: x.clubId, rotation_slot: i + 1 })
      if (x.human) destination.set(x.clubId, l.name)
    })

    const scheduled = scheduleFixtures(
      generateRounds(ordered.map((x) => x.clubId), true),
      nextStart,
    )

    for (const f of scheduled) {
      fixtures.push({
        league_id: l.id,
        round: f.round,
        home_club_id: f.homeClubId,
        away_club_id: f.awayClubId,
        match_date: f.kickoff.toISOString(),
      })
    }

    leagueSummary.push({
      name: l.name,
      tier: l.tier,
      action: l.isNew ? 'new' : 'kept',
      humans,
      newAiClubs: l.newAiClubs,
      replacedAiClubs: l.replacedAiClubs,
    })
  }

  const plan: RolloverPlan = {
    old_season_id: season.id,
    new_season: newSeason,
    results,
    delete_club_ids: deleteClubIds,
    delete_league_ids: deleteLeagueIds,
    keep_league_ids: keepLeagueIds,
    new_leagues: newLeaguesOut,
    new_clubs: newClubs,
    new_players: newPlayers,
    tier_changes: tierChanges,
    memberships,
    fixtures,
  }

  const firstNewKickoff = fixtures.reduce<Date | null>((min, f) => {
    const d = new Date(f.match_date)
    return !min || d < min ? d : min
  }, null)

  const summary: RolloverSummary = {
    eligibility: evidence,
    closingSeason: season.season_number,
    openingSeason: newSeason.season_number,
    reusesExistingSeason: Boolean(existingNext),
    firstKickoffWAT: firstNewKickoff ? formatWAT(firstNewKickoff) : 'no fixtures',
    humans: results.map((r) => ({
      club: r.club_name,
      league: r.league_name,
      position: r.position,
      eligible: r.eligible,
      outcome: r.outcome,
      nextLeague: destination.get(r.club_id) ?? '(none)',
    })),
    leagues: leagueSummary,
    counts: {
      aiClubsDeleted: deleteClubIds.length,
      aiClubsCreated: newClubs.length,
      playersCreated: newPlayers.length,
      fixtures: fixtures.length,
    },
  }

  return { ready, remainingMatches, plan, summary }
}
