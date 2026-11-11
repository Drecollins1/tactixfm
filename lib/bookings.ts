/**
 * Tactix FM — who has been booked, and who has been sent off.
 *
 * THE MANAGER'S PROBLEM (Ola, 11 November): "When a player receives a card,
 * I cannot identify him while making substitutions unless I remember his
 * name from commentary."
 *
 * The cards are already in the match's own commentary, which is stored on
 * the match row, so nothing new has to be written down for a marker to
 * survive a refresh, a reopened panel, or a substitution. This module reads
 * that commentary and says, per player, what he is carrying.
 *
 * BY ROW, NOT BY NAME. Two men in one squad can share a name -- that is not
 * hypothetical here: a goal once landed on the wrong S. Adjei after a squad
 * was replaced mid-match, which is why MatchEvent gained `playerId` and why
 * goals have been credited by row since chat 59. Cards never got the same
 * treatment, so this module attributes by `playerId` and falls back to the
 * name only when that name belongs to exactly one man in the squad.
 *
 * OLD RECORDINGS ARE NOT GUESSED AT. Matches played before cards carried an
 * id have names and nothing else. Where the name is unambiguous the card is
 * attributed; where it is ambiguous, or matches nobody, the card is reported
 * as unattributed and NOT pinned on anyone. A marker against the wrong man
 * is worse than no marker, because a manager would act on it.
 */

export interface BookingEvent {
  minute: number
  type: string
  team?: 'home' | 'away' | null
  player?: string | null
  playerId?: string | null
  redKind?: 'straight' | 'second-yellow'
}

/**
 * Which kind of sending-off, where that is known.
 *
 * 'unknown' is not a shrug, it is a finding: the match was played before
 * the engine distinguished the two, so the record cannot say. It must stay
 * 'unknown' rather than being inferred from a yellow in the same minute --
 * in the old engine EVERY red arrived beside a fresh booking, so that
 * pattern distinguishes nothing, and reading it as a second yellow would
 * turn three-match bans into one-match bans on no evidence.
 */
export type RedKind = 'straight' | 'second-yellow' | 'unknown'

export interface BookingPerson {
  id: string
  name: string
}

/** What one man is carrying in this match. */
export interface Booking {
  /** yellow cards shown to him in this match */
  yellows: number
  /** he has been sent off */
  sentOff: boolean
  /** the minute of the red card, when there is one */
  sentOffAt: number | null
  /**
   * Which kind of red, as the ENGINE recorded it -- never inferred here.
   * null when he is still on the pitch; 'unknown' when he was sent off in a
   * match played before the engine said which kind it meant.
   */
  redKind: RedKind | null
}

export interface Unattributed {
  minute: number
  type: 'yellow_card' | 'red_card'
  name: string | null
  why: 'no-id-and-name-unknown' | 'no-id-and-name-shared' | 'no-id-and-no-name'
}

export interface BookingRead {
  /** keyed by player id */
  byId: Map<string, Booking>
  /** cards that could not be pinned on one man, and why */
  unattributed: Unattributed[]
}

const EMPTY: Booking = { yellows: 0, sentOff: false, sentOffAt: null, redKind: null }

/** What this man is carrying; a man with nothing carries nothing. */
export function bookingOf(read: BookingRead, id: string | null | undefined): Booking {
  if (!id) return EMPTY
  return read.byId.get(id) ?? EMPTY
}

/**
 * Read the cards out of a match's events.
 *
 * @param events the match commentary, in any order
 * @param squad  everyone who could be carrying a card -- the whole squad,
 *               not just the eleven, because a booked man who has been
 *               substituted still carries his card
 */
export function readBookings(
  events: readonly BookingEvent[],
  squad: readonly BookingPerson[],
): BookingRead {
  // How many men answer to each name, so an ambiguous one can be refused.
  const byName = new Map<string, string[]>()
  for (const p of squad) {
    const key = p.name.trim().toLowerCase()
    const seen = byName.get(key)
    if (seen) seen.push(p.id)
    else byName.set(key, [p.id])
  }

  const known = new Set(squad.map((p) => p.id))
  const byId = new Map<string, Booking>()
  const unattributed: Unattributed[] = []

  const take = (id: string): Booking => {
    const had = byId.get(id)
    if (had) return had
    const fresh: Booking = { yellows: 0, sentOff: false, sentOffAt: null, redKind: null }
    byId.set(id, fresh)
    return fresh
  }

  // Oldest first, so sentOffAt is the first red rather than the last.
  const cards = events
    .filter((e) => e.type === 'yellow_card' || e.type === 'red_card')
    .slice()
    .sort((a, b) => a.minute - b.minute)

  for (const e of cards) {
    const type = e.type as 'yellow_card' | 'red_card'

    let id: string | null = null
    if (e.playerId && known.has(e.playerId)) {
      id = e.playerId
    } else if (e.playerId) {
      // An id that is not in this squad: he has been sold, released or
      // replaced. Still not a reason to pin his card on someone else.
      unattributed.push({ minute: e.minute, type, name: e.player ?? null, why: 'no-id-and-name-unknown' })
      continue
    } else {
      const name = (e.player ?? '').trim().toLowerCase()
      if (!name) {
        unattributed.push({ minute: e.minute, type, name: null, why: 'no-id-and-no-name' })
        continue
      }
      const matches = byName.get(name) ?? []
      if (matches.length === 1) {
        id = matches[0]
      } else {
        unattributed.push({
          minute: e.minute, type, name: e.player ?? null,
          why: matches.length === 0 ? 'no-id-and-name-unknown' : 'no-id-and-name-shared',
        })
        continue
      }
    }

    const booking = take(id)
    if (type === 'yellow_card') booking.yellows++
    else if (!booking.sentOff) {
      booking.sentOff = true
      booking.sentOffAt = e.minute
      // what the engine recorded, or nothing if it recorded nothing
      booking.redKind = e.redKind ?? 'unknown'
    }
  }

  return { byId, unattributed }
}

/** Everyone sent off in this match, by id. */
export function sentOffIds(read: BookingRead): Set<string> {
  const out = new Set<string>()
  for (const [id, b] of read.byId) if (b.sentOff) out.add(id)
  return out
}
