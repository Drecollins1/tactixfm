/**
 * Tactix FM — substitutions decided early, made at the whistle
 *
 * Ola, chat 81, from a manager's own words: he wants to change players during
 * a match, "particularly at half-time", and cannot do it in time.
 *
 * WHY THIS EXISTS, measured before it was built. Of 505 matches involving a
 * manager, 27 contained a substitution at all. Of those 27, twenty-four were
 * a single change and three were two; nobody has ever made three, and the
 * limit is five. They cluster at 46-49', which is the half-time whistle -- so
 * managers are finding the break. They cannot use it. The break is thirty
 * seconds and a substitution costs three taps and a round trip.
 *
 * The engine was never the problem. advanceLive re-reads the Starting XI from
 * the database every time it plays a minute, so a change made at the whistle
 * genuinely decides the second half. What was missing was time to think.
 *
 * So the thinking moves to the first half, where there is plenty of it, and
 * the doing stays exactly where it was: the same make_sub, in the same pause,
 * with the same five-substitution limit and the same keeper rule. This file
 * holds no state and talks to nothing. It answers one question -- may this
 * pair be added to the plan? -- and it answers it the way make_sub will when
 * the whistle goes, so a manager is told at once rather than at the break.
 *
 * IT CANNOT PROMISE. The queue is checked again by the database, which is the
 * only thing entitled to decide. A man can be injured in the first half after
 * being planned for, and then the plan for him fails at the whistle and the
 * rest still go on. Saying why is this file's other job.
 *
 * NO DATABASE, NO FETCHING: sim/sub-queue.ts tests every rule here without a
 * browser, which is how the keeper arithmetic is checked across a whole plan
 * rather than one swap at a time.
 */

/** The five a manager is allowed, mirroring MAX_SUBS in lib/liveMatch. */
export const MAX_SUBS = 5

/** What this file needs to know about a player. */
export interface Man {
  id: string
  name: string
  position: string
  squad_role: string
  injured_for?: number | null
}

/** One planned change: who goes off, who comes on. */
export interface Planned {
  offId: string
  onId: string
}

/** How a planned change turned out once the whistle went. */
export interface Outcome extends Planned {
  ok: boolean
  off: string
  on: string
  why?: string
}

const ON_PITCH = 'Starting XI'
const BENCH = 'Bench'
const USED = 'Used'

/**
 * The squad as it would stand with this plan carried out, in order.
 *
 * The plan has to be read as a sequence, not a set. Two changes can each be
 * legal alone and illegal together -- taking off both keepers, or bringing
 * the same substitute on twice -- and only playing them through in order
 * shows it.
 */
export function squadAfter(squad: Man[], queue: Planned[]): Man[] {
  const out = squad.map((p) => ({ ...p }))
  const find = (id: string) => out.find((p) => p.id === id)
  for (const q of queue) {
    const off = find(q.offId)
    const on = find(q.onId)
    if (off) off.squad_role = USED
    if (on) on.squad_role = ON_PITCH
  }
  return out
}

/** Keepers standing in the eleven. */
const keepersIn = (squad: Man[]) =>
  squad.filter((p) => p.squad_role === ON_PITCH && p.position === 'GK').length

/**
 * May this pair join the plan?
 *
 * Every rule here is make_sub's rule, checked against the squad as the plan
 * will have left it. `subsUsed` is how many the side has already made in this
 * match, which the plan is added to -- five is five, planned or not.
 */
