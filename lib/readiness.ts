import { kickoffText } from './matchClock'

/**
 * WHAT THE MANAGER NEEDS TO KNOW BEFORE THE SEASON TURNS (chat 60).
 *
 * Retirement is settled a season ahead, and until now the only place it
 * showed was a line of small print on one squad card at a time. Ola's
 * policy is that managers look after their own squads, which is only fair
 * if the game tells them what is about to happen and by when.
 *
 * The two instants arrive as ISO strings and are formatted HERE, against
 * the zone from useDeviceZone(), because the server renders in London and
 * the manager does not live there.
 */
export interface Readiness {
  squadSize: number
  xi: number
  bench: number
  benchWanted: number
  keepers: number
  /** the squad once everyone flagged to retire has gone */
  afterRetirements: number
  keepersAfter: number
  retiring: {
    id: string
    name: string
    position: string
    age: number
    rating: number
    inXi: boolean
  }[]
  /** when the season turns and they go -- the rollover gate */
  retiresAt: string | null
  /** the last moment he can sign a replacement */
  windowClosesAt: string | null
  /** and when it comes back, for when it is shut */
  windowOpensAt: string | null
  windowOpen: boolean
  /**
   * The server's clock when the payload was built. Passed in rather than
   * read from Date.now() here, so the note stays a pure function of its
   * input and sim/readiness-note.ts can put the deadline an hour away on
   * purpose instead of waiting for one.
   */
  now: number
}

/**
 * The readiness panel's whole text, or null when there is nothing worth
 * saying. A pure function of the payload and the viewer's zone, so
 * sim/readiness-note.ts can assert every case without a browser.
 *
 * URGENT is reserved for a side that cannot be fielded -- now, or the
 * moment the season turns. Everything else is a note, because a short bench
 * or a retirement two weeks out is information, not an emergency, and a
 * panel that shouts at everybody gets ignored by everybody.
 *
 * The minimum playable side is deliberately NOT mentioned yet: seven men
 * and a keeper is a proposal, and telling managers a rule that is not in
 * force would be worse than telling them nothing. MIN_PLAYABLE_ANNOUNCED
 * is the one switch that turns that copy on when the policy ships.
 */
const MIN_PLAYABLE_ANNOUNCED = false
/** inside this much of the deadline, the panel changes its tone */
const DEADLINE_SOON_MS = 24 * 60 * 60 * 1000
const MIN_PLAYABLE = 7

export interface ReadinessNote {
  headline: string
  lines: string[]
  leaving: Readiness['retiring']
  urgent: boolean
  canSign: boolean
  /**
   * THE ONE LINE THE PANEL IS WORTH WHEN IT IS SHUT (Ola, 9 November: "Start
   * with a concise summary such as '2 players retiring this Sunday · View
   * details'").
   *
   * It is a teaser and nothing more. Every exact instant -- the rollover,
   * the window shutting, the next window opening -- keeps its full wording
   * and its zone in `lines`, which is what opening the panel shows. Nothing
   * above is recalculated to produce this; it reads the same numbers.
   *
   * An urgent note takes its headline verbatim, because an unplayable side
   * is not a thing to tease.
   */
  summary: string
}

/**
 * "this Sunday", when it really is this Sunday.
 *
 * Named in the manager's own zone, the same one every other instant in this
 * file is formatted against, so the day he is told matches the day he would
 * count to. Beyond a week away the weekday stops being a useful handle -- a
 * Sunday eleven days off is not "this Sunday" -- and it says what it is.
 */
function dayHandle(iso: string | null, zone: string | null, now: number): string {
  if (!iso) return 'when the season turns'
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return 'when the season turns'
  const days = (at - now) / 86_400_000
  if (days < 0 || days > 7) return 'when the season turns'
  const weekday = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    timeZone: zone ?? 'Africa/Lagos',
  }).format(new Date(at))
  return `this ${weekday}`
}

