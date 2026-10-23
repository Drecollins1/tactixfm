/**
 * Tactix FM — where a player has been.
 *
 * Ola, chat 65: "the game should remember their previous clubs". It already
 * did. The `transfers` table has held every move since 14 September and
 * nothing but a 48-hour news window ever read it. This turns those rows into
 * the two things the Market screens need: one line for a list, and a career
 * for a profile.
 *
 * NO DATABASE, NO FETCHING. The rows come in, sentences come out, so the
 * answers can be tested without a browser (sim/player-history.ts) and shown
 * with invented data on a fixtures page.
 *
 * TWO THINGS IT WILL NOT DO, both deliberate.
 *
 * A fee is printed from the row's own `price` and nowhere else. On a swap
 * that figure is the balance charged to THAT club -- 043's rule, restored by
 * 069 and backfilled into the six rows 066 had wrong -- so a zero means the
 * man came the other way in an exchange, not that he was free. It says
 * "in exchange for" and no number, rather than inventing one.
 *
 * A DELETED CLUB IS HANDLED HERE NOW, AND THE `gone` FLAGS MEAN THE OPPOSITE
 * OF WHAT THEY USED TO.
 *
 * This comment has been wrong twice, so the history is worth keeping.
 *
 * transfers.from_club_id and to_club_id are ON DELETE SET NULL (036). When
 * the rollover drops a computer club the id does not dangle -- it becomes
 * null, which is exactly what a free-agent signing looks like. So the old
 * test, "an id whose club row has vanished", described a state SET NULL
 * guarantees can never happen: it was dead code, and a club-to-club move
 * whose club had been deleted read as "Free agent".
 *
 * Migration 071 (23 October) stores the club's name on the row, filled by a
 * BEFORE INSERT trigger and backfilled for all 592 existing references. The
 * test is therefore inverted: a NAME with no id is a club that has gone.
 *
 *     id and name   -> the club is alive
 *     name, no id   -> the club has been dissolved; say so
 *     neither       -> he really was a free agent
 *
 * THE NAME IS THE ONE HE CARRIED THAT DAY, not the one the club carries now.
 * A club id can be renamed -- claimClub frees it and club-setup writes a new
 * name onto the same id -- and seven clubs in this league have been. Today's
 * Lagos United played as Oshogbo City while a DIFFERENT club carries the name
 * Oshogbo City now. So a name is never used as a key: see lib/formerClub,
 * which matches a reunion on the club id.
 *
 * Four of the backfilled names were INFERRED from the earliest archived match
 * after the transfer rather than one before it. Nothing in this file marks
 * them, because the row does not carry that distinction and it cannot be
 * recomputed once the club is deleted. See KNOWN-DEFECTS.md.
 */

export interface Move {
  /** ISO timestamp */
  at: string
  /** buy | sell | swap | star | retired */
  kind: string
  /** the club he left: null means the free-agent pool */
  fromClub: string | null
  /** the club he joined: null means he went back to the pool */
  toClub: string | null
  /**
   * The ids behind those names, where the clubs still exist.
   *
   * Since 071 the names are HISTORICAL, so two rows naming the same club can
   * disagree and one row can name a club that answers to something else now.
   * Anything deciding WHICH club a move concerns must use these; the names
   * are for reading. Absent on a dissolved club, and on rows built by older
   * tests, in which case the name is all there is.
   */
  fromClubId?: string | null
  toClubId?: string | null
  /** what the club at the receiving end paid, already one-sided */
  fee: number
  /** the man who went the other way, by name, on a swap */
  swapWith: string | null
  /** true when the id is set but the club row has gone */
  fromGone?: boolean
  toGone?: boolean
}

/** A `transfers` row, with the names 071 added. */
export interface TransferRow {
  at: string
  kind: string
  fromClubId: string | null
  fromClubName: string | null
  toClubId: string | null
  toClubName: string | null
  fee: number
  swapWith: string | null
  swapWithName: string | null
}

