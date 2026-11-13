/**
 * Tactix FM — the youth academy: the numbers, in one place.
 *
 * Every rule Ola approved on 13 November 2026 lives here, so that changing
 * one is changing a constant and not hunting through a migration, a rollover
 * and a page.
 *
 * WHAT THE ACADEMY IS. A separate holding squad, free and automatic for every
 * human-managed club. Prospects are NOT in the senior squad: they carry
 * `club_id = null` and `academy_club_id = <the club>`, so every senior count,
 * the eleven, the market, the offers and the AI's shopping all pass them by
 * without knowing they exist. They age and grow at the rollover like anyone
 * else, and they may hold one of the club's shared training-focus slots.
 *
 * WHAT IT IS NOT. No building, no staff, no youth league, no upgrade, no new
 * training mechanic. Development is the existing rule in lib/ageing.ts, and
 * nothing here touches retirement or its replacements.
 *
 * THE THREE NUMBERS BELOW ARE PROVISIONAL and marked so. Ola approved the
 * intake size, the age band, the cap and the age-out; the starting rating and
 * potential ranges, and what a brand-new manager gets, were not decided, so
 * they are written here as named constants rather than invented in place.
 */

/** Approved: three prospects a season. */
export const INTAKE = 3

/** Approved: eight places. No automatic removal is ever made to fit an intake. */
export const ACADEMY_CAP = 8

/** Approved: 16 to 18 on arrival. */
export const INTAKE_AGE_MIN = 16
export const INTAKE_AGE_MAX = 18

/**
 * Approved: a prospect leaves at the rollover on which he would turn 21, so
 * he may spend the seasons at 16, 17, 18, 19 and 20 in the academy.
 */
export const LEAVE_AT_AGE = 21

/** He is warned for the whole of his last season, which is the one at 20. */
export const FINAL_SEASON_AGE = LEAVE_AT_AGE - 1

/**
 * PROVISIONAL, awaiting Ola's decision. A prospect starts BELOW his tier's
 * floor -- he is fifteen months younger than the youths the game already
 * makes -- and is given a wider potential than they are, which is the whole
 * reason to keep one rather than buy a ready-made player.
 *
 * Bronze (floor 50) therefore produces 48-53 now, 56-73 at his ceiling.
 * generateYouth by comparison makes 50-55 now, 54-65 at the ceiling.
 */
export const PROSPECT_RATING_OFFSET = -2
export const PROSPECT_RATING_SPREAD = 6
export const PROSPECT_POTENTIAL_MIN = 8
export const PROSPECT_POTENTIAL_MAX = 20

/** The squad_role a prospect carries. He is in no senior squad at all. */
export const ACADEMY_ROLE = 'Academy'

/** Is this club's academy able to take any more? */
export function academySpace(current: number): number {
  return Math.max(0, ACADEMY_CAP - current)
}

/**
 * How many of an intake actually arrive. APPROVED: if one or two places are
 * left, that many arrive; if none are, none do and the manager is told.
 */
export function intakeSize(current: number): number {
  return Math.min(INTAKE, academySpace(current))
}

/** The age a prospect will be AFTER the coming rollover has aged him. */
export function leavesNow(ageAfterAgeing: number): boolean {
  return ageAfterAgeing >= LEAVE_AT_AGE
}

/** Said on his row for the whole of his last season. */
export function inFinalSeason(age: number | null): boolean {
  return (age ?? 0) >= FINAL_SEASON_AGE
}
