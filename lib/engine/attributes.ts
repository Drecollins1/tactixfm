/**
 * Tactix FM — player attributes, qualities and profiles (chat 40)
 *
 * Until now a player was one number. His attributes were that number times a
 * fixed figure for his position, plus a little noise, so a 60-rated striker's
 * shooting was always 56-64 and every 60 was the same 60. Nothing could be
 * learned by looking at him.
 *
 * This module is the shared truth behind the new system. The generator uses it
 * to build players; the engine uses it to read them. Keeping both on the same
 * numbers is what stops the two drifting apart.
 *
 * ---------------------------------------------------------------------------
 * THE RULE: ZERO-SUM (decided by Ola, chat 40)
 * ---------------------------------------------------------------------------
 * A 60 is a 60. A Poacher and a Target Man of the same rating are equally
 * good; they are good at DIFFERENT THINGS. This is not a nicety -- the market
 * prices players by rating, so if one profile were simply better, the same
 * price would buy a good player or a bad one and rating would stop meaning
 * anything.
 *
 * It is enforced, not hoped for. Every position belongs to one GROUP, and each
 * group is split into QUALITIES (an attacker has creation, conversion and
 * aerial). A player's group strength is the weighted mean of his qualities,
 * and the generator corrects every player so that mean lands exactly on his
 * overall rating. A profile therefore moves strength BETWEEN qualities and
 * never adds any.
 *
 * Two things follow, both of them the point of the exercise:
 *   - the engine's tuning from chat 39 survives untouched, because team
 *     strength is exactly what it was before
 *   - a profile matters only in CONTEXT -- pace against a side committed
 *     forward, aerial power against a packed defence, a keeper's distribution
 *     against a counter-attack. Which is what managing is.
 */

import type { Position } from './types'

// ---------------------------------------------------------------- attributes

export const ATTRIBUTE_NAMES = [
  'pace', 'shooting', 'passing', 'defending', 'dribbling', 'physical',
  'finishing', 'crossing', 'tackling', 'composure', 'decisions', 'leadership',
  'work_rate', 'positioning', 'agility', 'stamina', 'strength', 'jumping',
  'handling', 'reflexes', 'kicking',
] as const

export type AttributeName = (typeof ATTRIBUTE_NAMES)[number]
export type Attributes = Record<AttributeName, number>

/** A weighting over attributes. Values sum to 1 within a quality. */
type Weights = Partial<Record<AttributeName, number>>

// ---------------------------------------------------------------- groups

export type Group = 'GK' | 'DEF' | 'MID' | 'ATK'

const GROUP_OF: Record<Position, Group> = {
  GK: 'GK',
  CB: 'DEF', LB: 'DEF', RB: 'DEF', LWB: 'DEF', RWB: 'DEF',
  CDM: 'MID', CM: 'MID', CAM: 'MID', LM: 'MID', RM: 'MID',
  LW: 'ATK', RW: 'ATK', ST: 'ATK', CF: 'ATK',
}

export function groupOf(position: Position): Group {
  return GROUP_OF[position] ?? 'MID'
}

// ---------------------------------------------------------------- qualities

/**
 * What a player in each group is actually asked to do. These are the levers a
 * profile pulls: a Poacher trades creation for conversion, a Ball-Winner
 * trades control for bite, a Sweeper Keeper trades saves for distribution.
 *
 * `share` is how much of the group's strength each quality accounts for, and
 * therefore how much a manager gives up by specialising.
 */
export interface Quality {
  name: string
  share: number
  weights: Weights
}

