/**
 * Tactix FM — Player Pool Generator
 *
 * Used in two places:
 *   1. Signup — generatePool(tier, 18) gives a new manager players to pick from
 *   2. League instance creation — generateSquad(tier) builds a 25-man AI squad
 *
 * PROFILES (chat 40). Attributes used to be the overall rating times a fixed
 * figure for the position, plus a few points of noise -- so every 60-rated
 * striker was the same 60-rated striker and there was nothing to read. Now
 * each player is born with a named profile (Poacher, Target Man, Ball-Winner,
 * Sweeper Keeper and so on) that swings his attributes 10-18 points around his
 * rating.
 *
 * It stays ZERO-SUM: after the swing, every player is corrected so his group
 * strength lands exactly on his overall rating. A profile moves ability from
 * one quality to another and never adds any, so a 66 is a 66 whatever he is --
 * which is what keeps the market, where players are priced by rating, honest.
 * The shared numbers behind all of this live in lib/engine/attributes.ts.
 */

import {
  ATTRIBUTE_NAMES,
  archetypeOf,
  groupStrengthOf,
  profilesFor,
  type AttributeName,
  type Attributes,
  type Profile,
} from './engine/attributes'
import {
  INTAKE_AGE_MIN,
  INTAKE_AGE_MAX,
  PROSPECT_RATING_OFFSET,
  PROSPECT_RATING_SPREAD,
  drawPotential,
} from './academy'

// ---------------------------------------------------------------- types

export type Tier = 'Bronze' | 'Silver' | 'Gold' | 'Platinum' | 'Elite'

export type Position =
  | 'GK' | 'CB' | 'LB' | 'RB'
  | 'CDM' | 'CM' | 'CAM' | 'LM' | 'RM'
  | 'ST' | 'CF' | 'LW' | 'RW'

export interface GeneratedPlayer extends Attributes {
  name: string
  age: number
  position: Position
  overall_rating: number
  potential_rating: number
  /** the named profile, e.g. "Poacher" — shown on the player card */
  profile: string
  is_youth_player: boolean
}

// ---------------------------------------------------------------- tiers

const TIER_RATINGS: Record<Tier, { min: number; max: number; avg: number }> = {
  Bronze:   { min: 50, max: 65, avg: 57 },
  Silver:   { min: 56, max: 72, avg: 63 },
  Gold:     { min: 62, max: 78, avg: 69 },
  Platinum: { min: 68, max: 84, avg: 75 },
  Elite:    { min: 74, max: 92, avg: 82 },
}

// ---------------------------------------------------------------- squad shape

/** 25-man AI squad — covers every formation incl. 5-at-the-back and 3-at-the-back */
const AI_SQUAD_SHAPE: Position[] = [
  'GK', 'GK', 'GK',
  'CB', 'CB', 'CB', 'CB', 'LB', 'LB', 'RB', 'RB',
  'CDM', 'CDM', 'CM', 'CM', 'CM', 'CAM', 'CAM', 'LM', 'RM',
  'ST', 'ST', 'CF', 'LW', 'RW',
]

/** 18-player signup pool — enough to field a legal XI in any formation */
const SIGNUP_POOL_SHAPE: Position[] = [
  'GK', 'GK',
  'CB', 'CB', 'CB', 'LB', 'RB',
  'CDM', 'CM', 'CM', 'CM', 'CAM', 'LM', 'RM',
  'ST', 'ST', 'LW', 'RW',
]

// ---------------------------------------------------------------- names

const FIRST_NAMES = [
  // Nigerian
  'Chukwuemeka', 'Oluwaseun', 'Adewale', 'Babatunde', 'Chijioke', 'Emeka',
  'Femi', 'Gbenga', 'Ibrahim', 'Jide', 'Kelechi', 'Lanre', 'Musa', 'Nduka',
  'Obinna', 'Rotimi', 'Segun', 'Tunde', 'Uche', 'Victor', 'Wale', 'Yusuf',
  'Zuberu',
  // Ghanaian
  'Kwame', 'Kofi', 'Kweku',
  // Senegalese
  'Sadio', 'Cheikh', 'Mamadou', 'Ousmane', 'Ibrahima', 'Modou',
  // South African
  'Thabo', 'Sipho', 'Bongani', 'Lungelo', 'Siphiwe',
]

