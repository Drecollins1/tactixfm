/**
 * Tactix FM — the club a visitor is lent  (/look-around)
 *
 * ONE CLUB, FOUR SCREENS. Everything the guest preview shows comes from
 * here: the eleven on the tactical pitch is the eleven on the pitch in the
 * live match, the league table is the league that eleven is playing in, and
 * the squad on the market screen is the same squad again. A preview whose
 * four areas disagree about who plays for you is four demos, not one club.
 *
 * NOTHING HERE IS REAL AND IT SAYS SO. Not a club, not a player, not a
 * result. Real clubs under invented results is the reason /dev/market and
 * /dev/offers are closed on the live site -- invented business under a real
 * name gets read as news. This page is open to the public, so the club is
 * called Demo City, the badge beside it says DEMO, and every name in here is
 * made up. The one thing that IS real is the football: the match is played
 * by the game's own engine in the visitor's browser.
 *
 * AND IT TOUCHES NOTHING. No fetch, no Supabase client, no route handler --
 * this file is a constant, and the four areas keep what a visitor does in
 * React state. There is no path from the preview to the database.
 */
import type { Player, Position, Team, Tactic } from '../../lib/engine/types'

export const CLUB = 'Demo City'
export const OPPONENT = 'Harbour Rangers'
export const TIER = 'Gold'
export const COINS = 318_500

/** A man as the preview holds him: enough for all four screens at once. */
export interface DemoMan {
  id: string
  name: string
  position: Position
  rating: number
  potential: number
  age: number
  profile: string | null
  freshness: number
  injured_for: number
  /** where he stands when that is not his own position */
  plays: Position | null
  starter: boolean
  value: number
  apps: number
  goals: number
  assists: number
}

const man = (
  id: string, name: string, position: Position, rating: number,
  o: Partial<DemoMan> = {},
): DemoMan => ({
  id, name, position, rating,
  potential: o.potential ?? Math.min(99, rating + 3),
  age: o.age ?? 26,
  profile: o.profile ?? null,
  freshness: o.freshness ?? 92,
  injured_for: o.injured_for ?? 0,
  plays: o.plays ?? null,
  starter: o.starter ?? false,
  value: o.value ?? rating * 3_200,
  apps: o.apps ?? 14,
  goals: o.goals ?? 0,
  assists: o.assists ?? 0,
})

/**
 * THE ELEVEN, in a 4-3-3, with one man already out of position -- a right
 * back standing at left back, which is the thing real squads do and the
 * thing a visitor should see the pitch explain.
 */
export const SQUAD: DemoMan[] = [
  man('d1', 'M. Okonkwo', 'GK', 81, { starter: true, age: 29, profile: 'Shot-Stopper', apps: 16 }),
  man('d2', 'F. Okafor', 'RB', 78, { starter: true, age: 24, profile: 'Full-Back (Attacking)', apps: 16, assists: 4 }),
  man('d3', 'O. Mensah', 'CB', 83, { starter: true, age: 28, profile: 'Ball-Playing Defender', apps: 15, goals: 2 }),
  man('d4', 'E. Okonkwo', 'CB', 80, { starter: true, age: 31, profile: 'Stopper', apps: 16 }),
  // a right back at left back: his feet are a right back's, his line is the left
  man('d5', 'I. Owusu', 'RB', 76, { starter: true, age: 22, plays: 'LB', profile: 'Full-Back (Attacking)', apps: 11 }),
  man('d6', 'N. Adeyemi', 'CDM', 82, { starter: true, age: 27, profile: 'Ball-Winner', apps: 16, assists: 2 }),
  man('d7', 'F. Chukwu', 'CAM', 85, { starter: true, age: 25, profile: 'Playmaker', apps: 16, goals: 5, assists: 9 }),
  man('d8', 'M. Dembele', 'CM', 79, { starter: true, age: 23, profile: 'Box-to-Box', apps: 14, goals: 3 }),
  man('d9', 'A. Babatunde', 'LW', 86, { starter: true, age: 26, profile: 'Winger', apps: 16, goals: 11, assists: 6 }),
  man('d10', 'S. Diallo', 'ST', 84, { starter: true, age: 28, profile: 'Poacher', apps: 15, goals: 13 }),
  man('d11', 'U. Diallo', 'RW', 77, { starter: true, age: 21, potential: 88, profile: 'Winger', apps: 12, goals: 4, assists: 3 }),

  man('d12', 'K. Mensah', 'GK', 72, { age: 33, profile: 'Sweeper Keeper', apps: 2 }),
  man('d13', 'T. Afolabi', 'CB', 75, { age: 20, potential: 86, profile: 'Ball-Playing Defender', apps: 6 }),
  man('d14', 'R. Eze', 'CM', 76, { age: 30, profile: 'Playmaker', apps: 9, assists: 3 }),
  man('d15', 'B. Keita', 'LM', 74, { age: 19, potential: 85, profile: 'Winger', apps: 5, goals: 1 }),
  man('d16', 'O. Babatunde', 'CF', 78, { age: 32, profile: 'Target Man', apps: 8, goals: 4, freshness: 84 }),
  man('d17', 'C. Nwachukwu', 'RB', 71, { age: 24, apps: 3, injured_for: 2, freshness: 61 }),
  man('d18', 'L. Toure', 'CDM', 73, { age: 27, profile: 'Ball-Winner', apps: 7 }),
]