/**
 * WHAT A NORMAL SIDE'S EDGE ACTUALLY IS (chat 42).
 *
 * Zero-sum is enforced against the SHARES below: a player's share-weighted
 * qualities land exactly on his rating, and measured over thousands of XIs the
 * share-weighted edge of a whole side is 0.00 to three decimals. That part
 * works.
 *
 * The ENGINE, though, does not weight edges by share. It weights them by the
 * TUNE knobs (qCreation, qKeeper and the rest), which are fitted to a
 * different rule -- that a point of any quality is worth the same once divided
 * by that quality's share. Weighted THAT way the same edges do not cancel at
 * all:
 *
 *            share-weighted      knob-weighted
 *   ATK          -0.003              -1.99
 *   MID          +0.002              +0.11
 *   DEF          +0.003              +1.20
 *   GK            0.000              +1.15
 *
 * So an ordinary squad was quietly having about two points taken off its
 * attack and one and a bit handed to its defence and its keeper -- which cost
 * 0.25 goals a match, 2 points of draws and 2 of goalless games against the
 * same game played with no attributes at all. attributes.ts claimed the
 * chat-39 tuning "survives untouched"; it did for team strength, which is
 * built from ratings, but not for anything built from edges.
 *
 * The cause is that the profile set is not balanced quality by quality: more
 * of its profiles move strength INTO conversion and bite and cover than into
 * creation and control and duel. Each profile is still zero-sum for the player
 * holding it; the POPULATION is lopsided.
 *
 * These are the measured means, so an edge is now read against what a normal
 * side has rather than against a flat rating. A side with an ordinary mix of
 * profiles therefore has no edge at all and plays exactly as it did before
 * attributes existed, which is what was always intended. Only a genuinely
 * unusual squad moves.
 *
 * Measured over 2,500 XIs per tier and the same at Bronze, Gold and Elite to
 * within 0.2, so they belong to the profile set rather than to any tier.
 * Re-measure with sim/quality-baseline.ts after changing PROFILES, ARCHETYPES
 * or the generator.
 */
export const QUALITY_BASELINE: Record<Group, Record<string, number>> = {
  ATK: { creation: -2.387, conversion: 2.117, aerial: 0.527 },
  MID: { control: -1.84, bite: 2.25 },
  DEF: { duel: -0.807, cover: 1.21 },
  GK: { stopping: 1.077, distribution: -3.22 },
}

/** What an ordinary side is already worth in this quality, to be taken off its edge. */
export function qualityBaseline(group: Group, quality: string): number {
  return QUALITY_BASELINE[group]?.[quality] ?? 0
}

export const QUALITIES: Record<Group, Quality[]> = {
  GK: [
    { name: 'stopping', share: 0.75, weights: { reflexes: 0.45, handling: 0.3, agility: 0.15, positioning: 0.1 } },
    { name: 'distribution', share: 0.25, weights: { kicking: 0.55, passing: 0.25, decisions: 0.1, pace: 0.1 } },
  ],
  DEF: [
    { name: 'duel', share: 0.6, weights: { tackling: 0.35, defending: 0.25, strength: 0.2, jumping: 0.2 } },
    { name: 'cover', share: 0.4, weights: { pace: 0.4, positioning: 0.3, decisions: 0.2, agility: 0.1 } },
  ],
  MID: [
    { name: 'control', share: 0.55, weights: { passing: 0.45, decisions: 0.25, composure: 0.15, dribbling: 0.15 } },
    { name: 'bite', share: 0.45, weights: { tackling: 0.4, work_rate: 0.25, stamina: 0.2, strength: 0.15 } },
  ],
  ATK: [
    { name: 'creation', share: 0.4, weights: { pace: 0.3, dribbling: 0.3, crossing: 0.2, work_rate: 0.1, agility: 0.1 } },
    { name: 'conversion', share: 0.4, weights: { finishing: 0.45, positioning: 0.25, composure: 0.2, shooting: 0.1 } },
    { name: 'aerial', share: 0.2, weights: { strength: 0.35, jumping: 0.35, physical: 0.3 } },
  ],
}

// ---------------------------------------------------------------- archetypes

/**
 * What each attribute is worth for a position, as a share of the rating. A
 * keeper is not a finisher; a centre-back is not a winger. Moved here from the
 * generator so the engine can work out what "normal" looks like for a position
 * and judge a player against it.
 */
export type Archetype = Record<AttributeName, number>

