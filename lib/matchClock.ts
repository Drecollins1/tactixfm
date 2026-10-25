/**
 * Tactix FM — one schedule, two clocks
 *
 * Ola, chat 88, after his round 37 kicked off at 07:00 on his UK clock while
 * the app said 08:00:
 *
 *   "Keep WAT as the canonical fixture schedule. Do not change existing
 *    kick-off timestamps... For managers outside Nigeria, show their
 *    device-local kick-off time alongside WAT wherever the actual displayed
 *    times differ."
 *
 * NOTHING WAS WRONG WITH THE SCHEDULE. Fixtures are generated in WAT
 * (lib/fixtureGenerator.ts), stored as UTC instants, and have always been
 * displayed in Lagos time. What changed on 25 October 2026 was the United
 * Kingdom: BST (UTC+1) went back to GMT (UTC+0). All season BST had been
 * identical to WAT, so the Nigerian clock on screen happened to match a
 * British manager's own. Of Da Newbreed's forty Season 10 fixtures, thirty
 * eight read the same in both; the two that did not were rounds 37 and 38,
 * the last day. Nigeria never moves -- WAT is UTC+1 all year -- so the drift
 * is entirely on the other side, and it lasts until 28 March 2027.
 *
 * So this file changes no time. It changes what a time SAYS.
 *
 *   - the Nigerian time is always shown, and always labelled WAT
 *   - a viewer whose device reads a different time is shown that too
 *   - and the date with it, when the conversion lands on another day
 *
 * PURE, AND THE ZONE IS AN ARGUMENT. Nothing here asks the browser what zone
 * it is in; the caller passes it. That is what lets sim/match-clock.ts put
 * Lagos, London either side of its October change, Auckland, Honolulu and
 * Kathmandu through the same functions with no browser at all.
 *
 * A NULL ZONE MEANS "NOT KNOWN YET", and everything falls back to WAT alone.
 * That matters on the first paint: these pages are pre-rendered on a server
 * which is not in the viewer's zone, so the zone can only be read after the
 * page is alive. Until then every manager sees the Nigerian time, which is
 * the canonical one and never wrong.
 */

/** Lagos, always. The game's one scheduling clock. */
export const WAT_ZONE = 'Africa/Lagos'

/**
 * An instant, however the caller happens to hold it: an ISO string from the
 * database, epoch milliseconds from an API, or a Date. Taking all three
 * stops a correct call failing on a type nobody thought about -- the
 * friendlies screen holds its reopening time as a number.
 */
export type Instant = string | number | Date

type Parts = { day: string; time: string }

/**
 * Intl.DateTimeFormat is expensive to build and these run per fixture row,
 * forty at a time on the fixtures page. One formatter per zone, kept.
 */
const CACHE = new Map<string, Intl.DateTimeFormat>()

function formatter(zone: string): Intl.DateTimeFormat | null {
  const held = CACHE.get(zone)
  if (held) return held
  try {
    const made = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
    CACHE.set(zone, made)
    return made
  } catch {
    /**
     * An unknown zone throws. A browser reporting something Node has never
     * heard of must not take the fixture list down with it -- the caller
     * gets null and shows WAT alone, which is what it did before this file
     * existed.
     */
    return null
  }
}

/** "Sun 25 Oct" and "14:00", in the given zone. Null if the zone is no good. */
function partsIn(iso: Instant, zone: string): Parts | null {
  const f = formatter(zone)
  if (!f) return null
  const at = iso instanceof Date ? iso : new Date(iso)
  if (Number.isNaN(at.getTime())) return null
  const bits = f.formatToParts(at)
  const get = (t: string) => bits.find((p) => p.type === t)?.value ?? ''
  const day = `${get('weekday')} ${get('day')} ${get('month')}`
  const time = `${get('hour')}:${get('minute')}`
  return { day, time }
}

/** The Nigerian time, e.g. "14:00". Empty string if the instant is nonsense. */
export function watTime(iso: Instant): string {
  return partsIn(iso, WAT_ZONE)?.time ?? ''
}

/** The Nigerian day and time, e.g. "Sun 25 Oct, 14:00". */
export function watWhen(iso: Instant): string {
  const p = partsIn(iso, WAT_ZONE)
  return p ? `${p.day}, ${p.time}` : ''
}

export interface Clocks {
  /** the canonical Nigerian time, always present */
  watTime: string
  /** the canonical Nigerian day */
  watDay: string
  /**
   * The same instant on the viewer's device, ONLY when it reads differently.
   * Null for a manager in Nigeria -- and also for one in Paris in winter,
   * who is on UTC+1 and would be shown the same digits twice.
   */
  localTime: string | null
  /**
   * The viewer's calendar day, ONLY when the conversion moves it. A 00:30 WAT
   * kick-off is the night before in London; a 14:00 one is the next morning
   * in Auckland. Without the date "02:00 your time" is a trap.
   */
  localDay: string | null
}

/**
 * How one kick-off should read for one viewer.
 *
 * `zone` is an IANA name from the viewer's device, or null when it is not
 * known yet. The comparison is on the DIGITS SHOWN, not on the zone name or
 * its offset: two zones an hour apart differ, two zones on the same offset
 * do not, whatever they are called.
 */
export function clocksFor(iso: Instant, zone: string | null): Clocks {
  const wat = partsIn(iso, WAT_ZONE)
  const empty: Clocks = {
    watTime: wat?.time ?? '', watDay: wat?.day ?? '', localTime: null, localDay: null,
  }
  if (!wat || !zone || zone === WAT_ZONE) return empty

  const here = partsIn(iso, zone)
  if (!here) return empty
  if (here.time === wat.time && here.day === wat.day) return empty

  return {
    watTime: wat.time,
    watDay: wat.day,
    localTime: here.time,
    // the date comes along only when it is genuinely a different day
    localDay: here.day === wat.day ? null : here.day,
  }
}