export function readinessNote(
  r: Readiness | null,
  zone: string | null,
): ReadinessNote | null {
  if (!r) return null

  const when = (iso: string | null) =>
    iso ? kickoffText(iso, zone, { withDay: true }) : null
  const leaves = when(r.retiresAt)
  const shuts = when(r.windowClosesAt)
  const opens = when(r.windowOpensAt)
  const n = r.retiring.length
  const lines: string[] = []

  // ---- can he field a side at all, right now?
  const noKeeperNow = r.keepers === 0
  const shortXiNow = r.xi > 0 && r.xi < 11
  // ---- and once the season has turned?
  const noKeeperAfter = r.keepersAfter === 0
  const shortAfter = r.afterRetirements < 11

  let headline: string
  const urgent = noKeeperNow || shortXiNow || noKeeperAfter || shortAfter

  if (noKeeperNow) {
    headline = 'Your squad has no goalkeeper.'
    lines.push('A match cannot be played without one.')
  } else if (shortXiNow) {
    headline = `Your eleven has only ${r.xi} ${r.xi === 1 ? 'player' : 'players'}.`
    lines.push('Pick a full side before your next match.')
  } else if (noKeeperAfter) {
    headline = 'Your only goalkeeper retires when the season turns.'
  } else if (shortAfter) {
    headline = `You will be down to ${r.afterRetirements} players when the season turns.`
  } else if (n > 0) {
    headline = n === 1
      ? 'One of your players retires when the season turns.'
      : `${n} of your players retire when the season turns.`
  } else if (r.bench < r.benchWanted) {
    headline = `Your bench has ${r.bench} of ${r.benchWanted} substitutes.`
    lines.push('Name the rest from your squad so you have a full set to bring on.')
  } else {
    // a full side, a full bench, nobody leaving: say nothing at all
    return null
  }

  if (n > 0 && leaves) {
    lines.push(
      n === 1 ? `He leaves on ${leaves}.` : `They leave on ${leaves}.`,
    )
    /**
     * The count goes here only when the headline has not already said it.
     * "You will be down to 9 players" followed by "That will leave you 9
     * players" is the sort of thing a manager reads once and then stops
     * reading the panel.
     */
    const keeperTail = r.keepersAfter === 0
      ? ' and no goalkeeper'
      : r.keepersAfter === 1 ? ' and one goalkeeper' : ''
    if (!shortAfter) {
      lines.push(`That will leave you ${r.afterRetirements} players${keeperTail}.`)
    } else if (keeperTail) {
      lines.push(`You will have${keeperTail.replace(' and ', ' ')}.`)
    }
  }

  /**
   * THE DEADLINE, AND WHEN IT IS NEARLY HERE (Ola, chat 60: warnings must
   * show "during the preceding season and before relevant transfer
   * deadlines").
   *
   * The first half is free -- players.retiring is set a season ahead, so
   * this panel is showing next season's losses all through this one. The
   * second half is this: naming a deadline a manager has four days to meet
   * is information, naming one he has four hours to meet is a warning, and
   * the panel should not say them in the same voice.
   */
  const closingSoon = r.windowOpen
    && r.windowClosesAt !== null
    && Date.parse(r.windowClosesAt) - r.now < DEADLINE_SOON_MS
    && Date.parse(r.windowClosesAt) > r.now

  /**
   * AND IT IS THIS WINDOW, NOT THE LAST ONE EVER (Ola, chat 60).
   *
   * "Last chance to sign anyone" read as though the player were leaving at
   * the end of it. He is not: retirement is at the rollover, and a window
   * usually opens again in between -- as it does here, Thursday, with the
   * season turning on the Sunday. A manager who read that line and believed
   * it would think he had hours to replace a man he has days to replace.
   *
   * So the urgency is scoped to the window it belongs to, and the next
   * opening is named in the same breath whenever we know it.
   */
  if (n > 0 || urgent) {
    if (r.windowOpen && shuts) {
      lines.push(
        closingSoon
          ? `Last chance before this window shuts: ${shuts}.`
          : `This transfer window shuts ${shuts}.`,
      )
      if (opens) lines.push(`The next one opens ${opens}.`)
    } else if (!r.windowOpen && opens) {
      lines.push(`The transfer window is shut. The next one opens ${opens}.`)
    }
  }

  if (r.bench < r.benchWanted && headline.indexOf('bench') === -1) {
    lines.push(`Your bench has ${r.bench} of ${r.benchWanted} substitutes.`)
  }

  if (MIN_PLAYABLE_ANNOUNCED && (shortAfter || r.afterRetirements < MIN_PLAYABLE)) {
    lines.push(
      `A club that cannot field ${MIN_PLAYABLE} players and a goalkeeper`
      + ' loses the fixture.',
    )
  }

  /**
   * Urgent keeps its headline word for word; it is already short, and it is
   * the sentence that must survive the panel being shut. Everything else
   * gets the count and the day, which is the question the panel is actually
   * answering from across the page.
   */
  const summary = urgent
    ? headline
    : n > 0
      ? `${n} player${n === 1 ? '' : 's'} retiring ${dayHandle(r.retiresAt, zone, r.now)}`
      : headline

  return { headline, lines, leaving: r.retiring, urgent, canSign: r.windowOpen, summary }
}
