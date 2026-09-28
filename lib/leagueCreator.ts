/**
 * Tactix FM — League Instance Creator
 *
 * Builds a complete, playable league instance from nothing:
 *   20 AI clubs -> 25-man squads each -> 380 fixtures across 38 rounds
 *   -> standings rows -> all written to Supabase in one go.
 *
 * Used when a manager signs up and no tier instance has an open slot.
 */

import { pickAiStyle, rolesForShape } from './aiStyle'
import { SupabaseClient } from '@supabase/supabase-js'
import { generateSquad, Tier, GeneratedPlayer } from './playerGenerator'
import { generateRounds, scheduleFixtures } from './fixtureGenerator'

export const CLUBS_PER_INSTANCE = 20

// ---------------------------------------------------------------- club names

/**
 * Nigerian / African club names. One is drawn per slot, so this pool needs to
 * comfortably exceed CLUBS_PER_INSTANCE to keep instances feeling distinct.
 */
const CLUB_PREFIXES = [
  'Lagos', 'Abuja', 'Kano', 'Ibadan', 'Enugu', 'Port Harcourt', 'Benin',
  'Kaduna', 'Jos', 'Calabar', 'Owerri', 'Warri', 'Onitsha', 'Abeokuta',
  'Ilorin', 'Maiduguri', 'Sokoto', 'Uyo', 'Aba', 'Zaria', 'Oshogbo',
  'Accra', 'Kumasi', 'Dakar', 'Bamako', 'Abidjan', 'Nairobi', 'Kampala',
  'Lusaka', 'Harare', 'Durban', 'Soweto', 'Gaborone', 'Douala', 'Lome',
]

const CLUB_SUFFIXES = [
  'United', 'FC', 'Rovers', 'City', 'Athletic', 'Rangers', 'Stars',
  'Warriors', 'Lions', 'Eagles', 'Pillars', 'Sunshine', 'Wanderers',
  'Dynamos', 'Kings', 'Chiefs', 'Sharks', 'Falcons',
]

const BADGE_COLORS = [
  '#1B5E20', '#0D47A1', '#B71C1C', '#4A148C', '#E65100', '#004D40',
  '#880E4F', '#1A237E', '#33691E', '#3E2723', '#006064', '#F57F17',
  '#311B92', '#BF360C', '#01579B', '#827717', '#4E342E', '#263238',
]

/** The pivot club, fixed at league_position 1 in the circle method. */
const PIVOT_CLUB_NAME = 'Ashford Town'

function shuffle<T>(arr: T[]): T[] {
  const out = [...arr]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/** Unique club names for one instance. Index 0 is always the pivot. */
export function generateClubNames(count: number): string[] {
  const names = new Set<string>([PIVOT_CLUB_NAME])
  const prefixes = shuffle(CLUB_PREFIXES)

  let i = 0
  while (names.size < count) {
    const prefix = prefixes[i % prefixes.length]
    const suffix = CLUB_SUFFIXES[Math.floor(Math.random() * CLUB_SUFFIXES.length)]
    names.add(`${prefix} ${suffix}`)
    i++
    if (i > count * 40) throw new Error('Could not generate enough unique club names')
  }
  return [...names]
}

// ---------------------------------------------------------------- squad roles

/**
 * The generator returns players in a fixed positional order. Assign squad roles
 * so every club starts with a legal, sensible XI rather than a random one.
 *
 * Starting XI: best-rated player available for each slot of a 4-4-2.
 * Bench: next 7. Reserves: the rest.
 */
const STARTING_XI_SHAPE = [
  'GK',
  'LB', 'CB', 'CB', 'RB',
  'LM', 'CM', 'CM', 'RM',
  'ST', 'ST',
]

function assignSquadRoles(players: GeneratedPlayer[]): (GeneratedPlayer & { squad_role: string })[] {
  const pool = players.map((p) => ({ ...p, squad_role: 'Reserve' }))
  const taken = new Set<number>()

  // fill each XI slot with the best unused player for that position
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
    // if no exact positional match is left, take the best unused player at all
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

  // next 7 best remaining go to the bench
  const remaining = pool
    .map((p, idx) => ({ p, idx }))
    .filter(({ idx }) => !taken.has(idx))
    .sort((a, b) => b.p.overall_rating - a.p.overall_rating)

  remaining.slice(0, 7).forEach(({ idx }) => {
    pool[idx].squad_role = 'Bench'
  })

  return pool
}

// ---------------------------------------------------------------- season dates

/** Monday 00:00 UTC of the week containing (or following) the given date. */
export function nextSeasonStart(from = new Date()): Date {
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()))
  const day = d.getUTCDay()             // 0=Sun .. 6=Sat
  const daysUntilMonday = day === 1 ? 7 : (8 - day) % 7 || 7
  d.setUTCDate(d.getUTCDate() + daysUntilMonday)
  return d
}

