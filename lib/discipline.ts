/**
 * Tactix FM — what a player is carrying, in cards and suspensions
 *
 * THE MANAGER'S PROBLEM (Ola, 19 November): the squad screen said a man was
 * suspended and for how long, and said nothing at all about his bookings. A
 * manager could not see who was one card away from a ban, which is a thing
 * he would pick a side around.
 *
 * TWO NUMBERS THAT MUST NEVER BE ADDED TOGETHER, and this module exists
 * because adding them is the obvious mistake:
 *
 *   players.yellows_season is NOT a season total. It is a cycle counter.
 *     apply_match_discipline subtracts five the instant five are reached and
 *     imposes the ban, so a man booked seven times this season who is
 *     serving the suspension for the first five holds 2.
 *
 *   players.bans holds the five themselves, inside the sanction they earned.
 *     They are still his record and they still matter -- he is serving a ban
 *     for them -- so the screen shows them as a pending group, beside the 2,
 *     never as a 7 that nothing in the database would agree with.
 *
 * WHERE THE PENDING GROUP COMES FROM. A sanction is {since, matches, why,
 * fives}. `fives` (migration 109) counts the five-yellow groups that went
 * into it, and it is the only reliable source: `why` names the DISMISSAL
 * where there is one, so a straight red that also carried him through five
 * bookings says 'straight-red' and the five are invisible to it.
 *
 * SANCTIONS WRITTEN BEFORE 109 HAVE NO `fives`, AND NOTHING HERE INVENTS
 * ONE. The three cases are kept apart deliberately:
 *
 *   fives is a number      -- authoritative, 0 included.
 *   absent, why is
 *     'five-yellows'       -- one group, known: apply_match_discipline only
 *                             reaches that reason when no red was shown.
 *   absent, any other why  -- UNRECORDED. It may contain a group and it may
 *                             not, and its remaining length cannot tell us:
 *                             4 is a red plus a group, and it is also two
 *                             unrelated sanctions of 3 and 1 with one of
 *                             them served. Counted as unrecorded and SAID,
 *                             never guessed at.
 *
 * NOTHING HERE DECIDES A BAN. It reads what the database wrote and words it.
 * Lengths, reasons and the order they are served in are the database's, and
 * this module recomputes none of them.
 */

/** One sanction as players.bans stores it. */
export interface BanEntry {
  /** the match_date that imposed it; null means earned before 092 */
  since?: string | null
  /** how many league matches of it are left */
  matches?: number | null
  /** 'five-yellows', 'straight-red', 'second-yellow', or null on an old row */
  why?: string | null
  /** 109: how many five-yellow groups went into it. ABSENT before 109. */
  fives?: number | null
}

/** The fields of a player row this module reads. */
export interface Disciplined {
  yellows_season?: number | null
  ban_matches?: number | null
  ban_reason?: string | null
  bans?: BanEntry[] | null
}

/** One unserved sanction, as the screen needs it. */
export interface Sanction {
  /** as stored, never translated here */
  why: string | null
  /** league matches of it still to serve */
  matchesLeft: number
  /** five-yellow groups in it, or null when the record cannot say */
  fives: number | null
}

export interface CardRecord {
  /** every sanction he has still to serve */
  sanctions: Sanction[]
  /** league matches he must still miss, summed from them */
  matchesLeft: number
  /** five-yellow groups inside sanctions he has not finished serving */
  pendingGroups: number
  /** the bookings those groups are made of. NEVER added to newBookings. */
  pendingYellows: number
  /** bookings counting toward his next five (players.yellows_season) */
  newBookings: number
  /** sanctions whose record cannot say whether a group is inside them */
  unrecorded: number
}

/** The yellow square, by code point, so no source file carries an emoji. */
const SQUARE = '\u{1F7E8}'

const n = (v: unknown): number => {
  const x = Number(v)
  return Number.isFinite(x) ? x : 0
}

/** The empty record, so a man with nothing carries nothing. */
export const NOTHING: CardRecord = {
  sanctions: [],
  matchesLeft: 0,
  pendingGroups: 0,
  pendingYellows: 0,
  newBookings: 0,
  unrecorded: 0,
}

/**
 * What this man is carrying.
 *
 * THE SANCTION LIST IS READ THE WAY apply_match_discipline READS IT, down to
 * the fallback: a ban_matches with an empty `bans` is one sanction of the
 * length he has left, which is how a row written before 092 -- or set by
 * hand at the SQL editor -- still serves normally. Its five-yellow component
 * is unrecorded, like any other pre-109 sanction.
 */
