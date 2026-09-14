/**
 * Club Empire — Player Pool Generator
 *
 * Used in two places:
 *   1. Signup — generatePool(tier, 18) gives a new manager players to pick from
 *   2. League instance creation — generateSquad(tier) builds a 25-man AI squad
 */

// ---------------------------------------------------------------- types

export type Tier = 'Bronze' | 'Silver' | 'Gold' | 'Platinum' | 'Elite'

export type Position =
  | 'GK' | 'CB' | 'LB' | 'RB'
  | 'CDM' | 'CM' | 'CAM' | 'LM' | 'RM'
  | 'ST' | 'CF' | 'LW' | 'RW'

export interface GeneratedPlayer {
  name: string
  age: number
  position: Position
  overall_rating: number
  potential_rating: number
  // the four Bubble carried over
  pace: number
  shooting: number
  passing: number
  defending: number
  // the rest, derived from rating + position
  dribbling: number
  physical: number
  finishing: number
  crossing: number
  tackling: number
  composure: number
  decisions: number
  leadership: number
  work_rate: number
  positioning: number
  agility: number
  stamina: number
  strength: number
  jumping: number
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

// ---------------------------------------------------------------- attributes

/**
 * Multipliers applied to a player's overall rating, per position.
 * Keeps a keeper from being a great finisher, a striker from being a great
 * tackler, and so on.
 */
type Archetype = Record<
  | 'finishing' | 'crossing' | 'tackling' | 'dribbling' | 'physical'
  | 'composure' | 'decisions' | 'leadership' | 'work_rate'
  | 'positioning' | 'agility' | 'stamina' | 'strength' | 'jumping'
  | 'pace' | 'shooting' | 'passing' | 'defending',
  number
>

const ARCHETYPES: Partial<Record<Position, Archetype>> = {
  GK: {
    finishing: 0.30, crossing: 0.30, tackling: 0.35, dribbling: 0.35, physical: 0.85,
    composure: 0.95, decisions: 0.90, leadership: 0.85, work_rate: 0.70,
    positioning: 1.00, agility: 0.95, stamina: 0.70, strength: 0.85, jumping: 0.90,
    pace: 0.55, shooting: 0.25, passing: 0.60, defending: 0.40,
  },
  CB: {
    finishing: 0.40, crossing: 0.45, tackling: 1.00, dribbling: 0.55, physical: 1.00,
    composure: 0.85, decisions: 0.90, leadership: 0.90, work_rate: 0.85,
    positioning: 0.95, agility: 0.70, stamina: 0.85, strength: 1.00, jumping: 0.95,
    pace: 0.70, shooting: 0.40, passing: 0.72, defending: 1.00,
  },
  LB: {
    finishing: 0.50, crossing: 0.90, tackling: 0.90, dribbling: 0.75, physical: 0.85,
    composure: 0.80, decisions: 0.82, leadership: 0.70, work_rate: 1.00,
    positioning: 0.85, agility: 0.90, stamina: 1.00, strength: 0.80, jumping: 0.75,
    pace: 0.95, shooting: 0.50, passing: 0.80, defending: 0.90,
  },
  CDM: {
    finishing: 0.55, crossing: 0.65, tackling: 0.95, dribbling: 0.75, physical: 0.95,
    composure: 0.90, decisions: 0.95, leadership: 0.90, work_rate: 0.95,
    positioning: 0.92, agility: 0.78, stamina: 0.95, strength: 0.92, jumping: 0.80,
    pace: 0.72, shooting: 0.58, passing: 0.88, defending: 0.95,
  },
  CM: {
    finishing: 0.70, crossing: 0.80, tackling: 0.75, dribbling: 0.85, physical: 0.82,
    composure: 0.90, decisions: 0.95, leadership: 0.85, work_rate: 0.95,
    positioning: 0.88, agility: 0.85, stamina: 0.95, strength: 0.78, jumping: 0.72,
    pace: 0.80, shooting: 0.72, passing: 0.98, defending: 0.75,
  },
  CAM: {
    finishing: 0.85, crossing: 0.88, tackling: 0.50, dribbling: 0.98, physical: 0.70,
    composure: 0.92, decisions: 0.92, leadership: 0.75, work_rate: 0.80,
    positioning: 0.90, agility: 0.95, stamina: 0.85, strength: 0.68, jumping: 0.70,
    pace: 0.85, shooting: 0.88, passing: 0.95, defending: 0.48,
  },
  LM: {
    finishing: 0.72, crossing: 0.95, tackling: 0.60, dribbling: 0.92, physical: 0.72,
    composure: 0.82, decisions: 0.82, leadership: 0.68, work_rate: 0.95,
    positioning: 0.82, agility: 0.95, stamina: 0.95, strength: 0.68, jumping: 0.72,
    pace: 0.95, shooting: 0.72, passing: 0.85, defending: 0.58,
  },
  LW: {
    finishing: 0.88, crossing: 0.92, tackling: 0.42, dribbling: 1.00, physical: 0.68,
    composure: 0.85, decisions: 0.80, leadership: 0.65, work_rate: 0.85,
    positioning: 0.88, agility: 1.00, stamina: 0.88, strength: 0.65, jumping: 0.75,
    pace: 1.00, shooting: 0.88, passing: 0.80, defending: 0.40,
  },
  CF: {
    finishing: 0.98, crossing: 0.65, tackling: 0.40, dribbling: 0.92, physical: 0.85,
    composure: 0.92, decisions: 0.85, leadership: 0.75, work_rate: 0.80,
    positioning: 0.95, agility: 0.90, stamina: 0.82, strength: 0.88, jumping: 0.88,
    pace: 0.88, shooting: 0.98, passing: 0.78, defending: 0.38,
  },
  ST: {
    finishing: 1.00, crossing: 0.55, tackling: 0.35, dribbling: 0.85, physical: 0.92,
    composure: 0.92, decisions: 0.82, leadership: 0.75, work_rate: 0.78,
    positioning: 0.98, agility: 0.85, stamina: 0.80, strength: 0.95, jumping: 0.92,
    pace: 0.90, shooting: 1.00, passing: 0.68, defending: 0.32,
  },
}
// mirrored positions share an archetype
ARCHETYPES.RB = ARCHETYPES.LB
ARCHETYPES.RM = ARCHETYPES.LM
ARCHETYPES.RW = ARCHETYPES.LW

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

// ---------------------------------------------------------------- core

function buildPlayer(
  tier: Tier,
  position: Position,
  usedNames: Set<string>,
): GeneratedPlayer {
  const rating = rollRating(tier)
  const age = rollAge()
  const arch = ARCHETYPES[position] ?? ARCHETYPES.CM!

  const attr = (mult: number) =>
    clamp(Math.round(rating * mult + (Math.random() * 8 - 4)), 20, 99)

  return {
    name: rollName(usedNames),
    age,
    position,
    overall_rating: rating,
    potential_rating: rollPotential(rating, age),
    pace: attr(arch.pace),
    shooting: attr(arch.shooting),
    passing: attr(arch.passing),
    defending: attr(arch.defending),
    dribbling: attr(arch.dribbling),
    physical: attr(arch.physical),
    finishing: attr(arch.finishing),
    crossing: attr(arch.crossing),
    tackling: attr(arch.tackling),
    composure: attr(arch.composure),
    decisions: attr(arch.decisions),
    leadership: attr(arch.leadership),
    work_rate: attr(arch.work_rate),
    positioning: attr(arch.positioning),
    agility: attr(arch.agility),
    stamina: attr(arch.stamina),
    strength: attr(arch.strength),
    jumping: attr(arch.jumping),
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
 */
export function generateStar(tier: Tier, position: Position): GeneratedPlayer {
  const band = TIER_RATINGS[tier]
  const reach = tier === 'Elite' ? 5 : 8
  const rating = clamp(
    band.max + 1 + Math.floor(Math.random() * reach),
    band.min,
    97,
  )

  const player = buildPlayer(tier, position, new Set<string>())
  const lift = rating - player.overall_rating

  const bump = (n: number) => clamp(Math.round(n + lift * 0.9), 20, 99)

  return {
    ...player,
    overall_rating: rating,
    potential_rating: clamp(Math.max(player.potential_rating, rating + 2), rating, 99),
    pace: bump(player.pace),
    shooting: bump(player.shooting),
    passing: bump(player.passing),
    defending: bump(player.defending),
    dribbling: bump(player.dribbling),
    physical: bump(player.physical),
    finishing: bump(player.finishing),
    crossing: bump(player.crossing),
    tackling: bump(player.tackling),
    composure: bump(player.composure),
    decisions: bump(player.decisions),
    leadership: bump(player.leadership),
    work_rate: bump(player.work_rate),
    positioning: bump(player.positioning),
    agility: bump(player.agility),
    stamina: bump(player.stamina),
    strength: bump(player.strength),
    jumping: bump(player.jumping),
  }
}

export function generateSelectionPool(tier: Tier): GeneratedPlayer[] {
  const used = new Set<string>()
  return SELECTION_POOL_SHAPE.map((pos) => buildPlayer(tier, pos, used))
}