interface SeasonWindows {
  start_date: Date
  end_date: Date
  transfer_window_1_open: Date
  transfer_window_1_close: Date
  transfer_window_2_open: Date
  transfer_window_2_close: Date
}

/** Windows are by day: W1 Mon-Wed, W2 Thu-Fri, locked Sat-Sun. */
export function seasonWindows(start: Date): SeasonWindows {
  const day = (n: number, h = 0, m = 0) => {
    const d = new Date(start)
    d.setUTCDate(d.getUTCDate() + n)
    d.setUTCHours(h, m, 0, 0)
    return d
  }
  return {
    start_date: day(0),
    end_date: day(6, 23, 59),
    // Monday and Tuesday (chat 40). These columns are recorded for the season
    // but are not what governs buying -- transfer_window_open() in the
    // database is. They used to say Mon-Wed and Thu-Fri, which agreed with
    // nothing.
    transfer_window_1_open: day(0),
    transfer_window_1_close: day(1, 23, 59),
    transfer_window_2_open: day(0),
    transfer_window_2_close: day(1, 23, 59),
  }
}

// ---------------------------------------------------------------- creator

export interface CreateInstanceResult {
  leagueId: string
  seasonId: string
  clubIds: string[]
  playerCount: number
  fixtureCount: number
}

/**
 * Create a complete league instance for a tier.
 *
 * Requires a Supabase client with write access — call this from a server route
 * using the service role key, never from the browser.
 */