/**
 * One database row, turned into one Move.
 *
 * This lives here rather than in the route so it can be tested without a
 * database, because getting it wrong is how a club-to-club transfer came to
 * read as a free-agent signing in the first place.
 *
 * The STORED name wins over the live one: it is the name the club carried on
 * the day, and that is what a career should say. `liveName` is consulted
 * only for a row written before 071's trigger existed -- the backfill left
 * none, but a line that cannot be built must never cost us the player.
 *
 * `liveName` returns undefined for "I did not look", and null for "I looked
 * and that club is not there". The two are not the same: the default says
 * nothing was checked, so no row is called dissolved on its evidence.
 */
export function moveFromRow(
  row: TransferRow,
  liveName: (id: string) => string | null | undefined = () => undefined,
): Move {
  const side = (id: string | null, stored: string | null) => {
    const live = id === null ? undefined : liveName(id)
    const club = stored ?? live ?? null
    // SET NULL takes the id away with the club, so a name with no id is a
    // club that has gone -- that is the ordinary dissolved case. An id whose
    // club row is genuinely absent cannot happen while the foreign key
    // holds, but it would mean the same thing, so it is reported the same.
    const gone = id === null ? stored !== null : live === null
    return { club, gone }
  }

  const from = side(row.fromClubId, row.fromClubName)
  const to = side(row.toClubId, row.toClubName)

  return {
    at: row.at,
    kind: row.kind,
    fromClub: from.club,
    toClub: to.club,
    fromClubId: row.fromClubId,
    toClubId: row.toClubId,
    fromGone: from.gone,
    toGone: to.gone,
    fee: Number(row.fee ?? 0),
    swapWith: row.swapWithName ?? (row.swapWith ? (liveName(row.swapWith) ?? null) : null),
  }
}

const fmt = (n: number) => Math.abs(n).toLocaleString('en-GB')

const DAY = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "18 Oct" — the year only when it is not this one */
export function shortDate(at: string, now = new Date()): string {
  const d = new Date(at)
  const same = d.getUTCFullYear() === now.getUTCFullYear()
  return `${d.getUTCDate()} ${DAY[d.getUTCMonth()]}${same ? '' : ` ${d.getUTCFullYear()}`}`
}

export function longDate(at: string): string {
  const d = new Date(at)
  const month = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'][d.getUTCMonth()]
  return `${d.getUTCDate()} ${month} ${d.getUTCFullYear()}`
}

/**
 * How a club is referred to in a sentence.
 *
 * Before 071 a dissolved club had no name to give, so the best it could do
 * was "a club since dissolved". Now it has one, and a man who left Oshogbo
 * City should still read as having left Oshogbo City after Oshogbo City has
 * ceased to exist -- with the fact of its going attached, so nobody looks
 * for it in the league table.
 */
const named = (club: string | null, gone?: boolean) =>
  club === null
    ? (gone ? 'a club since dissolved' : null)
    : (gone ? `${club} (since dissolved)` : club)

/** newest first */
const byNewest = (a: Move, b: Move) => new Date(b.at).getTime() - new Date(a.at).getTime()

/**
 * Is this end of a move the club we are looking at?
 *
 * The id decides whenever both sides have one. That matters because the
 * names on a row are the names of the day: F. Musa's arrival says he joined
 * "Oshogbo City", and the club he is at is called Lagos United now. Comparing
 * those two strings finds nothing, and he loses the line saying how he got
 * there -- which is exactly what happened when 071's names first went in.
 */
const sameClub = (
  moveId: string | null | undefined,
  moveName: string | null,
  clubId: string | null | undefined,
  clubName: string | null,
) => (moveId != null && clubId != null ? moveId === clubId : moveName === clubName)

/**
 * The one line that sits under a name in a list.
 *
 * `club` is where he is NOW, by name, or null when he is a free agent. An
 * empty string means there is nothing worth saying -- he has never moved.
 */