const SURNAMES = [
  'Okafor', 'Adeyemi', 'Nwachukwu', 'Okonkwo', 'Babatunde', 'Eze', 'Chukwu',
  'Afolabi', 'Taiwo', 'Musa', 'Ibrahim', 'Diallo', 'Mensah', 'Asante',
  'Owusu', 'Adjei', 'Dembele', 'Toure', 'Keita', 'Ndlovu', 'Dlamini',
  'Khumalo', 'Mokoena',
]

// ---------------------------------------------------------------- helpers

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

/** Bell-ish distribution: most players near the tier average, few at the edges. */
function rollRating(tier: Tier): number {
  const { min, max, avg } = TIER_RATINGS[tier]
  // average three rolls to pull values toward the centre
  const spread = (max - min) / 2
  const r = (Math.random() + Math.random() + Math.random()) / 3 // 0..1, centred
  const value = avg + (r - 0.5) * 2 * spread
  return clamp(Math.round(value), min, max)
}

function rollAge(): number {
  const r = Math.random()
  if (r < 0.18) return 18 + Math.floor(Math.random() * 4)  // 18-21
  if (r < 0.70) return 22 + Math.floor(Math.random() * 8)  // 22-29
  if (r < 0.92) return 30 + Math.floor(Math.random() * 4)  // 30-33
  return 34 + Math.floor(Math.random() * 3)                // 34-36
}

function rollPotential(rating: number, age: number): number {
  let bump: number
  if (age <= 21)      bump = 6 + Math.floor(Math.random() * 11) // +6..16
  else if (age <= 25) bump = 3 + Math.floor(Math.random() * 7)  // +3..9
  else if (age <= 29) bump = Math.floor(Math.random() * 5)      // +0..4
  else                bump = 0
  return Math.min(99, rating + bump)
}

function rollName(used: Set<string>): string {
  // "C. Okafor" style, retried until unique within this batch
  for (let i = 0; i < 50; i++) {
    const first = pick(FIRST_NAMES)
    const last = pick(SURNAMES)
    const name = `${first[0]}. ${last}`
    if (!used.has(name)) {
      used.add(name)
      return name
    }
  }
  // fall back to the full first name if initials keep colliding
  const name = `${pick(FIRST_NAMES)} ${pick(SURNAMES)}`
  used.add(name)
  return name
}

/** One of the profiles this position can have, by how common each should be. */
function rollProfile(position: Position): Profile {
  const options = profilesFor(position)
  if (options.length === 0) throw new Error(`No profile for position ${position}`)
  const total = options.reduce((s, p) => s + p.weight, 0)
  let roll = Math.random() * total
  for (const p of options) {
    roll -= p.weight
    if (roll <= 0) return p
  }
  return options[options.length - 1]
}

// ---------------------------------------------------------------- core

function buildPlayer(
  tier: Tier,
  position: Position,
  usedNames: Set<string>,
  forcedRating?: number,
  forcedProfile?: string,
): GeneratedPlayer {
  const rating = forcedRating ?? rollRating(tier)
  const age = rollAge()
  const arch = archetypeOf(position)
  const profile =
    (forcedProfile
      ? profilesFor(position).find((p) => p.name === forcedProfile)
      : undefined) ?? rollProfile(position)

  // the archetype for the position, swung by the profile, plus a little noise
  const raw = {} as Attributes
  for (const attr of ATTRIBUTE_NAMES) {
    const tilt = profile.tilt[attr] ?? 0
    raw[attr] = rating * arch[attr] + tilt + (Math.random() * 6 - 3)
  }

  // ZERO-SUM. Scale him so his group strength lands exactly on his rating:
  // the profile has decided WHAT he is good at, never HOW GOOD he is.
  //
  // Done more than once on purpose. Attributes cannot go below 20 or above 99,
  // and a heavy tilt can push one past a limit -- a 52-rated Playmaker wants a
  // tackling of 9 and is given 20, which used to hand him nearly 4 points of
  // free strength. Re-correcting takes that back off the attributes that can
  // still move, so nobody gains from being clamped.
  const attrs = {} as Attributes
  const scaled = { ...raw }
  for (let pass = 0; pass < 6; pass++) {
    for (const attr of ATTRIBUTE_NAMES) {
      attrs[attr] = clamp(Math.round(scaled[attr]), 20, 99)
    }
    const strength = groupStrengthOf({ position, ...attrs })
    if (strength <= 0 || Math.abs(strength - rating) < 0.02) break
    const correction = rating / strength
    for (const attr of ATTRIBUTE_NAMES) scaled[attr] *= correction
  }

  return {
    name: rollName(usedNames),
    age,
    position,
    overall_rating: rating,
    potential_rating: rollPotential(rating, age),
    profile: profile.name,
    ...attrs,
    is_youth_player: age <= 18,
  }
}