export async function createLeagueInstance(
  db: SupabaseClient,
  tier: Tier,
  opts: { seasonId?: string; seasonStart?: Date; instanceNumber?: number } = {},
): Promise<CreateInstanceResult> {
  // -------- season ------------------------------------------------------
  let seasonId = opts.seasonId
  let seasonStart = opts.seasonStart

  if (!seasonId) {
    const { data: active } = await db
      .from('seasons')
      .select('id, start_date')
      .eq('is_active', true)
      .order('start_date', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (active) {
      seasonId = active.id
      seasonStart = new Date(active.start_date)
    } else {
      const start = opts.seasonStart ?? nextSeasonStart()
      const w = seasonWindows(start)

      const { data: maxRow } = await db
        .from('seasons')
        .select('season_number')
        .order('season_number', { ascending: false })
        .limit(1)
        .maybeSingle()

      const { data: created, error } = await db
        .from('seasons')
        .insert({
          season_number: (maxRow?.season_number ?? 0) + 1,
          start_date: w.start_date.toISOString(),
          end_date: w.end_date.toISOString(),
          transfer_window_1_open: w.transfer_window_1_open.toISOString(),
          transfer_window_1_close: w.transfer_window_1_close.toISOString(),
          transfer_window_2_open: w.transfer_window_2_open.toISOString(),
          transfer_window_2_close: w.transfer_window_2_close.toISOString(),
          is_active: true,
        })
        .select('id, start_date')
        .single()

      if (error) throw new Error(`Failed to create season: ${error.message}`)
      seasonId = created.id
      seasonStart = new Date(created.start_date)
    }
  }
  if (!seasonStart) seasonStart = nextSeasonStart()

  // -------- league ------------------------------------------------------
  const { count: existing } = await db
    .from('leagues')
    .select('id', { count: 'exact', head: true })
    .eq('tier', tier)

  const instanceNumber = opts.instanceNumber ?? (existing ?? 0) + 1

  const { data: league, error: leagueErr } = await db
    .from('leagues')
    .insert({ name: `${tier} League ${instanceNumber}`, tier, season_id: seasonId })
    .select('id')
    .single()

  if (leagueErr) throw new Error(`Failed to create league: ${leagueErr.message}`)
  const leagueId = league.id

  // -------- clubs -------------------------------------------------------
  const names = generateClubNames(CLUBS_PER_INSTANCE)
  const colors = shuffle(BADGE_COLORS)

  // one style per club, decided before they are written (chat 42)
  const styles = names.map(() => {
    const { formation, tactic } = pickAiStyle()
    return { selected_formation: formation, selected_tactic: tactic }
  })
  // the insert hands back only id and name, so the styles are found by name
  const styleByName = new Map(names.map((name, i) => [name, styles[i]]))

  const { data: clubs, error: clubErr } = await db
    .from('clubs')
    .insert(
      names.map((name, i) => ({
        name,
        league_tier: tier,
        badge_color: colors[i % colors.length],
        home_kit_color: colors[i % colors.length],
        away_kit_color: '#FFFFFF',
        // a style of its own, kept for as long as the club exists (chat 42)
        ...styles[i],
        stadium_level: 1,
        coaching_staff_level: 1,
        training_facilities_level: 1,
      })),
    )
    .select('id, name')

  if (clubErr) throw new Error(`Failed to create clubs: ${clubErr.message}`)

  // keep the pivot first so it lands at league_position 1 in the fixture rotation
  const ordered = [
    clubs.find((c) => c.name === PIVOT_CLUB_NAME)!,
    ...clubs.filter((c) => c.name !== PIVOT_CLUB_NAME),
  ]
  const clubIds = ordered.map((c) => c.id)

  // -------- squads ------------------------------------------------------
  // Each club is picked to suit the shape it plays (chat 42): a 3-5-2 club
  // fields five midfielders, a 4-3-3 club three forwards. The engine reads
  // the shape a side actually fields, so the style would mean nothing
  // otherwise.
  const allPlayers = ordered.flatMap((club) => {
    const squad = generateSquad(tier)
    const roles = rolesForShape(
      squad,
      styleByName.get(club.name)?.selected_formation ?? '4-4-2',
    )
    return squad.map((p, i) => ({ ...p, squad_role: roles[i], club_id: club.id }))
  })

  const { error: playerErr } = await db.from('players').insert(allPlayers)
  if (playerErr) throw new Error(`Failed to create players: ${playerErr.message}`)

  // -------- standings ---------------------------------------------------
  const { error: standingsErr } = await db.from('league_clubs').insert(
    clubIds.map((club_id, i) => ({
      league_id: leagueId,
      club_id,
      rotation_slot: i + 1,
      played: 0, won: 0, drawn: 0, lost: 0,
      goals_for: 0, goals_against: 0, points: 0,
    })),
  )
  if (standingsErr) throw new Error(`Failed to create standings: ${standingsErr.message}`)

  // -------- fixtures ----------------------------------------------------
  const allRounds = scheduleFixtures(generateRounds(clubIds, true), seasonStart)

  /**
   * A LEAGUE BUILT MID-SEASON PLAYS ONLY THE ROUNDS THAT ARE LEFT (chat 42).
   *
   * When a tier fills up, the 21st signup gets a brand-new league. Its season
   * start is the ACTIVE season's -- last Monday -- so every round already in
   * the past was being created as overdue, and the scheduler plays overdue
   * matches at once: the new manager's first minutes would have been his
   * club playing round after round back to back, before he had picked a man.
   *
   * So a whole round is left out if its first kickoff is in the past or less
   * than ten minutes away (a round is staggered over 54 minutes, so judging
   * match by match would split a round and leave the table uneven). Every club
   * in the league plays the same rounds; next season it runs a full 38.
   */
  const cutoff = Date.now() + 10 * 60 * 1000
  const firstKickoff = new Map<number, number>()
  for (const f of allRounds) {
    const t = f.kickoff.getTime()
    firstKickoff.set(f.round, Math.min(firstKickoff.get(f.round) ?? t, t))
  }
  const scheduled = allRounds.filter((f) => (firstKickoff.get(f.round) ?? 0) >= cutoff)

  // late on a Sunday there may be no rounds left at all: nothing to insert
  const { error: fixtureErr } = scheduled.length === 0 ? { error: null } : await db.from('matches').insert(
    scheduled.map((f) => ({
      league_id: leagueId,
      season_id: seasonId,
      round: f.round,
      home_club_id: f.homeClubId,
      away_club_id: f.awayClubId,
      match_date: f.kickoff.toISOString(),
      status: 'scheduled',
      // NO OVERRIDE AT KICKOFF (chat 41). home_formation / away_formation /
      // home_tactic / away_tactic mean "changed during THIS match" and nothing
      // else. They were being filled in here with 4-4-2 and balanced, which was
      // harmless only while the engine ignored them -- the moment it started
      // reading them, every match in the game was played 4-4-2 and balanced
      // whatever the club page said, and Ola lost matches to it before anyone
      // spotted why. Left unset, they mean "whatever the club has chosen".
      // A trigger (028) now blanks them on insert whatever any writer does.
      stats_applied: false,
    })),
  )
  if (fixtureErr) throw new Error(`Failed to create fixtures: ${fixtureErr.message}`)

  return {
    leagueId,
    seasonId: seasonId!,
    clubIds,
    playerCount: allPlayers.length,
    fixtureCount: scheduled.length,
  }
}
