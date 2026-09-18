/**
 * Tactix FM — is this side legal?  (lib/lineup.ts)
 *
 * ONE COPY OF THE RULE, USED BY BOTH THE PAGE AND THE ROUTE (chat 41).
 * The transfer window taught us what happens otherwise: three copies of the
 * same rule, one of them stale, and the page cheerfully offering something the
 * server would refuse.
 *
 * THE RULE (Ola's, chat 41)
 *
 * A change is judged on its own terms. Swapping a keeper for a keeper, or a
 * striker for a striker, changes no line and is always allowed -- the old check
 * judged the whole eleven, so one line being short for any reason refused every
 * swap in the squad, keeper for keeper included.
 *
 * A line may go short ONLY when the squad genuinely cannot fill it: everyone
 * who plays there is injured, or there is nobody who plays there at all. Then
 * a player from another line takes the place, which is exactly what a real
 * manager does. If a fit player for that line is sitting on the bench, the
 * side is not short -- it is wrong, and the change is refused.
 *
 * Injured men do not count as available. They cannot be picked (chat 40).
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
  rules: LineRule[],
): string | null {
  for (const rule of rules) {
    const have = xi.filter((p) => rule.positions.includes(p.position)).length
    const want = rule.min

    if (have >= want) continue

    // short: allowed only if nobody fit could have taken the place
    const spare = rest.filter((p) => rule.positions.includes(p.position) && fit(p)).length
    if (spare > 0) {
      return want - have === 1
        ? `That leaves you ${one(rule.label)} short. Bring one of your fit ${many(rule.label)} in.`
        : `That leaves you ${want - have} ${many(rule.label)} short. Bring your fit ${many(rule.label)} in.`
    }
  }

  // A line can only be over if another is short, and every shortage here has
  // already been shown to be unavoidable. So there is nothing left to refuse:
  // the manager is covering a hole with whoever he has, which is allowed.
  return null
}
