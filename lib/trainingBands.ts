/**
 * Tactix FM — what training focus actually buys a given player.
 *
 * ONE definition, read by the training screen and by sim/training-bands.ts,
 * so the sentence a manager reads and the sentence the test checks cannot
 * drift apart.
 *
 * THE RULE THIS MIRRORS is lib/ageing.ts:205-219, which is what runs at the
 * rollover. Quoted so the two can be compared without opening both:
 *
 *   const age    = (p.age ?? 25) + 1
 *   const rating = p.overall_rating
 *   const potential = Math.max(rating, p.potential_rating ?? rating)
 *   const share  = Math.min(1, (p.apps ?? 0) / FULL_GROWTH_APPS)
 *
 *   if (age <= 23) next = Math.min(potential, rating + Math.round(int(2,5)*share + int(0,1)*(1-share)) + (focus ? int(1,2) : 0))
 *   else if (age <= 29) next = Math.min(potential, rating + Math.round(int(1,2)*share) + (focus ? 1 : 0))
 *   else if (age <= 32) next = rating - Math.max(0, int(1,2) - (focus ? 1 : 0))
 *   else                next = rating - Math.max(0, int(1,3) - (focus ? 1 : 0))
 *   next = Math.max(40, Math.min(99, next))
 *
 * FOUR THINGS THAT ARE EASY TO GET WRONG, and all four are why this file
 * exists rather than a few ternaries inside the component:
 *
 * 1. THE AGE IS NEXT SEASON'S. `(p.age ?? 25) + 1`. A man of 23 today is
 *    aged as 24, so he is in the "+1" band, not the "+1 to 2" one. Reading
 *    his current age off the row and comparing it to 23 is wrong for every
 *    player on the boundary, which is exactly who a manager is choosing
 *    between.
 *
 * 2. THE CEILING CAPS THE WHOLE SUM for anyone under 30 -- `Math.min(potential,
 *    ...)`. A man already at his potential gains NOTHING from focus, however
 *    long it is left on. Three of the fourteen players on focus in production
 *    on 28 October were in exactly that position.
 *
 * 3. ROOM LIMITS THE BONUS. One below his ceiling, the "1 to 2" is really
 *    "1": the cap takes the rest. Saying "adds 1-2" there would promise
 *    something the engine cannot deliver.
 *
 * 4. OVER 29 THERE IS NO CEILING, because it is decline, not growth -- but
 *    there IS a floor of 40, and a man at 40 cannot fall further, so focus
 *    buys him nothing either.
 *
 * Nothing here decides anything. The engine's numbers come from int(), which
 * is random: this says what focus CHANGES, never what a player will become.
 */

export type BandKind =
  | 'grow-fast'     // under 24 next season, with room
  | 'grow'          // 24 to 29 next season, with room
  | 'slow-decline'  // 30 and over
  | 'ceiling'       // under 30 and already at his potential
  | 'floor'         // 30 and over and already at the rating floor

export interface Band {
  kind: BandKind
  /** the sentence shown under his name */
  says: string
  /** true when focus would change something for him */
  worth: boolean
  /** points between his rating and his ceiling; 0 over 29, where none applies */
  room: number
  /** his age at the next rollover, which is the age the rule uses */
  nextAge: number
}

/** The engine's own bounds: Math.max(40, Math.min(99, next)). */
const FLOOR = 40
const CEILING = 99

export interface BandablePlayer {
  age: number | null
  overall_rating: number
  potential_rating: number | null
}

export function trainingBand(p: BandablePlayer): Band {
  const nextAge = (p.age ?? 25) + 1
  const rating = p.overall_rating
  // ageing.ts clamps potential up to the rating, so a stale potential below a
  // man's current rating never reads as negative room.
  const ceiling = Math.min(CEILING, Math.max(rating, p.potential_rating ?? rating))
  const room = Math.max(0, ceiling - rating)

  if (nextAge <= 29) {
    if (room <= 0) {
      return {
        kind: 'ceiling',
        says: 'At his ceiling — focus adds nothing',
        worth: false,
        room: 0,
        nextAge,
      }
    }
    if (nextAge <= 23) {
      // the bonus is int(1,2), but the cap takes anything past his ceiling
      const says = room === 1
        ? 'Focus adds 1 to his growth · 1 below his ceiling'
        : `Focus adds 1–2 to his growth · ${room} below his ceiling`
      return { kind: 'grow-fast', says, worth: true, room, nextAge }
    }
    return {
      kind: 'grow',
      says: `Focus adds 1 to his growth · ${room} below his ceiling`,
      worth: true,
      room,
      nextAge,
    }
  }

  if (rating <= FLOOR) {
    return {
      kind: 'floor',
      says: 'At the rating floor — focus adds nothing',
      worth: false,
      room: 0,
      nextAge,
    }
  }

  return {
    kind: 'slow-decline',
    says: 'Focus slows his decline by 1',
    worth: true,
    room: 0,
    nextAge,
  }
}

/**
 * THE ONE THING PLAYING TIME CANNOT DO (033, and ageing.ts:215).
 *
 * Under 24 the focus bonus sits OUTSIDE the `share` multiplier, so a young
 * man gains it whether or not he plays; from 24 the ordinary growth is
 * `int(1,2) * share` and only the focus +1 is unconditional. Worth saying
 * on a reserve, who is otherwise the last man a manager thinks to develop,
 * and worth NOT saying on a man already in the eleven, where it is noise.
 */
export function growsWithoutPlaying(band: Band, squadRole: string | null): boolean {
  return band.kind === 'grow-fast' && squadRole !== 'Starting XI'
}

/**
 * The four groups the filter offers, from the thirteen positions the game
 * actually uses (CB CM GK ST CAM LB CDM RB RM LM LW RW CF -- counted in
 * production on 28 October). Thirteen chips do not fit a phone; four do, and
 * every row still shows the exact position.
 */
export type PosGroup = 'GK' | 'DEF' | 'MID' | 'FWD'

const GROUPS: Record<PosGroup, readonly string[]> = {
  GK: ['GK'],
  DEF: ['CB', 'LB', 'RB', 'LWB', 'RWB'],
  MID: ['CDM', 'CM', 'CAM', 'LM', 'RM'],
  FWD: ['ST', 'CF', 'LW', 'RW'],
}

export function groupOf(position: string): PosGroup {
  const pos = position.toUpperCase()
  for (const g of Object.keys(GROUPS) as PosGroup[]) {
    if (GROUPS[g].includes(pos)) return g
  }
  // An unknown position is shown rather than hidden: a filter that silently
  // drops a man is worse than one that puts him with the forwards.
  return 'FWD'
}

export const POS_GROUPS: readonly PosGroup[] = ['GK', 'DEF', 'MID', 'FWD']

/** Case and accent insensitive, so "toure" finds "A. Touré". */
export function matchesSearch(name: string, term: string): boolean {
  if (!term.trim()) return true
  const flat = (s: string) =>
    s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  return flat(name).includes(flat(term))
}