export function readCards(p: Disciplined | null | undefined): CardRecord {
  if (!p) return NOTHING

  const stored = Array.isArray(p.bans) ? p.bans : []
  let live = stored.filter((e) => e && n(e.matches) > 0)
  if (live.length === 0 && n(p.ban_matches) > 0) {
    live = [{ matches: n(p.ban_matches), why: p.ban_reason ?? null }]
  }

  const sanctions: Sanction[] = live.map((e) => ({
    why: e.why ?? null,
    matchesLeft: n(e.matches),
    fives: Number.isInteger(e.fives as number)
      ? Number(e.fives)
      : e.why === 'five-yellows'
        ? 1
        : null,
  }))

  let pendingGroups = 0
  let unrecorded = 0
  for (const s of sanctions) {
    if (s.fives === null) unrecorded += 1
    else pendingGroups += s.fives
  }

  return {
    sanctions,
    matchesLeft: sanctions.reduce((t, s) => t + s.matchesLeft, 0),
    pendingGroups,
    pendingYellows: pendingGroups * 5,
    newBookings: n(p.yellows_season),
    unrecorded,
  }
}

/** A reason in words, as stored: 'straight-red' becomes 'straight red'. */
export function whyWords(why: string | null | undefined): string | null {
  if (!why) return null
  return String(why).replace(/-/g, ' ')
}

/**
 * The yellow cards for a ROW, short enough for a phone.
 *
 * The two states are separate fragments and are never summed. Five pending
 * and two since reads "x5 pending . x2 new", which is a few characters
 * longer than "x7" and the only version that is true.
 */
export function cardChip(c: CardRecord): string | null {
  const pending = c.pendingGroups > 0 ? `×${c.pendingYellows} pending` : null
  const fresh = c.newBookings > 0
    ? (pending ? `×${c.newBookings} new` : `×${c.newBookings}`)
    : null
  const parts = [pending, fresh].filter(Boolean)
  return parts.length ? `${SQUARE} ${parts.join(' · ')}` : null
}

/**
 * The same, in words a screen reader can say. The square is a picture and
 * "5 bookings" is the fact; the two must not drift, so both come from here.
 */
export function cardSpoken(c: CardRecord): string | null {
  const bits: string[] = []
  if (c.pendingGroups > 0) {
    bits.push(`${c.pendingYellows} bookings awaiting a suspension`)
  }
  if (c.newBookings > 0) {
    bits.push(
      c.pendingGroups > 0
        ? `${c.newBookings} since`
        : `${c.newBookings} ${c.newBookings === 1 ? 'booking' : 'bookings'}`,
    )
  }
  return bits.length ? bits.join(', ') : null
}

/** One line of the detail panel: what is drawn, and what is said. */
export interface CardLine {
  text: string
  spoken: string
  /** a note about the record rather than a number: drawn smaller */
  quiet?: boolean
}

/**
 * The lines for the DETAIL panel, where there is room to say it properly.
 * One fact per line, the two yellow states apart, and a gap in an old record
 * stated rather than filled in.
 */
export function cardLines(c: CardRecord): CardLine[] {
  const out: CardLine[] = []

  if (c.pendingGroups > 0) {
    const word = c.pendingGroups === 1 ? 'suspension' : 'suspensions'
    out.push({
      text: `${SQUARE} ×${c.pendingYellows} — ${word} pending`,
      spoken: `${c.pendingYellows} bookings, ${word} pending`,
    })
  }

  if (c.newBookings > 0) {
    out.push(
      c.pendingGroups > 0
        ? {
            text: `New bookings ×${c.newBookings}`,
            spoken: `${c.newBookings} new ${c.newBookings === 1 ? 'booking' : 'bookings'}`,
          }
        : {
            text: `${SQUARE} ×${c.newBookings} — toward his next suspension`,
            spoken: `${c.newBookings} ${c.newBookings === 1 ? 'booking' : 'bookings'} toward his next suspension`,
          },
    )
  }

  /**
   * AN OLD SANCTION CANNOT SAY. Said once, however many there are, and only
   * here -- a row has no space for it, and a manager reading a row would
   * take it for a number. It goes of its own accord as those sanctions are
   * served, and the rollover empties the list.
   */
  if (c.unrecorded > 0) {
    const text = c.unrecorded === 1
      ? 'One suspension he is still serving was recorded before bookings were counted into it, so it cannot say whether five of them are inside it.'
      : `${c.unrecorded} suspensions he is still serving were recorded before bookings were counted into them, so they cannot say whether five are inside them.`
    out.push({ text, spoken: text, quiet: true })
  }

  return out
}

/**
 * ONE ACTIVE SUSPENSION, with its reason and what is left of it -- which is
 * how a red card is shown. There is deliberately NO season red-card total:
 * a total keeps counting after the ban has been served, and a manager
 * reading "1 red" has no way to tell whether it still costs him anything.
 *
 * LEAGUE MATCHES, and said so, because he may still play a friendly and the
 * game takes him out of a league side at kick-off (chat 95).
 */
export function sanctionWords(s: Sanction): string {
  const why = whyWords(s.why)
  const left = `${s.matchesLeft} more league ${s.matchesLeft === 1 ? 'match' : 'matches'}`
  return why ? `${left} — ${why}` : left
}