export function mayAdd(
  squad: Man[],
  queue: Planned[],
  offId: string,
  onId: string,
  subsUsed = 0,
): { ok: true } | { ok: false; why: string } {
  if (!offId || !onId) return { ok: false, why: 'Pick a player on the pitch and a substitute.' }
  if (offId === onId) return { ok: false, why: 'That is the same player.' }

  if (subsUsed + queue.length >= MAX_SUBS) {
    const left = MAX_SUBS - subsUsed - queue.length
    return {
      ok: false,
      why: left <= 0
        ? `That would be more than ${MAX_SUBS} substitutions.`
        : `You have only ${left} left.`,
    }
  }

  const after = squadAfter(squad, queue)
  const off = after.find((p) => p.id === offId)
  const on = after.find((p) => p.id === onId)

  if (!off || !on) return { ok: false, why: 'That player is not in your squad.' }

  if (off.squad_role === USED) return { ok: false, why: `${off.name} is already coming off.` }
  if (off.squad_role !== ON_PITCH) return { ok: false, why: `${off.name} is not on the pitch.` }

  if (on.squad_role === ON_PITCH) {
    // either he started, or an earlier planned change already brings him on
    const already = queue.some((q) => q.onId === onId)
    return { ok: false, why: already ? `${on.name} is already coming on.` : `${on.name} is already on the pitch.` }
  }
  if (on.squad_role === USED) return { ok: false, why: `${on.name} has already been substituted.` }
  if (on.squad_role !== BENCH) return { ok: false, why: 'Only your substitutes can come on.' }
  if (Number(on.injured_for ?? 0) > 0) return { ok: false, why: `${on.name} is injured.` }

  // exactly one keeper must be standing afterwards -- make_sub's own test,
  // applied to the whole plan so two changes cannot leave none between them
  const then = squadAfter(squad, [...queue, { offId, onId }])
  const keepers = keepersIn(then)
  if (keepers !== 1) {
    return {
      ok: false,
      why: keepers === 0
        ? 'That would leave you with no goalkeeper.'
        : 'That would leave you with two goalkeepers.',
    }
  }

  return { ok: true }
}

/**
 * The plan, read again against the side as it stands NOW.
 *
 * A plan made at the 25th minute can be out of date by the whistle, and the
 * usual reason is the manager himself: he takes an ordinary pause at the
 * 30th, makes a change by hand, and two of the men in his plan are no longer
 * where he left them. His allowance has moved too -- five is five, whether
 * spent by hand or by plan.
 *
 * Sending the plan anyway is SAFE, because make_sub refuses what it should.
 * It is not clean: the manager gets a row of refusals in database words for
 * changes that stopped making sense half an hour ago. So the plan is read
 * again here first, in order, against the current squad and the current
 * allowance. What can still be done is sent; what cannot is reported in the
 * same list, in the same words the planner would have used.
 *
 * Order is kept. A later change that only works because an earlier one did
 * still works; a later change that depended on a dropped one is dropped in
 * its turn, and says so.
 */
export function revalidate(
  squad: Man[],
  queue: Planned[],
  subsLeft: number,
): { send: Planned[]; skipped: Outcome[] } {
  const send: Planned[] = []
  const skipped: Outcome[] = []
  const used = Math.max(0, MAX_SUBS - subsLeft)

  for (const q of queue) {
    const names = describe(squad, q)
    const verdict = mayAdd(squad, send, q.offId, q.onId, used)
    if (verdict.ok) send.push(q)
    else skipped.push({ ...q, ...names, ok: false, why: verdict.why })
  }

  return { send, skipped }
}

/** A planned change, in the words the screen shows. */
export function describe(squad: Man[], q: Planned): { off: string; on: string } {
  const name = (id: string) => squad.find((p) => p.id === id)?.name ?? 'Someone'
  return { off: name(q.offId), on: name(q.onId) }
}

/**
 * What the screen says once the whistle has gone and the plan has been tried.
 *
 * Both halves matter. A manager who planned three and got three wants one
 * line, not three; a manager who planned three and got two needs to know
 * which one failed and why, because he may still have time to do it himself.
 */
export function summarise(results: Outcome[]): string {
  const made = results.filter((r) => r.ok)
  const failed = results.filter((r) => !r.ok)
  if (results.length === 0) return ''
  if (failed.length === 0) {
    return made.length === 1
      ? `${made[0].on} is on for ${made[0].off}.`
      : `All ${made.length} changes made.`
  }
  if (made.length === 0) {
    return failed.length === 1
      ? `${failed[0].on} could not come on. ${failed[0].why ?? ''}`.trim()
      : 'None of your changes could be made.'
  }
  return `${made.length} of ${results.length} changes made.`
}