// ---------------------------------------------------------------- public API

/** 25-man squad for an AI club in the given tier. */
export function generateSquad(tier: Tier): GeneratedPlayer[] {
  const used = new Set<string>()
  return AI_SQUAD_SHAPE.map((pos) => buildPlayer(tier, pos, used))
}

/** 18-player pool a new manager picks their starting squad from. */
export function generatePool(tier: Tier): GeneratedPlayer[] {
  const used = new Set<string>()
  return SIGNUP_POOL_SHAPE.map((pos) => buildPlayer(tier, pos, used))
}

/** Escape hatch for custom counts — fills positions cyclically from the AI shape. */
export function generatePlayers(tier: Tier, count: number): GeneratedPlayer[] {
  const used = new Set<string>()
  return Array.from({ length: count }, (_, i) =>
    buildPlayer(tier, AI_SQUAD_SHAPE[i % AI_SQUAD_SHAPE.length], used),
  )
}

/** 30-player shape a new manager picks 18 from. Deliberately deeper than
 *  the squad they will end up with, so the choice actually matters. */
const SELECTION_POOL_SHAPE: Position[] = [
  'GK', 'GK', 'GK',
  'CB', 'CB', 'CB', 'CB', 'CB', 'LB', 'LB', 'RB', 'RB',
  'CDM', 'CDM', 'CM', 'CM', 'CM', 'CM', 'CAM', 'CAM', 'LM', 'LM', 'RM', 'RM',
  'ST', 'ST', 'ST', 'CF', 'LW', 'RW',
]

/** Build exactly the positions asked for. Used to top up a squad with the
 *  cover it is actually short of. */
export function generateAtPositions(
  tier: Tier,
  positions: Position[],
): GeneratedPlayer[] {
  const used = new Set<string>()
  return positions.map((pos) => buildPlayer(tier, pos, used))
}

/** The pool shown on the squad selection screen. */
/**
 * A star: a player rated a band above his tier, for the transfer market only
 * (chat 39). Bronze tops out at 65, so a Bronze star is 66-73 -- something a
 * manager saves for, and the reason coins are worth having. Stars never appear
 * in a generated squad; the only way into a club is through the market, which
 * means a human paid for him.
 *
 * Built at the star rating from the start (chat 40) rather than generated and
 * then bumped, so he obeys the same zero-sum rule as everyone else: a star is
 * a better player, not a player who is better at everything.
 */
export function generateStar(tier: Tier, position: Position): GeneratedPlayer {
  const band = TIER_RATINGS[tier]
  const reach = tier === 'Elite' ? 5 : 8
  const rating = clamp(
    band.max + 1 + Math.floor(Math.random() * reach),
    band.min,
    97,
  )

  const player = buildPlayer(tier, position, new Set<string>(), rating)
  return {
    ...player,
    potential_rating: clamp(Math.max(player.potential_rating, rating + 2), rating, 99),
  }
}

/**
 * One player to order: used by the measurement scripts, which need two squads
 * identical but for the one thing being measured. Not used by the game itself.
 */
export function generateFor(
  tier: Tier,
  position: Position,
  opts: { rating?: number; profile?: string } = {},
): GeneratedPlayer {
  return buildPlayer(tier, position, new Set<string>(), opts.rating, opts.profile)
}

export function generateSelectionPool(tier: Tier): GeneratedPlayer[] {
  const used = new Set<string>()
  return SELECTION_POOL_SHAPE.map((pos) => buildPlayer(tier, pos, used))
}

// ---------------------------------------------------------------- ageing (chat 41)

/**
 * A youth player for the intake that replaces a retirement (chat 41).
 *
 * 17 to 19 years old, rated at the bottom of his club's tier, with room to
 * grow: potential 4 to 10 above his rating. Whether he gets there is up to his
 * manager -- young players only grow properly when they play.
 */
