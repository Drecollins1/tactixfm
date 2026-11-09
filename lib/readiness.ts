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
  /**
   * THE SIDE HE HAS ACTUALLY NAMED (chat 60). `keepers` above counts
   * goalkeepers anywhere in the squad and answers a different question: a
   * manager with three keepers and none of them in his eleven passes that
   * test and still cannot start a match. These two count only fit men in
   * the Starting XI, which is what the fixture itself counts.
   *
   * Optional, so a caller that has not been updated gets exactly the
   * behaviour it has today rather than a side reported as empty.
   */
  fitXi?: number
  keepersInXi?: number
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

  /**
   * THE ELEVEN HE HAS NAMED, AND THE GOALKEEPER IN IT (chat 60).
   *
   * Ola kept the exactly-one-goalkeeper requirement and asked for a clear
   * warning, with the manager responsible for correcting the selection. So
   * this is the panel saying it plainly, in advance, and naming the fix --
   * rather than a 3-0 on Sunday being the first he hears of it.
   *
   * It is a SELECTION fault, not a squad fault, and the two want different
   * words: "you have no goalkeeper" is wrong and unhelpful when he has
   * three sitting in his reserves. Undefined counts are treated as fine, so
   * nothing changes for a caller that does not send them.
   */
  const keepersNamed = r.keepersInXi
  const noKeeperInXi = keepersNamed === 0 && r.xi > 0
  const twoKeepersInXi = keepersNamed !== undefined && keepersNamed > 1
  const spareKeeper = r.keepers > (keepersNamed ?? r.keepers)

  /**
   * MEN IN THE SIDE WHO CANNOT TAKE THE FIELD. An injured man left in the
   * eleven is not a man: cover_injuries() swaps him for a fit substitute
   * before kickoff, but only if the squad holds one, and a thin squad does
   * not -- which is exactly the squad this panel is talking to.
   *
   * Urgent only below the minimum side. Eleven named with nine fit is a
   * legal side and a manager's own business; nine named with five fit is
   * a fixture he is about to lose.
   */
  const hurtInXi = r.fitXi !== undefined && r.xi > 0 && r.fitXi < r.xi
  const belowMinimum = r.fitXi !== undefined && r.xi > 0 && r.fitXi < MIN_PLAYABLE

  let headline: string
  const urgent = noKeeperNow || shortXiNow || noKeeperAfter || shortAfter
    || noKeeperInXi || twoKeepersInXi || belowMinimum

  if (noKeeperNow) {
    headline = 'Your squad has no goalkeeper.'
    lines.push('A match cannot be played without one.')
  } else if (noKeeperInXi) {
    /**
     * He HAS a keeper -- noKeeperNow would have caught him otherwise --
     * he simply has not picked one, or the one he picked is injured.
     */
    headline = 'There is no goalkeeper in your eleven.'
    lines.push(
      spareKeeper
        ? 'A match cannot be played without one. Put a fit goalkeeper in your'
          + ' side on the Squad page.'
        : 'A match cannot be played without one. Your goalkeeper is injured,'
          + ' so you need a fit one in the side.',
    )
  } else if (twoKeepersInXi) {
    headline = `You have ${keepersNamed} goalkeepers in your eleven.`
    lines.push(
      'Exactly one may start. Move the other to the bench or your reserves'
      + ' on the Squad page.',
    )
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
  } else if (hurtInXi) {
    /**
     * NOTHING ELSE IS WRONG, BUT HE WOULD NOT START ELEVEN. Without a
     * headline of its own this case produced no panel at all -- a full
     * eleven named, a full bench, nobody retiring, so the function
     * returned null and the injury line below could never be reached.
     * sim/readiness-note.ts found that by asking for the case directly.
     */
    headline = `You would start with ${r.fitXi}, not eleven.`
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

  /**
   * MEN IN THE SIDE WHO CANNOT PLAY (chat 60). An injured man left in the
   * eleven is not a man: he does not take the field and he does not count
   * towards the minimum. cover_injuries() swaps him for a fit substitute
   * before kickoff, but only if the squad holds one -- and a thin squad
   * does not, which is exactly the squad this panel is talking to.
   *
   * A note rather than a headline: the goalkeeper and the count above are
   * the things that stop a match, and this is the thing that explains them.
   */
  if (hurtInXi) {
    const hurt = r.xi - (r.fitXi as number)
    const who = `${hurt === 1 ? 'One player' : `${hurt} players`} in your eleven`
      + ` ${hurt === 1 ? 'is' : 'are'} injured`
    // the count goes in only when the headline has not already given it,
    // the same rule the retirement lines follow above
    lines.push(
      headline.includes('start with')
        ? `${who}.`
        : `${who}, so you would start with ${r.fitXi}.`,
    )
  }

  if (MIN_PLAYABLE_ANNOUNCED && (shortAfter || r.afterRetirements < MIN_PLAYABLE)) {
    lines.push(
      `A club that cannot field ${MIN_PLAYABLE} players and a goalkeeper`
      + ' loses the fixture.',
    )
  }

  return { headline, lines, leaving: r.retiring, urgent, canSign: r.windowOpen }
}