const ARCH: Partial<Record<Position, Archetype>> = {
  GK: {
    finishing: 0.30, crossing: 0.30, tackling: 0.35, dribbling: 0.35, physical: 0.85,
    composure: 0.95, decisions: 0.90, leadership: 0.85, work_rate: 0.70,
    positioning: 1.00, agility: 0.95, stamina: 0.70, strength: 0.85, jumping: 0.90,
    pace: 0.55, shooting: 0.25, passing: 0.60, defending: 0.40,
    handling: 1.00, reflexes: 1.00, kicking: 0.90,
  },
  CB: {
    finishing: 0.40, crossing: 0.45, tackling: 1.00, dribbling: 0.55, physical: 1.00,
    composure: 0.85, decisions: 0.90, leadership: 0.90, work_rate: 0.85,
    positioning: 0.95, agility: 0.70, stamina: 0.85, strength: 1.00, jumping: 0.95,
    pace: 0.70, shooting: 0.40, passing: 0.72, defending: 1.00,
    handling: 0.30, reflexes: 0.30, kicking: 0.30,
  },
  LB: {
    finishing: 0.50, crossing: 0.90, tackling: 0.90, dribbling: 0.75, physical: 0.85,
    composure: 0.80, decisions: 0.82, leadership: 0.70, work_rate: 1.00,
    positioning: 0.85, agility: 0.90, stamina: 1.00, strength: 0.80, jumping: 0.75,
    pace: 0.95, shooting: 0.50, passing: 0.80, defending: 0.90,
    handling: 0.30, reflexes: 0.30, kicking: 0.30,
  },
  CDM: {
    finishing: 0.55, crossing: 0.65, tackling: 0.95, dribbling: 0.75, physical: 0.95,
    composure: 0.90, decisions: 0.95, leadership: 0.90, work_rate: 0.95,
    positioning: 0.92, agility: 0.78, stamina: 0.95, strength: 0.92, jumping: 0.80,
    pace: 0.72, shooting: 0.58, passing: 0.88, defending: 0.95,
    handling: 0.30, reflexes: 0.30, kicking: 0.30,
  },
  CM: {
    finishing: 0.70, crossing: 0.80, tackling: 0.75, dribbling: 0.85, physical: 0.82,
    composure: 0.90, decisions: 0.95, leadership: 0.85, work_rate: 0.95,
    positioning: 0.88, agility: 0.85, stamina: 0.95, strength: 0.78, jumping: 0.72,
    pace: 0.80, shooting: 0.72, passing: 0.98, defending: 0.75,
    handling: 0.30, reflexes: 0.30, kicking: 0.30,
  },
  CAM: {
    finishing: 0.85, crossing: 0.88, tackling: 0.50, dribbling: 0.98, physical: 0.70,
    composure: 0.92, decisions: 0.92, leadership: 0.75, work_rate: 0.80,
    positioning: 0.90, agility: 0.95, stamina: 0.85, strength: 0.68, jumping: 0.70,
    pace: 0.85, shooting: 0.88, passing: 0.95, defending: 0.48,
    handling: 0.30, reflexes: 0.30, kicking: 0.30,
  },
  LM: {
    finishing: 0.72, crossing: 0.95, tackling: 0.60, dribbling: 0.92, physical: 0.72,
    composure: 0.82, decisions: 0.82, leadership: 0.68, work_rate: 0.95,
    positioning: 0.82, agility: 0.95, stamina: 0.95, strength: 0.68, jumping: 0.72,
    pace: 0.95, shooting: 0.72, passing: 0.85, defending: 0.58,
    handling: 0.30, reflexes: 0.30, kicking: 0.30,
  },
  LW: {
    finishing: 0.88, crossing: 0.92, tackling: 0.42, dribbling: 1.00, physical: 0.68,
    composure: 0.85, decisions: 0.80, leadership: 0.65, work_rate: 0.85,
    positioning: 0.88, agility: 1.00, stamina: 0.88, strength: 0.65, jumping: 0.75,
    pace: 1.00, shooting: 0.88, passing: 0.80, defending: 0.40,
    handling: 0.30, reflexes: 0.30, kicking: 0.30,
  },
  CF: {
    finishing: 0.98, crossing: 0.65, tackling: 0.40, dribbling: 0.92, physical: 0.85,
    composure: 0.92, decisions: 0.85, leadership: 0.75, work_rate: 0.80,
    positioning: 0.95, agility: 0.90, stamina: 0.82, strength: 0.88, jumping: 0.88,
    pace: 0.88, shooting: 0.98, passing: 0.78, defending: 0.38,
    handling: 0.30, reflexes: 0.30, kicking: 0.30,
  },
  ST: {
    finishing: 1.00, crossing: 0.55, tackling: 0.35, dribbling: 0.85, physical: 0.92,
    composure: 0.92, decisions: 0.82, leadership: 0.75, work_rate: 0.78,
    positioning: 0.98, agility: 0.85, stamina: 0.80, strength: 0.95, jumping: 0.92,
    pace: 0.90, shooting: 1.00, passing: 0.68, defending: 0.32,
    handling: 0.30, reflexes: 0.30, kicking: 0.30,
  },
}
// mirrored and equivalent positions share an archetype
ARCH.RB = ARCH.LB
ARCH.RM = ARCH.LM
ARCH.RW = ARCH.LW
ARCH.LWB = ARCH.LB
ARCH.RWB = ARCH.LB

