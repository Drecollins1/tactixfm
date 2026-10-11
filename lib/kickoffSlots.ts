/**
 * Tactix FM — the times a friendly may kick off
 *
 * Out here, and not in the page, for one reason: it is arithmetic with a
 * deadline on one end and the clock on the other, and that is the kind of
 * thing that should be measurable without a browser and a signed-in manager.
 * sim/slots.ts does exactly that.
 *
 * WHY A LIST AT ALL (chat 44). The page asked for a kick-off with an
 * <input type="datetime-local">. Ola could not change the time on his
 * phone -- Android draws it as a row of little boxes, the minute box takes
 * the tap and then takes nothing else.
 *
 * Replacing it fixed a second fault nobody had reached yet. datetime-local
 * speaks the PHONE's clock. A manager whose handset is not on WAT would
 * have picked an instant an hour or more from the time he could read on the
 * screen, while the deadline printed directly above it was in Lagos time:
 * two clocks on one screen, neither of them labelled. Every slot here is
 * built as an instant and shown in Lagos time, so there is only one clock.
 */

/** Lagos, always, whatever the handset thinks. */
export const WAT_CLOCK = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

export const SLOT_MS = 15 * 60 * 1000

/**
 * Far enough ahead to survive the walk from opening the page to pressing
 * Challenge. The database refuses anything inside five minutes; twenty
 * leaves fifteen to make up his mind.
 */
export const LEAD_MS = 20 * 60 * 1000

/** Half a day of quarter-hours. Beyond that the dropdown is just scrolling. */
export const MOST_SLOTS = 48

export type Slot = { value: string; label: string }

/**
 * Every quarter-hour from the next one at least LEAD_MS away, up to and
 * including the deadline. Nothing past it is offered at all, so the
 * rejection a manager was most likely to meet cannot happen.
 *
 * `now` is a parameter so this can be measured at a fixed instant.
 */
export function kickoffSlots(
  until: string | null,
  now: number = Date.now(),
  /** nothing before this, for the closed period after a rollover (chat 44) */
  notBefore: number | null = null,
): Slot[] {
  if (!until) return []
  const last = new Date(until).getTime()
  if (!Number.isFinite(last)) return []
  const out: Slot[] = []
  const earliest = Math.max(now + LEAD_MS, notBefore ?? 0)
  let t = Math.ceil(earliest / SLOT_MS) * SLOT_MS
  while (t <= last && out.length < MOST_SLOTS) {
    out.push({ value: new Date(t).toISOString(), label: WAT_CLOCK.format(new Date(t)) })
    t += SLOT_MS
  }
  return out
}
