/**
 * Club Empire — Fixture Generator (circle method)
 *
 * Generates a round-robin schedule for a league instance.
 *
 *   generateRounds(clubs)            -> 19 rounds  (single round-robin, 190 matches)
 *   generateRounds(clubs, true)      -> 38 rounds  (double, 380 matches)
 *   generateRounds(clubs, false, 14) -> first 14 rounds only (140 matches)
 *
 * The club at index 0 is the pivot and stays fixed while the rest rotate.
 * Pass Ashford Town first to keep it at league_position 1.
 */

export interface Fixture {
  round: number       // 1-based
  homeClubId: string
  awayClubId: string
}

/**
 * Circle method. With n clubs, produces n-1 rounds of n/2 matches each,
 * where every club plays every other exactly once.
 */
export function generateRounds(
  clubIds: string[],
  double = false,
  limitRounds?: number,
): Fixture[] {
  if (clubIds.length < 2) throw new Error('Need at least 2 clubs')
  if (clubIds.length % 2 !== 0) throw new Error('Need an even number of clubs')

  const n = clubIds.length
  const rotating = [...clubIds]
  const fixtures: Fixture[] = []

  for (let round = 0; round < n - 1; round++) {
    for (let i = 0; i < n / 2; i++) {
      const a = rotating[i]
      const b = rotating[n - 1 - i]

      // Alternate home/away each round for the pivot pairing, otherwise the
      // fixed club would be home (or away) every single week.
      const swap = round % 2 === 1 && i === 0
      fixtures.push({
        round: round + 1,
        homeClubId: swap ? b : a,
        awayClubId: swap ? a : b,
      })
    }

    // rotate everything except index 0
    rotating.splice(1, 0, rotating.pop()!)
  }

  if (double) {
    const firstLeg = [...fixtures]
    for (const f of firstLeg) {
      fixtures.push({
        round: f.round + (n - 1),
        homeClubId: f.awayClubId,   // reverse the venue
        awayClubId: f.homeClubId,
      })
    }
  }

  return limitRounds ? fixtures.filter((f) => f.round <= limitRounds) : fixtures
}

/**
 * Attach kickoff times.
 *
 * Monday-Saturday: 6 rounds per day  (10:00, 12:00, 14:00, 16:00, 19:00, 22:00 WAT)
 * Sunday:          2 rounds          (19:00, 22:00 WAT)
 *
 * 6 x 6 = 36 rounds Mon-Sat, + 2 on Sunday = 38 rounds in a 7-day season.
 * Sunday rollover runs after the 22:00 round completes.
 *
 * WAT is UTC+1 year-round (no DST), so UTC hour = WAT hour - 1.
 */

/**
 * Minutes between one kickoff and the next WITHIN a round (chat 40).
 *
 * Ten matches starting on the same second is the thing that most makes a
 * league feel like a simulation. A round now spreads across the hour -- a
 * 10:00 round kicks off at 10:00, 10:06, 10:12 and so on -- so results come in
 * across an afternoon the way they do in football.
 *
 * Six minutes times nine gaps is 54, which stays inside the two hours before
 * the next round. It also spreads the load: the scheduler plays matches one at
 * a time, and ten of them wanting to start in the same minute is what it used
 * to be asked to do.
 *
 * THE LAST ROUND OF THE WEEK IS NOT STAGGERED (Ola's decision). Sunday's 22:00
 * round is what the rollover waits for, and spreading it to 22:54 would push
 * promotion, relegation and the whole of next season back by an hour.
 */
export const STAGGER_MINUTES = 6


/** WAT kickoff hours for a normal Mon-Sat matchday. */
const WEEKDAY_SLOTS_WAT = [10, 12, 14, 16, 19, 22]

/** WAT kickoff hours for the lighter Sunday matchday. */
const SUNDAY_SLOTS_WAT = [19, 22]

const ROUNDS_PER_WEEKDAY = WEEKDAY_SLOTS_WAT.length   // 6
const WEEKDAYS = 6                                    // Mon-Sat
const ROUNDS_BEFORE_SUNDAY = ROUNDS_PER_WEEKDAY * WEEKDAYS  // 36

/** The last round of a 38-round week: every match together, at 22:00. */
export const FINAL_ROUND = ROUNDS_BEFORE_SUNDAY + SUNDAY_SLOTS_WAT.length

/** Which day (0 = season start) and WAT hour a given round kicks off at. */
export function slotForRound(round: number): { dayIndex: number; hourWAT: number } {
  const idx = round - 1

  if (idx < ROUNDS_BEFORE_SUNDAY) {
    return {
      dayIndex: Math.floor(idx / ROUNDS_PER_WEEKDAY),
      hourWAT: WEEKDAY_SLOTS_WAT[idx % ROUNDS_PER_WEEKDAY],
    }
  }

  const sundayIdx = idx - ROUNDS_BEFORE_SUNDAY
  if (sundayIdx >= SUNDAY_SLOTS_WAT.length) {
    throw new Error(`Round ${round} does not fit a 38-round week`)
  }
  return { dayIndex: WEEKDAYS, hourWAT: SUNDAY_SLOTS_WAT[sundayIdx] }
}

export function scheduleFixtures(
  fixtures: Fixture[],
  seasonStart: Date,
): (Fixture & { kickoff: Date })[] {
  // how many matches of this round have already been given a time
  const placed = new Map<number, number>()

  return fixtures.map((f) => {
    const { dayIndex, hourWAT } = slotForRound(f.round)
    const nth = placed.get(f.round) ?? 0
    placed.set(f.round, nth + 1)

    // the round the rollover waits for keeps its old kickoff exactly
    const offset = f.round >= FINAL_ROUND ? 0 : nth * STAGGER_MINUTES

    const kickoff = new Date(seasonStart)
    kickoff.setUTCDate(kickoff.getUTCDate() + dayIndex)
    kickoff.setUTCHours(hourWAT - 1, offset, 0, 0)   // WAT -> UTC

    return { ...f, kickoff }
  })
}

/** Transfer windows are defined by DAY, not round, so they survive schedule changes. */
export type TransferWindowState = 'open' | 'locked'

export function transferWindowForDay(dayIndex: number): TransferWindowState {
  // 0=Mon 1=Tue 2=Wed 3=Thu 4=Fri 5=Sat 6=Sun
  return dayIndex <= 4 ? 'open' : 'locked'
}