export const ARCHETYPES = ARCH as Record<Position, Archetype>

export function archetypeOf(position: Position): Archetype {
  return ARCHETYPES[position] ?? ARCHETYPES.CM
}

// ---------------------------------------------------------------- profiles

/**
 * The twelve profiles (agreed with Ola, chat 40). `tilt` is in rating points,
 * added on top of the archetype. Nothing here needs to balance by hand: the
 * generator corrects every player so his group strength equals his rating, so
 * a tilt can only ever move strength from one quality to another.
 *
 * Adding a profile later is one entry in this list.
 */
export interface Profile {
  name: string
  group: Group
  positions: Position[]
  /** relative likelihood when a player of that position is generated */
  weight: number
  tilt: Partial<Record<AttributeName, number>>
  /** one line, shown on the player card */
  blurb: string
}

const ALL_DEF: Position[] = ['CB', 'LB', 'RB', 'LWB', 'RWB']
const WIDE_DEF: Position[] = ['LB', 'RB', 'LWB', 'RWB']
const ALL_MID: Position[] = ['CDM', 'CM', 'CAM', 'LM', 'RM']
const WIDE_MID: Position[] = ['LM', 'RM']
const ALL_ATK: Position[] = ['ST', 'CF', 'LW', 'RW']
const WIDE_ATK: Position[] = ['LW', 'RW']

