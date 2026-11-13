/**
 * Tactix FM — when the rollover may run.
 *
 * NOT BEFORE 22:00 WAT ON THE SEASON'S LAST SUNDAY (chat 41, Ola's decision).
 * Sunday's matches moved to 08:00 and 14:00, so the season is over by mid
 * afternoon; rolling over at once would wipe the final table within minutes.
 *
 * WHY THIS IS NOT `seasons.end_date`, which is the trap this file exists to
 * close. end_date is only ALMOST the Sunday. Production's season 13 ends
 * 2026-11-15T23:59Z, which is 00:59 WAT on MONDAY -- sixty seconds short of
 * being a different day. Rendered as it stands it reads "Monday 16 November
 * at 00:59"; the gate it actually describes is "Sunday 15 November at 22:00",
 * three hours earlier and a day away.
 *
 * The gate is therefore worked out in WAT and stepped back to that week's
 * Sunday, which is correct whether end_date is stored at 23:59 UTC or at the
 * 00:00 the chat-39 handover recorded.
 *
 * LIFTED OUT OF app/api/rollover/route.ts (103) rather than copied, because a
 * second copy of this arithmetic is a second chance to get it wrong, and the
 * academy page now shows a manager the same instant.
 */

/** WAT is UTC+1 the whole year round, no daylight saving. */
export const WAT_OFFSET_MS = 60 * 60 * 1000

/**
 * The instant the rollover may first run, in UTC milliseconds, or null when
 * there is no season to read it from.
 */
export function rolloverGateMs(endDate: string | null | undefined): number | null {
  if (!endDate) return null
  const end = new Date(endDate).getTime()
  if (Number.isNaN(end)) return null
  const wat = new Date(end + WAT_OFFSET_MS)
  // getUTCDay() on the shifted clock is the WAT weekday; stepping back that
  // many days always lands on the Sunday of the season's last weekend.
  return (
    Date.UTC(wat.getUTCFullYear(), wat.getUTCMonth(), wat.getUTCDate(), 22, 0, 0) -
    wat.getUTCDay() * 24 * 60 * 60 * 1000 -
    WAT_OFFSET_MS
  )
}

/** The same instant as an ISO string, for handing to a browser. */
export function rolloverGateIso(endDate: string | null | undefined): string | null {
  const ms = rolloverGateMs(endDate)
  return ms === null ? null : new Date(ms).toISOString()
}

/** Has the gate not opened yet? */
export function beforeGate(endDate: string | null | undefined, now = Date.now()): boolean {
  const ms = rolloverGateMs(endDate)
  return ms === null ? false : now < ms
}