/**
 * The whole thing as one string, for the places that print a line of text.
 *
 *   in Nigeria          "14:00 WAT"
 *   in Britain, winter  "14:00 WAT · 13:00 your time"
 *   in Auckland         "14:00 WAT · Mon 26 Oct, 02:00 your time"
 *
 * `withDay` puts the Nigerian date in front, for the screens that show one.
 */
export function kickoffText(
  iso: Instant,
  zone: string | null,
  opts: { withDay?: boolean } = {},
): string {
  const c = clocksFor(iso, zone)
  if (!c.watTime) return ''
  const head = opts.withDay ? `${c.watDay}, ${c.watTime} WAT` : `${c.watTime} WAT`
  if (!c.localTime) return head
  const tail = c.localDay ? `${c.localDay}, ${c.localTime}` : c.localTime
  return `${head} · ${tail} your time`
}

/**
 * True when this viewer is being shown a second clock. The pages use it to
 * decide whether a "times are shown in WAT and yours" note is worth the room.
 */
export function showsTwoClocks(iso: Instant, zone: string | null): boolean {
  return clocksFor(iso, zone).localTime !== null
}

/**
 * A zone's offset from UTC at a given instant, in minutes.
 *
 * NOT BY SUBTRACTING DAY NUMBERS. The first version of this read the day,
 * hour and minute in each zone and took the difference, which is right for
 * 364 days a year and absurd on the 1st: day 1 against day 31 is minus
 * thirty days, and the fudge factor that tried to patch it turned "12 hours
 * ahead" into "36 hours behind". sim/match-clock.ts caught it on a month end
 * and a year end.
 *
 * The sound way: format the instant in the zone, read the whole calendar
 * date back as if it were UTC, and subtract the real instant. The calendar
 * does the carrying, so a month, a year or a leap day costs nothing.
 */
function offsetMinutes(at: Date, zone: string): number | null {
  const held = OFFSET_CACHE.get(zone)
  let f = held
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: zone, hour12: false,
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
      })
      OFFSET_CACHE.set(zone, f)
    } catch {
      return null
    }
  }
  const p = f.formatToParts(at)
  const get = (t: string) => Number(p.find((x) => x.type === t)?.value)
  const y = get('year'), mo = get('month'), d = get('day')
  // some engines render midnight as hour 24 rather than 0
  const h = get('hour') % 24, mi = get('minute'), s = get('second')
  if ([y, mo, d, h, mi, s].some((n) => !Number.isFinite(n))) return null
  return Math.round((Date.UTC(y, mo - 1, d, h, mi, s) - at.getTime()) / 60000)
}

const OFFSET_CACHE = new Map<string, Intl.DateTimeFormat>()

/**
 * "1 hour behind", "5 hours 45 minutes ahead", or null when the clocks agree.
 *
 * FOR THE PLACES TOO TIGHT FOR TWO TIMES. The league rail lists every match
 * in a round -- time, round, both clubs, the score -- ten rows of it on a
 * phone. A second clock on each line would ruin it, and leaving the times
 * unlabelled is what caused this whole business. So the column is labelled
 * once and the reader is told the difference once, which is enough to work
 * out any row.
 *
 * Measured at a given instant, because an offset is not a constant: Britain
 * is level with Lagos in summer and an hour behind in winter.
 */
export function offsetNote(iso: Instant, zone: string | null): string | null {
  if (!zone || zone === WAT_ZONE) return null
  const at = iso instanceof Date ? iso : new Date(iso)
  if (Number.isNaN(at.getTime())) return null

  const here = offsetMinutes(at, zone)
  const there = offsetMinutes(at, WAT_ZONE)
  if (here === null || there === null) return null

  const diff = here - there
  if (diff === 0) return null

  const way = diff > 0 ? 'ahead' : 'behind'
  const mins = Math.abs(diff)
  const h = Math.floor(mins / 60)
  const m = mins % 60
  const bits: string[] = []
  if (h) bits.push(`${h} hour${h === 1 ? '' : 's'}`)
  if (m) bits.push(`${m} minute${m === 1 ? '' : 's'}`)
  return `${bits.join(' ')} ${way}`
}

/**
 * ONE CONVERSION FOR A WHOLE LIST, BUT ONLY IF THERE IS ONE (chat 88, Ola).
 *
 * offsetNote answers for a single instant, which is right: an offset is not
 * a constant, and Ola's own Season 10 list holds two of them -- rounds 1 to
 * 36 level with WAT on BST, rounds 37 and 38 an hour behind on GMT. Every
 * ROW is converted at its own kick-off and is correct.
 *
 * A HEADING over several rows is the trap. Taking the first match's offset
 * and printing it above the lot would be a single confident sentence that is
 * false for some of them -- and worse on a list that straddles a change,
 * where it would be false for exactly the rows a manager is about to get
 * wrong.
 *
 * So: the note only when every instant in the list agrees. Otherwise null,
 * and the caller says nothing numeric and lets the rows speak.
 */
export function sharedOffsetNote(instants: Instant[], zone: string | null): string | null {
  if (!zone || zone === WAT_ZONE || instants.length === 0) return null
  const first = offsetNote(instants[0], zone)
  for (let i = 1; i < instants.length; i++) {
    if (offsetNote(instants[i], zone) !== first) return null
  }
  return first
}