export function arrivalLine(
  moves: Move[],
  club: string | null,
  now = new Date(),
  clubId: string | null = null,
): string {
  const sorted = [...moves].sort(byNewest)

  if (club === null) {
    // a free agent: the last club to let him go, if any
    const left = sorted.find((m) => m.toClub === null && (m.fromClub !== null || m.fromGone))
    if (!left) return 'Free agent'
    const from = named(left.fromClub, left.fromGone)
    return `Released by ${from} · ${shortDate(left.at, now)}`
  }

  const joined = sorted.find((m) => sameClub(m.toClubId, m.toClub, clubId, club))
  if (!joined) return ''

  const from = named(joined.fromClub, joined.fromGone)
  const when = shortDate(joined.at, now)

  if (from === null) {
    return joined.fee > 0 ? `Free agent · ${fmt(joined.fee)} · ${when}` : `Free agent · signed ${when}`
  }
  if (joined.fee > 0) return `${from} · ${fmt(joined.fee)} · ${when}`
  if (joined.swapWith) return `${from} · for ${joined.swapWith} · ${when}`
  return `${from} · ${when}`
}

export interface Spell {
  club: string
  /** when he joined, or null when the game has no record of it */
  from: string | null
  /** when he left, or null when he is still there */
  to: string | null
  current: boolean
  /** how he arrived, in a sentence; empty when nothing is known */
  how: string
}

/**
 * The career, newest first.
 *
 * Built from arrivals only: every row where he joined somebody. The spell
 * before each arrival ends on that date, which is what lets the timeline show
 * a club he left even though leaving is not a row of its own.
 */
export function spells(moves: Move[], club: string | null, clubId: string | null = null): Spell[] {
  const arrivals = [...moves]
    .filter((m) => m.toClub !== null || m.toGone)
    .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())

  const out: Spell[] = []
  // the id and the undecorated name behind each spell, so two spells can be
  // told apart by what they ARE rather than by how they happen to read
  const ids: (string | null | undefined)[] = []
  const raw: (string | null)[] = []

  const open = (name: string, from: string | null, how: string,
                id: string | null | undefined, rawName: string | null) => {
    out.push({ club: name, from, to: null, current: false, how })
    ids.push(id)
    raw.push(rawName)
  }
  const close = (at: string) => {
    const last = out[out.length - 1]
    if (last && last.to === null) last.to = at
  }
  const lastIsSame = (id: string | null | undefined, name: string | null) =>
    out.length > 0 && sameClub(id, name, ids[ids.length - 1], raw[raw.length - 1])

  for (const m of arrivals) {
    const came = named(m.fromClub, m.fromGone)
    // a club he was at but is not recorded as having joined
    if (came && !lastIsSame(m.fromClubId, m.fromClub)) {
      open(came, null, '', m.fromClubId, m.fromClub)
    }
    close(m.at)
    // the club he is at NOW is shown by the name it carries now; every
    // earlier one keeps the name it had at the time
    const isCurrent = sameClub(m.toClubId, m.toClub, clubId, club)
    const joined = isCurrent && club !== null ? club : named(m.toClub, m.toGone)
    if (joined) open(joined, m.at, howHeCame(m), m.toClubId, m.toClub)
  }

  if (club !== null) {
    if (!lastIsSame(clubId, club)) {
      if (arrivals.length > 0) close(arrivals[arrivals.length - 1].at)
      open(club, null, '', clubId, club)
    }
    out[out.length - 1].current = true
  }

  return out.reverse()
}

function howHeCame(m: Move): string {
  const from = named(m.fromClub, m.fromGone)
  const paid = m.fee > 0 ? `${fmt(m.fee)} coins` : null
  if (from === null) {
    return paid ? `Signed from the free-agent pool for ${paid}` : 'Signed from the free-agent pool'
  }
  if (m.swapWith && paid) return `${paid}, and ${m.swapWith} went the other way`
  if (m.swapWith) return `Exchanged for ${m.swapWith}`
  if (paid) return `${paid} to ${from}`
  return `From ${from}`
}

/** Has he ever been at this club, other than now? Used for the reunion story. */
export function formerClubs(moves: Move[], club: string | null, clubId: string | null = null): string[] {
  const seen = new Set<string>()
  for (const m of moves) {
    // by id where there is one: the club he is at may have been renamed
    // since the row was written, and must not be listed as a former club
    for (const [id, c] of [[m.fromClubId, m.fromClub], [m.toClubId, m.toClub]] as const) {
      if (c && !sameClub(id, c, clubId, club)) seen.add(c)
    }
  }
  return [...seen]
}
