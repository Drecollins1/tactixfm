/**
 * Tactix FM — when the season turns
 *
 * Lifted out of app/api/rollover/route.ts (chat 43) because a second caller
 * needs the same answer and two copies of this would drift. Friendlies may
 * not be scheduled across the rollover, and "across the rollover" has to mean
 * exactly the same instant to the fixture check as it does to the rollover
 * itself -- otherwise a friendly gets booked for a season that stops existing
 * while it is being played.
 *
 * THE RULE, unchanged from where it came from:
 *
 * No rollover before 22:00 WAT on the Sunday of the season's last weekend.
 * Sunday's matches run at 08:00 and 14:00, so the season is decided by mid
 * afternoon, and rolling over at once would wipe the final table while people
 * were still looking at it.
 *
 * The gate is worked out in WAT and then stepped back to that week's Sunday,
 * because end_date is only ALMOST the Sunday: seasons are stored ending 23:59
 * UTC, which is already 00:59 WAT on the Monday, sixty seconds short of being
 * a different day. Reading the UTC date directly happens to give the right
 * answer by that one minute. Stepping back to Sunday is correct whichever
 * convention the row was written under.
 */

export const WAT_OFFSET_MS = 60 * 60 * 1000

/**
 * The instant the season may turn, given its end_date. Everything scheduled
 * at or after this belongs to a season that does not exist yet.
 */
export function rolloverGate(endDate: string): number {
  const wat = new Date(new Date(endDate).getTime() + WAT_OFFSET_MS)
  // getUTCDay() on the shifted clock is the WAT weekday; stepping back that
  // many days always lands on the Sunday of the season's last weekend
  const sunday22 =
    Date.UTC(wat.getUTCFullYear(), wat.getUTCMonth(), wat.getUTCDate(), 22, 0, 0) -
    wat.getUTCDay() * 24 * 60 * 60 * 1000
  return sunday22 - WAT_OFFSET_MS
}

/**
 * HOW LONG A MATCH NEEDS, so a friendly finishes before the season turns.
 *
 * Ola asked whether "kick off before the gate" was enough. It is not, and the
 * arithmetic says so plainly: ninety minutes at four seconds each is six
 * minutes forty, stoppage adds most of another minute, each side may take
 * three thirty-second pauses, and half time is another thirty. Worst case is
 * a touch over ten minutes of real time, so a kick-off at one minute to the
 * gate would still be playing well past it.
 *
 * Fifteen minutes, which covers the worst case with room to spare.
 */
export const MATCH_ROOM_MS = 15 * 60 * 1000

/**
 * The last moment a friendly may kick off: late enough to be useful on a
 * Sunday afternoon, early enough to be over before anything is rebuilt.
 */
export function latestFriendlyKickoff(endDate: string): number {
  return rolloverGate(endDate) - MATCH_ROOM_MS
}

/**
 * WHEN FRIENDLIES ARE OPEN AT ALL (chat 44, re-cut in chat 45).
 *
 * THE FIRST FAULT. latestFriendlyKickoff() reads the ACTIVE season's
 * end_date, and the moment the rollover fires that becomes the NEW season,
 * ending a week later. So at 23:01 on the Sunday -- an hour after season 9
 * began -- the page was happily offering Sunday 23:15, Monday 00:00 and
 * onwards, because by its arithmetic the deadline was the following
 * Sunday. It had no notion of a season not having started yet.
 *
 * The answer was to bound friendlies below as well as above, with a real
 * fixture time rather than a guessed weekday. WHICH fixture is the bound
 * is what chat 45 changed; see friendlyWindow() below.
 */
export interface FriendlyWindow {
  /** may a friendly be arranged right now? */
  open: boolean
  /** the last moment one may kick off, while open */
  closesAt: number
  /** when they come back, if they are shut */
  opensAt: number | null
  /** what to tell the manager */
  why: string | null
}

/**
 * FRIENDLIES BELONG AT THE END OF A SEASON (chat 45).
 *
 * This used to bound them by the season's FIRST competitive fixture:
 * shut in the gap after a rollover, open from the opening match
 * onwards. So a manager could be challenged to a friendly in the middle
 * of a league programme, which is what happened, and Ola's answer was
 * that friendlies should not run alongside competitive football at all.
 *
 * The bound is now the season's LAST fixture. A friendly may be
 * arranged once the league programme is finished and before the season
 * turns over -- the quiet stretch at the end -- and at no other time.
 *
 * Both edges were already here and neither needs new arithmetic: the
 * lower one is a real fixture time, the upper one is the rollover gate
 * less the room a match needs to finish. And because the lower bound is
 * a fixture rather than a date, it releases itself the moment the last
 * match of the season kicks off.
 */
export function friendlyWindow(opts: {
  endDate: string
  /** the last competitive fixture of the active season, if there is one */
  lastKickoff: number | null
  now: number
}): FriendlyWindow {
  const gate = rolloverGate(opts.endDate)
  const closesAt = gate - MATCH_ROOM_MS

  // the league programme is still running, so there is no room for one
  if (opts.lastKickoff !== null && opts.now < opts.lastKickoff) {
    return {
      open: false,
      closesAt,
      opensAt: opts.lastKickoff,
      why: 'The season is still being played. Friendlies open when the last fixture has been played.',
    }
  }

  if (opts.now >= closesAt) {
    return {
      open: false,
      closesAt,
      opensAt: null,
      why: 'The season turns shortly, so there is no time to finish one.',
    }
  }

  return { open: true, closesAt, opensAt: null, why: null }
}