export const PROFILES: Profile[] = [
  // ---- goalkeepers
  {
    name: 'Shot-Stopper', group: 'GK', positions: ['GK'], weight: 3,
    tilt: { reflexes: 10, handling: 8, agility: 5, kicking: -16, passing: -12, pace: -8 },
    blurb: 'Keeps out what he should not. Ask him to play out and he will not.',
  },
  {
    name: 'Sweeper Keeper', group: 'GK', positions: ['GK'], weight: 2,
    tilt: { kicking: 16, passing: 12, pace: 14, decisions: 6, reflexes: -9, handling: -7, agility: -4 },
    blurb: 'Starts the attack and covers the space behind. Beatable at his near post.',
  },

  // ---- defenders
  {
    name: 'Stopper', group: 'DEF', positions: ['CB'], weight: 3,
    tilt: { tackling: 10, strength: 13, jumping: 13, defending: 8, pace: -18, agility: -12, passing: -12 },
    blurb: 'Wins everything in the air and everything on the ground. Turn him and he is gone.',
  },
  {
    name: 'Ball-Playing Defender', group: 'DEF', positions: ['CB', 'LB', 'RB'], weight: 2,
    tilt: { passing: 15, composure: 11, decisions: 9, dribbling: 10, tackling: -9, strength: -9, jumping: -10 },
    blurb: 'Starts moves from the back. Not the man you want against a target man.',
  },
  {
    name: 'Full-Back (Attacking)', group: 'DEF', positions: WIDE_DEF, weight: 3,
    tilt: { pace: 14, crossing: 17, stamina: 12, work_rate: 11, tackling: -11, strength: -11, jumping: -9 },
    blurb: 'A winger who starts deeper. Leaves room behind him.',
  },

  // ---- midfielders
  {
    name: 'Ball-Winner', group: 'MID', positions: ALL_MID, weight: 3,
    tilt: { tackling: 15, work_rate: 12, stamina: 10, strength: 9, passing: -15, dribbling: -11, composure: -7 },
    blurb: 'Breaks the game up and gives it simple. Will not unlock a defence.',
  },
  {
    name: 'Playmaker', group: 'MID', positions: ALL_MID, weight: 3,
    tilt: { passing: 15, decisions: 12, composure: 10, dribbling: 7, tackling: -17, stamina: -10, strength: -9 },
    blurb: 'Sees the pass nobody else does. Does not want the ball back.',
  },
  {
    name: 'Box-to-Box', group: 'MID', positions: ALL_MID, weight: 3,
    tilt: { stamina: 12, work_rate: 12, pace: 7, tackling: 4, passing: -7, composure: -7, dribbling: -7 },
    blurb: 'Everywhere, all match. Outstanding at nothing in particular.',
  },
  {
    name: 'Winger', group: 'MID', positions: WIDE_MID, weight: 3,
    tilt: { pace: 16, dribbling: 15, crossing: 15, tackling: -17, strength: -13, stamina: -5 },
    blurb: 'Goes past his man and puts it in the box. Does not track back.',
  },

  // ---- forwards
  {
    name: 'Poacher', group: 'ATK', positions: ['ST', 'CF'], weight: 3,
    tilt: { finishing: 15, positioning: 11, composure: 7, dribbling: -13, pace: -7, crossing: -15, strength: -9, jumping: -7 },
    blurb: 'Lives in the six-yard box. Give him one chance and he takes it.',
  },
  {
    name: 'Target Man', group: 'ATK', positions: ['ST', 'CF'], weight: 3,
    tilt: { strength: 18, jumping: 17, physical: 15, finishing: 4, pace: -19, dribbling: -13, agility: -13 },
    blurb: 'Wins every header and holds the ball up. Never beats anyone for pace.',
  },
  {
    name: 'Winger', group: 'ATK', positions: WIDE_ATK, weight: 4,
    tilt: { pace: 17, dribbling: 16, crossing: 15, agility: 11, finishing: -13, strength: -13, jumping: -11 },
    blurb: 'Runs at defenders all day. Not the man you want the chance to fall to.',
  },
  {
    name: 'Complete Forward', group: 'ATK', positions: ALL_ATK, weight: 1,
    tilt: {},
    blurb: 'No weakness and no speciality. Never the wrong choice, never the perfect one.',
  },
]

export function profilesFor(position: Position): Profile[] {
  return PROFILES.filter((p) => p.positions.includes(position))
}

export function profileByName(name: string | null | undefined): Profile | null {
  if (!name) return null
  return PROFILES.find((p) => p.name === name) ?? null
}

// ---------------------------------------------------------------- reading a player

/**
 * What "normal" is for a position on one quality: the rating multiplier a
 * player with no profile at all would score. Dividing by it turns a quality
 * back into rating points, so every number the engine handles is on the same
 * familiar 50-99 scale.
 */
export function qualityNorm(position: Position, quality: Quality): number {
  const arch = archetypeOf(position)
  let total = 0
  for (const [attr, w] of Object.entries(quality.weights)) {
    total += (w as number) * arch[attr as AttributeName]
  }
  return total
}

/** One quality of one player, in rating points. */
export function qualityOf(
  player: { position: Position } & Partial<Attributes>,
  quality: Quality,
): number {
  const norm = qualityNorm(player.position, quality)
  if (norm <= 0) return 0
  let total = 0
  for (const [attr, w] of Object.entries(quality.weights)) {
    total += (w as number) * (player[attr as AttributeName] ?? 0)
  }
  return total / norm
}

/**
 * A player's strength in his own group, in rating points. For a player with no
 * profile this is his overall rating; the generator makes it exactly so for
 * everyone, which is what makes profiles zero-sum.
 */