export const XI = SQUAD.filter((p) => p.starter)
export const BENCH = SQUAD.filter((p) => !p.starter)

/* ------------------------------------------------------------ the league */

export interface Row {
  club: string
  played: number
  won: number
  drawn: number
  lost: number
  for: number
  against: number
  /** this club is the visitor's */
  mine?: boolean
}

/** Ten clubs, all invented, with Demo City fourth and chasing. */
export const TABLE: Row[] = [
  { club: 'Northside United', played: 16, won: 11, drawn: 3, lost: 2, for: 34, against: 15 },
  { club: 'Rivertown Athletic', played: 16, won: 10, drawn: 4, lost: 2, for: 31, against: 16 },
  { club: 'Harbour Rangers', played: 16, won: 10, drawn: 2, lost: 4, for: 29, against: 19 },
  { club: CLUB, played: 16, won: 9, drawn: 4, lost: 3, for: 33, against: 18, mine: true },
  { club: 'Eastgate Town', played: 16, won: 7, drawn: 5, lost: 4, for: 24, against: 20 },
  { club: 'Starlight FC', played: 16, won: 6, drawn: 4, lost: 6, for: 22, against: 23 },
  { club: 'Marketside Albion', played: 16, won: 5, drawn: 4, lost: 7, for: 19, against: 25 },
  { club: 'Hillfort Rovers', played: 16, won: 4, drawn: 4, lost: 8, for: 17, against: 27 },
  { club: 'Old Quarry FC', played: 16, won: 3, drawn: 3, lost: 10, for: 14, against: 31 },
  { club: 'Lantern Bay', played: 16, won: 2, drawn: 3, lost: 11, for: 12, against: 36 },
]

export interface Played {
  home: string
  away: string
  homeScore: number
  awayScore: number
  when: string
}

export const RESULTS: Played[] = [
  { home: CLUB, away: 'Lantern Bay', homeScore: 3, awayScore: 0, when: 'Matchday 16' },
  { home: 'Eastgate Town', away: CLUB, homeScore: 1, awayScore: 1, when: 'Matchday 15' },
  { home: CLUB, away: 'Hillfort Rovers', homeScore: 2, awayScore: 1, when: 'Matchday 14' },
  { home: 'Northside United', away: CLUB, homeScore: 2, awayScore: 0, when: 'Matchday 13' },
  { home: CLUB, away: 'Marketside Albion', homeScore: 4, awayScore: 1, when: 'Matchday 12' },
]

export interface Fixture {
  home: string
  away: string
  when: string
  /** the one the preview opens on */
  next?: boolean
}

export const FIXTURES: Fixture[] = [
  { home: CLUB, away: OPPONENT, when: 'Today, 19:00', next: true },
  { home: CLUB, away: 'Rivertown Athletic', when: 'Tomorrow, 09:00' },
  { home: 'Old Quarry FC', away: CLUB, when: 'Tomorrow, 13:00' },
  { home: CLUB, away: 'Starlight FC', when: 'Tomorrow, 19:00' },
  { home: 'Eastgate Town', away: CLUB, when: 'Wednesday, 11:00' },
]

/* ----------------------------------------------------------- the market */

export interface Listed {
  id: string
  name: string
  age: number
  position: Position
  rating: number
  potential: number
  price: number
  star: boolean
  profile: string | null
}

