/**
 * Tactix FM — is this side legal?  (lib/lineup.ts)
 *
 * ONE COPY OF THE RULE, USED BY BOTH THE PAGE AND THE ROUTE (chat 41).
 *
 * THE RULE (chat 42: ONLY THE KEEPER IS STRICT)
 *
 * Eleven men, exactly one goalkeeper. Everything else is the manager's
 * business: play three at the back, or five forwards, or nobody in midfield.
 *
 * Until chat 42 a line could only go short when the squad genuinely could not
 * fill it. Dare hit it first -- "the substitute too strict" -- and then Ola,
 * having paid 99,000 coins for a right winger he could not put in his side:
 * "that was why someone said the game is difficult to play". The old rule was
 * the code deciding for the manager, which is the one thing this game does
 * not do.
 *
 * THE SHAPE FOLLOWS THE PLAYERS. The engine reads each line's AVERAGE rating,
 * so a free hand without this would let a manager keep a 4-3-3's attacking
 * boost while fielding one striker -- his best man's rating, undiluted. So
 * shapeFor() below works out which formation a side is ACTUALLY playing from
 * the men in it, and the engine is given that. Field one forward and you get
 * a one-forward shape, with a one-forward shape's attack.
 *
 * Injured men still cannot be picked (chat 40).
 */

export interface LineupPlayer {
  id?: string
  position: string
  injured_for?: number | null
}

export interface LineRule {
  label: string
  positions: string[]
  min: number
  max: number
}

const fit = (p: LineupPlayer) => (p.injured_for ?? 0) <= 0

/** "defenders" -> "a defender". The goalkeeper line is already singular. */
function one(label: string): string {
  const singular = label.endsWith('s') ? label.slice(0, -1) : label
  return /^[aeiou]/i.test(singular) ? `an ${singular}` : `a ${singular}`
}

/** "goalkeeper" -> "goalkeepers", "defenders" -> "defenders". */
const many = (label: string) => (label.endsWith('s') ? label : `${label}s`)

/**
 * What is wrong with this eleven, if anything.
 *
 * @param xi    the eleven being proposed
 * @param rest  everyone else in the squad -- who could have filled a gap
 * @param rules one per line, as the chosen formation calls for
 */
export function lineupProblem(
  xi: LineupPlayer[],
  rest: LineupPlayer[],
  _rules: LineRule[],
): string | null {
  const keepers = xi.filter((p) => p.position === 'GK').length

  if (keepers > 1) {
    return 'Only one goalkeeper can start. Put the other among your substitutes.'
  }

  if (keepers === 0) {
    const spare = rest.some((p) => p.position === 'GK' && fit(p))
    if (spare) return 'You need a goalkeeper. Bring one of your fit keepers in.'
  }

  // Everything else is the manager's to decide (chat 42).
  return null
}

/** Which line a position belongs to. */
export const LINE_OF: Record<string, 'GK' | 'DEF' | 'MID' | 'FWD'> = {
  GK: 'GK',
  CB: 'DEF', LB: 'DEF', RB: 'DEF', LWB: 'DEF', RWB: 'DEF',
  CDM: 'MID', CM: 'MID', CAM: 'MID', LM: 'MID', RM: 'MID',
  ST: 'FWD', CF: 'FWD', LW: 'FWD', RW: 'FWD',
}

/**
 * ELEVEN SLOTS PER SHAPE (the arrangement a formation actually means).
 *
 * Two shapes can share a line count and still be different sides. 4-2-3-1
 * is two holding midfielders behind a band of three; 4-5-1 is a flat five.
 * The engine has always rated them differently -- 4-5-1 attack 0.818 /
 * defence 1.227 against 4-2-3-1's 0.928 / 1.091 -- but shapeFor could not
 * tell them apart, because it counted lines and nothing else, so an eleven
 * that did not match its chosen shape fell to whichever was listed first.
 * 4-2-3-1 is listed first, so 4-5-1 was unreachable by derivation.
 *
 * These templates are what lets shapeFor look INSIDE the midfield and say
 * which of the two a side is really playing. lib/arrangeXi.ts stands an
 * eleven in them; sim/slot-templates.ts asserts each one against the
 * engine's own FORMATIONS entry.
 *
 * LW and RW are forwards in LINE_OF, which is why 4-2-3-1's three is
 * LM/CAM/RM: as LW/CAM/RW it would be a three-forward shape.
 */