export function groupStrengthOf(
  player: { position: Position } & Partial<Attributes>,
): number {
  const qualities = QUALITIES[groupOf(player.position)]
  let total = 0
  for (const q of qualities) total += q.share * qualityOf(player, q)
  return total
}

/** One named quality of a player, e.g. qualityValue(p, 'ATK', 'conversion'). */
export function qualityValue(
  player: { position: Position } & Partial<Attributes>,
  group: Group,
  name: string,
): number {
  const q = QUALITIES[group].find((x) => x.name === name)
  return q ? qualityOf(player, q) : 0
}

// ---------------------------------------------------------------- tired legs

/**
 * What a tired player is worth (chat 40).
 *
 * Fatigue cuts what a man CONTRIBUTES, never his rating. A 66 stays a 66 on
 * every screen and in the market -- which is what keeps prices, star asking
 * figures and the whole of chat 40's zero-sum work honest. He simply plays
 * below himself when his legs have gone.
 *
 * A fully spent player gives about 12% less than a fresh one. A manager who
 * never rotates settles around 65 freshness, so he is playing a side roughly
 * 4% weaker than it looks -- real, and about what a poor tactical choice
 * costs.
 */
export const EXHAUSTED_PENALTY = 0.12

export function freshnessFactor(freshness: number | undefined): number {
  if (typeof freshness !== 'number') return 1
  const f = Math.max(0, Math.min(100, freshness))
  return 1 - EXHAUSTED_PENALTY * ((100 - f) / 100)
}

// ---------------------------------------------------------------- slots

/**
 * HOW WELL A MAN FITS THE SLOT HE IS PUT IN (chat 41).
 *
 * ANYWHERE IN HIS OWN LINE, AT FULL STRENGTH. The first version charged a man
 * for moving within his line -- a CM out wide gave 10 per cent less -- and Ola
 * rejected it outright: "a player as expensive as Diallo can only play one
 * position?! This is rubbish." When he asked that a move "must be effective"
 * he meant it must actually take effect, not that it must cost. A manager
 * arranges his line as he likes; what changes results is his instruction.
 *
 * Moving a man into ANOTHER line is not offered anywhere in the game, but the
 * engine still answers sensibly if it ever happens:
 *
 * ACROSS LINES IS NOW OFFERED (chat 42). A manager may put any outfield man
 * in any outfield slot -- Ola, after paying 99,000 coins for a right winger he
 * could not field in a 3-5-2. It costs him something, because a winger is not
 * a midfielder:
 *
 *   anywhere in his own line                       1.00
 *   the next line (winger in midfield)             0.90
 *   two lines away (defender up front)             0.75
 *   an outfielder in goal, or a keeper outfield    0.50
 *
 * 0.90 rather than the 0.85 this used to answer with: Ola's decision, and the
 * measurements below are against that figure.
 */
const LINE: Record<Position, number> = {
  GK: 0,
  CB: 1, LB: 1, RB: 1, LWB: 1, RWB: 1,
  CDM: 2, CM: 2, CAM: 2, LM: 2, RM: 2,
  ST: 3, CF: 3, LW: 3, RW: 3,
}

export function slotFit(own: Position, slot: Position): number {
  if (own === slot) return 1
  if (own === 'GK' || slot === 'GK') return 0.5
  const gap = Math.abs(LINE[own] - LINE[slot])
  if (gap >= 2) return 0.75
  if (gap === 1) return 0.9
  return 1
}

/** What a man gives on the day: his legs, and how well he fits his slot. */
export function onTheDay(p: { position: Position; plays?: Position; freshness?: number }): number {
  return freshnessFactor(p.freshness) * slotFit(p.position, p.plays ?? p.position)
}

// ---------------------------------------------------------------- teams

/**
 * A player's quality, on the rating scale. A player with no attributes (an
 * older caller, or a club loaded before chat 40) is read as a perfectly
 * average player of his rating, so he behaves exactly as he did before.
 */
