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
 * STARTING ABILITY, approved 13 November 2026. A prospect arrives a little
 * below his tier's floor, `tier.min - 2 + 0..5`:
 *
 *     Bronze 48-53   Silver 54-59   Gold 60-65   Platinum 66-71   Elite 72-77
 *
 * Measured against the real squads on production the same day, that band tops
 * out around the weakest tenth of its tier and sits five to seven points
 * below the median senior. generateYouth, the retirement replacement, makes
 * them two points better.
 *
 * THAT DOES NOT MAKE HIM USELESS, and the page must not imply it does. A
 * sixteen-year-old rated 50 in Bronze is a reserve, not a write-off: a
 * manager short of a centre-half, or one man off the eighteen he must keep,
 * may reasonably promote him for depth and be right to. What the band means
 * is that he does not walk into the eleven, so the academy is a source of
 * squad players and of the occasional one worth waiting for -- not a free
 * first team.
 */
export const PROSPECT_RATING_OFFSET = -2
export const PROSPECT_RATING_SPREAD = 6

/**
 * POTENTIAL IS DRAWN AS A CEILING, NOT AS HEADROOM (Ola, 13 November 2026:
 * the old rating + 8-20 gave Bronze a ceiling of 56-73, "too restrictive",
 * and no Bronze club could ever find somebody special).
 *
 * The old rule added a spread to the boy's rating, so his tier decided his
 * ceiling: a Bronze intake could not reach the 80s however lucky the club
 * was. This draws an ABSOLUTE ceiling from weighted bands instead, and the
 * bands are the same for every tier -- which is the point. A Bronze club has
 * exactly the same one-in-a-hundred chance of a 90+ boy as an Elite one.
 * Nothing about the facility, the league or the manager changes the odds.
 *
 * MOST OF THEM ARE STILL ORDINARY. Roughly seven in ten top out below 75, so
 * the academy stays what it was meant to be -- a source of squad players with
 * the occasional one worth waiting for, not a free route to a great side.
 *
 * A CEILING IS NOT A PROMISE. Nothing here changes how fast anybody grows:
 * lib/ageing.ts still pays for appearances and training focus and still caps
 * at potential. A boy with a ceiling of 93 who never plays is a boy who
 * retires at 58 with a 93 printed under his name. That is the whole tension
 * the academy is for.
 */
export interface PotentialBand {
  name: string
  min: number
  max: number
  weight: number
}

export const POTENTIAL_BANDS: PotentialBand[] = [
  { name: 'Limited', min: 55, max: 64, weight: 35 },
  { name: 'Useful', min: 65, max: 74, weight: 37 },
  { name: 'Good', min: 75, max: 84, weight: 20 },
  { name: 'Outstanding', min: 85, max: 89, weight: 7 },
  { name: 'Exceptional', min: 90, max: 99, weight: 1 },
]

/** The game's ceiling, as lib/ageing.ts enforces it. */
export const RATING_MAX = 99

/**
 * Even a prospect whose ability already stands above the band he drew keeps
 * this much room, so a high-tier boy is never born finished. Without it an
 * Elite prospect of 77 who drew the Limited band would have a ceiling of 77.
 */
export const POTENTIAL_MIN_HEADROOM = 4

/** The band a drawn ceiling belongs to, for reporting. */
export function bandOf(potential: number): string {
  for (const b of POTENTIAL_BANDS) if (potential >= b.min && potential <= b.max) return b.name
  return potential > RATING_MAX ? 'Exceptional' : 'Below the bands'
}

/**
 * A prospect's ceiling. Weighted band, uniform inside it, then two floors:
 * it can never be below his ability, and never below his ability plus the
 * guaranteed headroom. Capped at the game's own 99.
 *
 * `rnd` is injectable so sim/academy-potential.ts can sample it and so a
 * test can make it deterministic.
 */
export function drawPotential(rating: number, rnd: () => number = Math.random): number {
  const total = POTENTIAL_BANDS.reduce((n, b) => n + b.weight, 0)
  let roll = rnd() * total
  let band = POTENTIAL_BANDS[POTENTIAL_BANDS.length - 1]
  for (const b of POTENTIAL_BANDS) {
    if (roll < b.weight) {
      band = b
      break
    }
    roll -= b.weight
  }
  const drawn = band.min + Math.floor(rnd() * (band.max - band.min + 1))
  return Math.min(RATING_MAX, Math.max(drawn, rating + POTENTIAL_MIN_HEADROOM, rating))
}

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