/** Free agents in this club's pool, the way the real market lists them. */
export const POOL: Listed[] = [
  { id: 'm1', name: 'V. Asante', age: 24, position: 'CB', rating: 88, potential: 92, price: 412_000, star: true, profile: 'Ball-Playing Defender' },
  { id: 'm2', name: 'G. Mokoena', age: 27, position: 'ST', rating: 87, potential: 88, price: 386_000, star: true, profile: 'Complete Forward' },
  { id: 'm3', name: 'P. Ndlovu', age: 30, position: 'CM', rating: 83, potential: 83, price: 206_000, star: false, profile: 'Playmaker' },
  { id: 'm4', name: 'D. Khumalo', age: 22, position: 'RW', rating: 80, potential: 90, price: 174_000, star: false, profile: 'Winger' },
  { id: 'm5', name: 'J. Adjei', age: 33, position: 'GK', rating: 82, potential: 82, price: 96_000, star: false, profile: 'Shot-Stopper' },
  { id: 'm6', name: 'H. Musa', age: 26, position: 'LB', rating: 79, potential: 82, price: 118_000, star: false, profile: 'Full-Back (Attacking)' },
  { id: 'm7', name: 'Z. Ibrahim', age: 19, position: 'CAM', rating: 72, potential: 89, price: 64_000, star: false, profile: 'Playmaker' },
  { id: 'm8', name: 'W. Dlamini', age: 35, position: 'CDM', rating: 81, potential: 81, price: 0, star: false, profile: 'Ball-Winner' },
]

export interface AtAnotherClub extends Listed {
  club: string
  worth: number
}

/** And what the rest of the league has, which is the other half of the screen. */
export const OTHERS: AtAnotherClub[] = [
  { id: 'o1', name: 'K. Afolabi', age: 25, position: 'ST', rating: 90, potential: 93, price: 0, star: false, profile: 'Poacher', club: 'Northside United', worth: 520_000 },
  { id: 'o2', name: 'S. Owusu', age: 28, position: 'CM', rating: 86, potential: 86, price: 0, star: false, profile: 'Box-to-Box', club: 'Rivertown Athletic', worth: 348_000 },
  { id: 'o3', name: 'T. Eze', age: 23, position: 'LW', rating: 84, potential: 91, price: 0, star: false, profile: 'Winger', club: 'Harbour Rangers', worth: 402_000 },
  { id: 'o4', name: 'B. Taiwo', age: 31, position: 'CB', rating: 85, potential: 85, price: 0, star: false, profile: 'Stopper', club: 'Eastgate Town', worth: 214_000 },
  { id: 'o5', name: 'N. Keita', age: 20, position: 'RB', rating: 76, potential: 88, price: 0, star: false, profile: 'Full-Back (Attacking)', club: 'Starlight FC', worth: 142_000 },
  { id: 'o6', name: 'A. Mensah', age: 29, position: 'GK', rating: 84, potential: 84, price: 0, star: false, profile: 'Sweeper Keeper', club: 'Hillfort Rovers', worth: 168_000 },
]

/* ------------------------------------------------- the side the engine plays */

/**
 * The eleven as the ENGINE wants it. Same men, same names, same ratings as
 * every other screen -- `plays` carried across, so the right back standing
 * at left back is the same man standing there on the pitch.
 */
export function engineSide(
  men: { name: string; position: Position; rating: number; plays?: Position | null; profile?: string | null }[],
  name: string,
  formation: string,
  tactic: Tactic,
  stadium = 3,
): Team {
  return {
    name,
    formation,
    tactic,
    stadium,
    players: men.map((m) => ({
      name: m.name,
      position: m.position,
      rating: m.rating,
      profile: m.profile ?? null,
      freshness: 100,
      ...(m.plays ? { plays: m.plays } : {}),
    } as Player)),
  }
}

const RIVAL: { name: string; position: Position; rating: number }[] = [
  { name: 'C. Dlamini', position: 'GK', rating: 79 },
  { name: 'R. Taiwo', position: 'RB', rating: 76 },
  { name: 'L. Asante', position: 'CB', rating: 82 },
  { name: 'Y. Mokoena', position: 'CB', rating: 80 },
  { name: 'D. Keita', position: 'LB', rating: 75 },
  { name: 'T. Eze', position: 'LM', rating: 84 },
  { name: 'J. Nwachukwu', position: 'CDM', rating: 81 },
  { name: 'P. Afolabi', position: 'CM', rating: 78 },
  { name: 'O. Musa', position: 'RM', rating: 77 },
  { name: 'G. Ibrahim', position: 'ST', rating: 83 },
  { name: 'E. Adjei', position: 'ST', rating: 80 },
]

/** The side Demo City are away to tonight. */
export const RIVAL_SIDE = (tactic: Tactic = 'balanced') =>
  engineSide(RIVAL, OPPONENT, '4-4-2', tactic, 4)

export const MY_SIDE = (tactic: Tactic = 'attacking', formation = '4-3-3') =>
  engineSide(XI, CLUB, formation, tactic, 3)