/**
 * Which archetype a man's attributes are marked against: the job he has
 * been given, not the one he trained for (chat 64).
 *
 * It used to be always his own, and that quietly handed back most of what
 * slotFit charges a man for crossing a line. A centre-back sent up front
 * was graded as a perfectly good centre-back rather than a poor forward,
 * so the attack's quality edge went UP as its strength came down. A
 * striker dropped into defence cost his side 0.03 points a match -- next
 * to nothing.
 *
 * Marking him against the position he actually plays charges him for the
 * attributes the job wants and he has not got: a centre-back at striker
 * costs 0.36 points a match rather than 0.22, a striker at centre-back
 * 0.11 rather than 0.03, and four men in nonsense roles 0.84 rather than
 * 0.46 (chat 64, 2,000 matches a case over three seeds).
 *
 * Only a change of LINE counts. A centre-back at right-back, or an
 * attacking midfielder holding, is still marked as what he is -- moving
 * inside a line has always been free and stays so. slotFit is untouched:
 * this is not a second penalty, it is the first one no longer being
 * refunded.
 *
 * A side with every man in his own position is unaffected, which is why
 * the formation comparison, the tier baselines, the self test and the
 * quality baselines all measure exactly as they did before.
 */
function judgedAs(player: { position: Position; plays?: Position }): Position {
  const own = player.position
  const played = player.plays ?? own
  return LINE[own] === LINE[played] ? own : played
}

export function playerQuality(
  player: { position: Position; rating: number; attributes?: Partial<Attributes>; freshness?: number; plays?: Position },
  quality: Quality,
): number {
  const legs = onTheDay(player)
  if (!player.attributes) return player.rating * legs
  const norm = qualityNorm(judgedAs(player), quality)
  if (norm <= 0) return player.rating
  let total = 0
  let covered = 0
  for (const [attr, w] of Object.entries(quality.weights)) {
    const v = player.attributes[attr as AttributeName]
    if (typeof v === 'number') {
      total += (w as number) * v
      covered += w as number
    }
  }
  // a partially supplied player falls back to his rating for what is missing
  if (covered <= 0) return player.rating * legs
  const scaled = total / covered
  const archShare = norm / Object.entries(quality.weights)
    .reduce((s, [, w]) => s + (w as number), 0)
  return (archShare > 0 ? scaled / archShare : player.rating) * legs
}

/**
 * The average of one quality across the players of a group, on the rating
 * scale. Returns the plain average rating when nobody in the group has
 * attributes, which is exactly what the engine did before chat 40.
 */
export function teamQuality(
  players: { position: Position; rating: number; attributes?: Partial<Attributes>; freshness?: number; plays?: Position }[],
  positions: Position[],
  group: Group,
  qualityName: string,
): number {
  const quality = QUALITIES[group].find((q) => q.name === qualityName)
  if (!quality) return 0
  // his line is where he PLAYS (chat 41); his skills are still his own
  const inGroup = players.filter((p) => positions.includes(p.plays ?? p.position))
  const pool = inGroup.length > 0 ? inGroup : players
  if (pool.length === 0) return 0
  return pool.reduce((s, p) => s + playerQuality(p, quality), 0) / pool.length
}

// ---------------------------------------------------------------- database

/**
 * Every attribute column, comma separated.
 *
 * NOT for passing to a Supabase select(): that string is read at COMPILE time
 * to work out the row's type, so a variable in it turns every column into a
 * type error. The two callers write their column lists out in full for that
 * reason. This is here for scripts and migrations, which have no such problem.
 */
export const ATTRIBUTE_SELECT = ATTRIBUTE_NAMES.join(', ')

/**
 * Pull a player's attributes out of a database row. Returns undefined when the
 * row has none -- an older row, or a caller that did not ask for them -- and
 * the engine then reads him as an average player of his rating, exactly as it
 * did before chat 40.
 */
export function attributesFrom(row: Record<string, unknown>): Partial<Attributes> | undefined {
  const out: Partial<Attributes> = {}
  let found = false
  for (const name of ATTRIBUTE_NAMES) {
    const v = row[name]
    if (typeof v === 'number') {
      out[name] = v
      found = true
    }
  }
  return found ? out : undefined
}