export function generateYouth(tier: Tier, position: Position): GeneratedPlayer {
  const band = TIER_RATINGS[tier]
  const rating = band.min + Math.floor(Math.random() * 6)
  const player = buildPlayer(tier, position, new Set<string>(), rating)
  const age = 17 + Math.floor(Math.random() * 3)
  return {
    ...player,
    age,
    potential_rating: Math.min(99, rating + 4 + Math.floor(Math.random() * 7)),
    is_youth_player: true,
  }
}

/**
 * A veteran for nothing (chat 41). Ola: "mix them, give older players that
 * are about to retire like 70; when they play 1 or 2 seasons, they retire."
 *
 * 32 to 35, rated from the middle of his tier to five points above its top --
 * a Bronze veteran is 57 to 70. He costs no fee, and because of that he sells
 * for nothing either, wherever he goes. Ageing does the rest: at his age he
 * declines every season and is likely to retire within one or two.
 */
/**
 * A prospect for a club's youth academy (103).
 *
 * YOUNGER AND ROUGHER THAN generateYouth, and with much further to go. He
 * arrives at 16 to 18 rated a little BELOW his tier's floor -- around the
 * weakest tenth of it. That is squad depth rather than a first-team place,
 * and a manager may well promote him for exactly that; what it is not is a
 * ready-made signing.
 *
 * HIS CEILING IS DRAWN, NOT ADDED. drawPotential picks an absolute ceiling
 * from weighted bands in lib/academy.ts -- the same bands at every tier, so a
 * Bronze club's one-in-a-hundred chance of an exceptional boy is the same as
 * an Elite club's. Most of them top out below 75 all the same.
 *
 * Whether he ever reaches it is the manager's business: he grows on the
 * ordinary rule in lib/ageing.ts, which pays for appearances he will not get
 * while he is in there, so a training-focus place is most of what he has.
 */
export function generateProspect(tier: Tier, position: Position): GeneratedPlayer {
  const band = TIER_RATINGS[tier]
  const rating = Math.max(
    40,
    band.min + PROSPECT_RATING_OFFSET + Math.floor(Math.random() * PROSPECT_RATING_SPREAD),
  )
  const player = buildPlayer(tier, position, new Set<string>(), rating)
  const age = INTAKE_AGE_MIN + Math.floor(Math.random() * (INTAKE_AGE_MAX - INTAKE_AGE_MIN + 1))
  return {
    ...player,
    age,
    // an absolute ceiling from weighted bands, the same bands for every tier
    potential_rating: drawPotential(rating),
    is_youth_player: true,
  }
}

export function generateVeteran(tier: Tier, position: Position): GeneratedPlayer {
  const band = TIER_RATINGS[tier]
  const rating = clamp(band.avg + Math.floor(Math.random() * (band.max + 5 - band.avg + 1)), band.min, 97)
  const player = buildPlayer(tier, position, new Set<string>(), rating)
  return {
    ...player,
    age: 32 + Math.floor(Math.random() * 4),
    potential_rating: rating,
    is_youth_player: false,
  }
}

/**
 * The same player at a new rating (chat 41).
 *
 * When a man grows or declines, his attributes must follow, or the engine --
 * which reads attributes as well as rating -- would half ignore the change.
 * Every attribute is scaled by the same factor, then corrected with the same
 * zero-sum passes buildPlayer uses, so a Poacher stays a Poacher: better or
 * worse at everything in proportion, never suddenly a different player.
 */
export function rescaleAttributes(
  position: Position,
  attrs: Partial<Attributes>,
  newRating: number,
): Attributes {
  const scaled = {} as Record<AttributeName, number>
  for (const attr of ATTRIBUTE_NAMES) {
    const v = attrs[attr]
    scaled[attr] = typeof v === 'number' ? v : newRating
  }
  const out = {} as Attributes
  for (let pass = 0; pass < 6; pass++) {
    for (const attr of ATTRIBUTE_NAMES) out[attr] = clamp(Math.round(scaled[attr]), 20, 99)
    const strength = groupStrengthOf({ position, ...out })
    if (strength <= 0 || Math.abs(strength - newRating) < 0.02) break
    const correction = newRating / strength
    for (const attr of ATTRIBUTE_NAMES) scaled[attr] *= correction
  }
  return out
}

/** Every attribute column the database stores, for callers that need the list. */
export const ATTRIBUTE_COLUMNS: AttributeName[] = [...ATTRIBUTE_NAMES]