export const TEMPLATES: Record<string, string[]> = {
  '4-4-2':   ['GK', 'LB', 'CB', 'CB', 'RB', 'LM', 'CM', 'CM', 'RM', 'ST', 'ST'],
  '4-3-3':   ['GK', 'LB', 'CB', 'CB', 'RB', 'CM', 'CM', 'CM', 'LW', 'ST', 'RW'],
  '3-5-2':   ['GK', 'CB', 'CB', 'CB', 'LM', 'CM', 'CM', 'CM', 'RM', 'ST', 'ST'],
  '5-3-2':   ['GK', 'LWB', 'CB', 'CB', 'CB', 'RWB', 'CM', 'CM', 'CM', 'ST', 'ST'],
  '4-2-3-1': ['GK', 'LB', 'CB', 'CB', 'RB', 'CDM', 'CDM', 'LM', 'CAM', 'RM', 'ST'],
  '4-5-1':   ['GK', 'LB', 'CB', 'CB', 'RB', 'LM', 'CM', 'CM', 'CM', 'RM', 'ST'],
  '5-4-1':   ['GK', 'LWB', 'CB', 'CB', 'CB', 'RWB', 'LM', 'CM', 'CM', 'RM', 'ST'],
}

/**
 * How many of this side's actual slots the template also asks for, counting
 * duplicates. Two CDMs in the side and two in the template scores 2.
 */
function slotOverlap(xi: { position: string; plays?: string | null }[], name: string): number {
  const template = TEMPLATES[name]
  if (!template) return 0
  const pool = [...template]
  let hits = 0
  for (const p of xi) {
    const slot = String(p.plays ?? p.position)
    const at = pool.indexOf(slot)
    if (at >= 0) { pool.splice(at, 1); hits++ }
  }
  return hits
}

/** The shapes the engine knows, as defenders / midfielders / forwards. */
const SHAPES: [string, number, number, number][] = [
  ['4-4-2', 4, 4, 2],
  ['4-3-3', 4, 3, 3],
  ['3-5-2', 3, 5, 2],
  ['5-3-2', 5, 3, 2],
  ['4-2-3-1', 4, 5, 1],
  // 5-4-1 (chat 42): without it, a side with five at the back and one up front
  // was matched to 4-2-3-1 and read as a four-at-the-back shape.
  ['5-4-1', 5, 4, 1],
  ['4-5-1', 4, 5, 1],
]

/**
 * WHAT SHAPE IS THIS SIDE ACTUALLY PLAYING (chat 42).
 *
 * The manager's chosen formation is used when the men in the side match it.
 * When they do not -- which is now allowed -- the nearest shape to what he has
 * actually picked is used instead, so the engine judges the side in front of
 * it rather than a label. A player's slot (`plays`) counts before his natural
 * position, because that is where his manager has put him.
 */
export function shapeFor(
  xi: { position: string; plays?: string | null }[],
  chosen: string | null | undefined,
): string {
  let def = 0
  let mid = 0
  let fwd = 0
  for (const p of xi) {
    const line = LINE_OF[String(p.plays ?? p.position)] ?? 'MID'
    if (line === 'DEF') def++
    else if (line === 'MID') mid++
    else if (line === 'FWD') fwd++
  }

  if (def + mid + fwd === 0) return chosen ?? '4-4-2'

  const asChosen = SHAPES.find(([name]) => name === chosen)
  if (asChosen && asChosen[1] === def && asChosen[2] === mid && asChosen[3] === fwd) {
    return asChosen[0]
  }

  /**
   * TWO SHAPES CAN COUNT THE SAME (chat 92, Ola: "investigate the 4-5-1
   * versus 4-2-3-1 ambiguity -- these must be distinguishable tactical
   * arrangements, not accidentally treated as identical").
   *
   * Where more than one shape counts to this eleven exactly, the line
   * counts cannot separate them and the list order used to. So look inside
   * the side instead: the shape whose slots the eleven most nearly already
   * stands in is the one it is playing. Two holding midfielders and an
   * attacking one is a 4-2-3-1; a flat five is a 4-5-1.
   *
   * The chosen shape has already won above when it matches, so this only
   * decides what a side that asked for something else is actually doing.
   * A genuine tie falls through to the weighted search below, unchanged.
   */
  const exact = SHAPES.filter((s) => s[1] === def && s[2] === mid && s[3] === fwd)
  if (exact.length > 1) {
    let pick = ''
    let bestHits = -1
    for (const s of exact) {
      const hits = slotOverlap(xi, s[0])
      if (hits > bestHits) { bestHits = hits; pick = s[0] }
    }
    const tied = exact.filter((s) => slotOverlap(xi, s[0]) === bestHits)
    if (pick && tied.length === 1) return pick
  }

  let best = SHAPES[0]
  let bestGap = Number.POSITIVE_INFINITY
  for (const shape of SHAPES) {
    // Forwards count most and defenders next: the number of men up front is
    // what a formation's attack is really about, and a side with five at the
    // back should not be read as a flat four (chat 42, measured against the
    // six known shapes).
    const gap =
      2 * (shape[3] - fwd) ** 2 + 1.5 * (shape[1] - def) ** 2 + (shape[2] - mid) ** 2
    if (gap < bestGap) {
      bestGap = gap
      best = shape
    }
  }
  return best[0]
}
