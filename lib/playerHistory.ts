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
 * A DELETED CLUB IS NOT HANDLED HERE, AND THE `gone` FLAGS CANNOT CATCH IT.
 *
 * An earlier version of this comment claimed the opposite. It was wrong, and
 * the correction is worth writing down because the mistake is easy to repeat.
 *
 * transfers.from_club_id and to_club_id are ON DELETE SET NULL (migration
 * 036) and the row carries no club NAME. So when the rollover drops a
 * computer club, the id does not dangle -- it becomes null, which is exactly
 * what a free-agent signing looks like. `fromGone`/`toGone` test for an id
 * whose club row has vanished, and SET NULL guarantees that state never
 * occurs: measured on 22 October, 85 club ids were named in transfers and
 * all 85 clubs still existed, 0 dangling.
 *
 * The flags are kept because they cost nothing and would be right if the
 * constraint ever became RESTRICT, but today a club-to-club move whose club
 * has been deleted reads as "Free agent · signed <date>". That is a silent
 * mislabel, not a graceful degradation, and it is recorded as its own defect
 * rather than patched over here. Its repair is the Phase 1 work: a club name
 * stored on the row at the time of the move, the way migration 048 did it
 * for match results.
 *
 * One narrow case IS provable without that repair: a `swap` row always has a
 * club at both ends when it is written, so a null end on a swap can only
 * mean a deleted club. There are 0 such rows today.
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
  /** what the club at the receiving end paid, already one-sided */
  fee: number
  /** the man who went the other way, by name, on a swap */
  swapWith: string | null
  /** true when the id is set but the club row has gone */
  fromGone?: boolean
  toGone?: boolean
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

const named = (club: string | null, gone?: boolean) =>
  club ?? (gone ? 'a club since dissolved' : null)

/** newest first */
const byNewest = (a: Move, b: Move) => new Date(b.at).getTime() - new Date(a.at).getTime()

/**
 * The one line that sits under a name in a list.
 *
 * `club` is where he is NOW, by name, or null when he is a free agent. An
 * empty string means there is nothing worth saying -- he has never moved.
 */
export function arrivalLine(moves: Move[], club: string | null, now = new Date()): string {
  const sorted = [...moves].sort(byNewest)

  if (club === null) {
    // a free agent: the last club to let him go, if any
    const left = sorted.find((m) => m.toClub === null && (m.fromClub !== null || m.fromGone))
    if (!left) return 'Free agent'
    const from = named(left.fromClub, left.fromGone)
    return `Released by ${from} · ${shortDate(left.at, now)}`
  }

  const joined = sorted.find((m) => m.toClub === club)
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
export function spells(moves: Move[], club: string | null): Spell[] {
  const arrivals = [...moves]
    .filter((m) => m.toClub !== null || m.toGone)
    .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())

  const out: Spell[] = []
  const open = (name: string, from: string | null, how: string) =>
    out.push({ club: name, from, to: null, current: false, how })
  const close = (at: string) => {
    const last = out[out.length - 1]
    if (last && last.to === null) last.to = at
  }

  for (const m of arrivals) {
    const came = named(m.fromClub, m.fromGone)
    const last = out[out.length - 1]
    // a club he was at but is not recorded as having joined
    if (came && (!last || last.club !== came)) open(came, null, '')
    close(m.at)
    const joined = named(m.toClub, m.toGone)
    if (joined) open(joined, m.at, howHeCame(m))
  }

  if (club !== null) {
    const last = out[out.length - 1]
    if (!last || last.club !== club) {
      if (arrivals.length > 0) close(arrivals[arrivals.length - 1].at)
      open(club, null, '')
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
export function formerClubs(moves: Move[], club: string | null): string[] {
  const seen = new Set<string>()
  for (const m of moves) {
    for (const c of [m.fromClub, m.toClub]) {
      if (c && c !== club) seen.add(c)
    }
  }
  return [...seen]
}
