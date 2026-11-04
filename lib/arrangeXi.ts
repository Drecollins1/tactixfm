/**
 * Tactix FM — standing the eleven in the shape the manager picked
 *
 * Ola, from his own recording: "I selected 4-5-1 during a match, but Squad &
 * Tactics still showed 4-3-3", and then, on the first draft of the fix:
 * "Don't just change the displayed formation label. Fix the underlying
 * problem where I select 4-5-1 but the engine continues using 4-3-3."
 *
 * WHY HE SAW WHAT HE SAW. The engine never played the label. teamFor builds
 * a side with `shapeFor(xi, chosen)`, which honours the chosen formation only
 * when the men already count to it and otherwise substitutes the nearest
 * shape to the eleven actually out there. Nothing moved anybody when the
 * shape changed, so the eleven kept counting to the old one. Measured across
 * the fifteen human clubs, 87 of 105 possible mid-match changes would have
 * shown a manager a shape his side was not playing.
 *
 * WHAT THIS FILE DOES. It is the step that never existed: given a formation
 * and the eleven on the pitch, it says where each man should stand. Assign
 * those slots and the eleven counts to the shape, so shapeFor returns it and
 * the engine applies that shape's multipliers. The confirmed formation, the
 * assigned positions and the engine then agree because they are the same
 * fact, not three copies of it.
 *
 * IT PROPOSES, IT DOES NOT IMPOSE (Ola's decision). Every assignment is
 * returned with what it costs, and the caller may override any of it before
 * confirming. Nothing is blocked: a shape the squad suits badly is still a
 * shape the manager may play, and he is told what he is paying for it.
 *
 * NO STATE, NO DATABASE, NO FETCHING. sim/slot-templates.ts and
 * sim/arrange-xi.ts test every rule here against the real squads without a
 * browser, which is the only way to check all seven shapes against fifteen
 * real elevens in one run.
 */

import { LINE_OF, TEMPLATES } from './lineup'
import { slotFit, onTheDay } from './engine/attributes'
import { FORMATIONS } from './engine/match-engine'
import type { Position } from './engine/types'

/** What this file needs to know about a player. */
export interface Man {
  id: string
  name: string
  /** his natural position, which is what he is judged against */
  position: string
  /** where he is standing now, if he has been moved this match */
  plays?: string | null
}

/** One man, and where the arrangement puts him. */
export interface Placing {
  id: string
  name: string
  /** his natural position */
  position: string
  /** where he stands now, before this change */
  from: string
  /** where this arrangement puts him */
  to: string
  /** has he actually been moved? */
  moved: boolean
  /** how many lines from his own position: 0 same line, 1 or 2 away */
  lineGap: number
  /** the engine's own multiplier for standing there, 1 / 0.9 / 0.75 */
  fit: number
  /** a sentence for the screen, or null when there is nothing to say */
  note: string | null
}

export interface Arrangement {
  formation: string
  placings: Placing[]
  /** only the men who move, in the order they are worth reading */
  moves: Placing[]
  /** men standing off their own line, who will give a little less */
  outOfPosition: Placing[]
}

/**
 * The eleven slots per shape live in lib/lineup.ts, beside shapeFor, which
 * now reads them too: one copy of what a formation MEANS, used both to
 * stand a side in it and to recognise the side a manager has ended up with.
 *
 * The shapes a manager may pick, in the order the screen shows them.
 */
export const ARRANGEABLE = Object.keys(TEMPLATES)

const LINE_INDEX: Record<string, number> = { GK: 0, DEF: 1, MID: 2, FWD: 3 }

const lineOf = (p: string) => LINE_OF[p] ?? 'MID'
const indexOf = (p: string) => LINE_INDEX[lineOf(p)] ?? 2

/** Where a man is standing right now: his match slot if he has one. */
export const spotOf = (m: Man) => String(m.plays ?? m.position)

/**
 * What it costs to put this man in this slot.
 *
 * The ORDER of these matters more than the numbers. His own position is
 * free. His own line is nearly free -- the engine's slotFit charges nothing
 * for it, though judgedAs will mark him against the new job's archetype, so
 * it is not quite nothing and is not treated as such. Crossing a line is a
 * real cost and crossing two is worse. Leaving him where he already stands
 * breaks ties, so an arrangement does not shuffle men for no reason.
 */
function cost(man: Man, slot: string): number {
  if (slot === 'GK' || man.position === 'GK') {
    // A keeper belongs in goal and nobody else may stand there. With two
    // keepers in the eleven one of them has to go outfield -- there is only
    // one GK slot -- so that is dear rather than forbidden, and the one
    // already in goal keeps it.
    if (man.position === 'GK' && slot === 'GK') return spotOf(man) === 'GK' ? -1 : 0
    if (slot === 'GK') return 10_000           // an outfielder in goal: never

    /**
     * A SURPLUS KEEPER (chat 92, Ola: "ensure the auto-arranger doesn't
     * unnecessarily put a goalkeeper outfield when a sensible alternative
     * exists").
     *
     * There is no alternative to SOMEBODY going outfield: two keepers,
     * one goal. The question is where, and the honest answer is that the
     * engine does not care. slotFit charges a keeper 0.5 the moment he
     * leaves his line -- `if (own === 'GK' || slot === 'GK') return 0.5`
     * -- with no further penalty for distance. Centre back and right wing
     * cost him exactly the same.
     *
     * So sending him to defence instead buys nothing for him, and costs
     * the defender he displaces: that man goes forward at 0.75, where he
     * was at 1.0. The side is worse off by the engine's own arithmetic.
     * This was tried -- a term pulling the keeper towards the back line --
     * and it is wrong, so it is not here.
     *
     * A flat, very dear figure, then: he is placed last, into whatever
     * the outfielders did not want, and the better keeper keeps the goal
     * because the one already standing in it is the only man with a
     * negative cost for it. The real answer is to substitute him, which
     * is phase 5, and the note on screen says what he costs either way.
     */
    return 5_000
  }
  const gap = Math.abs(indexOf(man.position) - indexOf(slot))
  let c: number
  if (man.position === slot) c = 0
  else if (gap === 0) c = 2
  else if (gap === 1) c = 20
  else c = 60
  // all else equal, do not move a man who is already standing there
  if (spotOf(man) === slot) c -= 1
  return c
}

/**
 * EVERY SHAPE IS ITS TEMPLATE (chat 92, Ola: "All seven formations must
 * follow their proper positional templates by default").
 *
 * This used to be true only of 4-5-1 and 4-2-3-1 -- the two that share a
 * line count and cannot be told apart any other way -- while the rest left
 * a man in whatever slot he was already standing in. The reasoning was that
 * slotFit charges nothing within a line, so moving a CAM to CM was churn.
 *
 * It is not quite nothing: judgedAs marks a man against the archetype of
 * the slot he is given, so a CAM asked to play CM is measured as a central
 * midfielder and gives up a little of what makes him a CAM. Ola has asked
 * for the templates twice and knows that cost; a 3-5-2 that reads
 * LM-CM-CM-CAM-RM is not the 3-5-2 he picked, and a shape a manager cannot
 * recognise is worth more than the fraction it saves.
 *
 * So the template is followed everywhere now, and checkArrangement asks for
 * it everywhere. Manual adjustment is how a manager puts his CAM back.
 */

/**
 * Stand this eleven in that shape.
 *
 * Two passes, because the two things being decided are different questions.
 *
 *   WHICH LINE a man stands in is what makes the formation real, so it is
 *   decided first and against the template's line counts. Crossing a line
 *   costs; staying put is free.
 *
 *   WHICH SLOT within that line is mostly cosmetic -- the engine reads the
 *   line, and slotFit charges nothing inside one -- so a man already in the
 *   right line KEEPS the slot he is standing in. Picking the shape your
 *   side is already playing therefore moves nobody, which is what a manager
 *   expects and what the first version of this got wrong: it stood a
 *   settled 4-3-3 back up in the template's slots and reported five moves.
 *
 *   The exception is the two shapes that share a line count. There the slot
 *   pattern IS the shape, so the template is followed exactly.
 *
 * Deterministic: men are sorted by id and ties broken by it, so the same
 * squad and shape always give the same proposal, which is what makes it
 * reviewable before it is confirmed.
 */
export function arrange(xi: Man[], formation: string): Arrangement {
  const slots = TEMPLATES[formation]
  if (!slots) throw new Error(`No template for formation ${formation}`)
  if (xi.length !== slots.length) {
    throw new Error(`Need ${slots.length} men to arrange ${formation}, got ${xi.length}`)
  }

  const men = [...xi].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const taken = new Array<string | null>(men.length).fill(null)

  // give every man a slot from the template, cheapest first
  const open = slots.map((s) => s)
  const left = new Set(men.map((_, i) => i))
  while (open.length > 0) {
    let bestMan = -1
    let bestSlot = -1
    let best = Number.POSITIVE_INFINITY
    for (const i of left) {
      for (let s = 0; s < open.length; s++) {
        const c = cost(men[i], open[s])
        if (c < best) { best = c; bestMan = i; bestSlot = s }
      }
    }
    taken[bestMan] = open[bestSlot]
    left.delete(bestMan)
    open.splice(bestSlot, 1)
  }

  // pairwise improvement: swap two men's slots when the pair gets cheaper
  for (let pass = 0; pass < men.length; pass++) {
    let moved = false
    for (let a = 0; a < men.length; a++) {
      for (let b = a + 1; b < men.length; b++) {
        const sa = taken[a]!
        const sb = taken[b]!
        const now = cost(men[a], sa) + cost(men[b], sb)
        const swapped = cost(men[a], sb) + cost(men[b], sa)
        if (swapped < now) { taken[a] = sb; taken[b] = sa; moved = true }
      }
    }
    if (!moved) break
  }

  const placings: Placing[] = men.map((m, i) => {
    const to = taken[i]!
    const from = spotOf(m)
    const gap = Math.abs(indexOf(m.position) - indexOf(to))
    const fit = slotFit(m.position as Position, to as Position)
    return {
      id: m.id,
      name: m.name,
      position: m.position,
      from,
      to,
      moved: from !== to,
      lineGap: gap,
      fit,
      note: noteFor(m.position, to, gap, fit),
    }
  })

  return {
    formation,
    placings,
    moves: placings.filter((p) => p.moved).sort((a, b) => b.lineGap - a.lineGap),
    outOfPosition: placings.filter((p) => p.position !== p.to),
  }
}

/**
 * What to tell the manager about one man, in his own words.
 *
 * Ola's rule is advise, never block, so these are costs and not refusals.
 * A man in his own position gets nothing: silence is the signal that there
 * is nothing to think about.
 */
function noteFor(position: string, slot: string, gap: number, fit: number): string | null {
  if (position === slot) return null
  const pct = Math.round((1 - fit) * 100)
  /**
   * A keeper outfield is its own case, and worth saying plainly: he gives
   * half of himself wherever he is put, so there is no better slot to move
   * him to -- only a substitution.
   */
  if (position === 'GK') {
    return `${slot} is not a goalkeeper's job. He gives about ${pct}% less there, `
      + 'and would anywhere outfield. Substituting him is the only real fix.'
  }
  if (gap === 0) {
    return `A ${position} playing ${slot}. Same line, so he loses nothing for the distance, `
      + 'but he is judged as a ' + slot + ' rather than a ' + position + '.'
  }
  const how = gap === 1 ? 'one line' : 'two lines'
  return `A ${position} playing ${slot}, ${how} from his own. He gives about ${pct}% less there.`
}

/** A man's rating as the engine will read it in that slot. */
export function effectiveRating(rating: number, position: string, slot: string): number {
  return Math.round(rating * slotFit(position as Position, slot as Position))
}

/**
 * Is this assignment a legal, complete arrangement of that formation?
 *
 * Ola's decision: never apply a partially invalid formation. So a
 * confirmation is checked whole -- every man placed, one keeper in goal,
 * and the lines counting to the engine's own shape for that name -- and
 * refused entirely rather than written in part.
 */
export function checkArrangement(
  xi: Man[],
  formation: string,
  assignment: Record<string, string>,
): { ok: true } | { ok: false; why: string } {
  const slots = TEMPLATES[formation]
  if (!slots) return { ok: false, why: 'That is not a formation you can play.' }

  const ids = xi.map((m) => m.id)
  const given = Object.keys(assignment)
  if (given.length !== slots.length) {
    return { ok: false, why: `A formation needs all ${slots.length} men placed.` }
  }
  for (const id of given) {
    if (!ids.includes(id)) return { ok: false, why: 'That player is not on the pitch.' }
  }
  for (const id of ids) {
    if (!(id in assignment)) return { ok: false, why: 'Every man on the pitch needs a place.' }
  }

  // every place has to be one the game knows
  for (const id of ids) {
    if (!(assignment[id] in LINE_OF)) {
      return { ok: false, why: `${assignment[id]} is not a position.` }
    }
  }

  /**
   * The slot pattern IS the shape now, for all seven, so a confirmation
   * has to be the template exactly. Without it 4-5-1 and 4-2-3-1 become
   * the same side, and the other five stop looking like what was picked.
   * A manager who wants his CAM back moves him by hand.
   */
  {
    const want = [...slots].sort()
    const got = ids.map((id) => assignment[id]).sort()
    for (let i = 0; i < want.length; i++) {
      if (want[i] !== got[i]) {
        return { ok: false, why: `Those places do not make a ${formation}.` }
      }
    }
  }

  /**
   * Exactly one man in goal, and he is a goalkeeper.
   *
   * NOT "every goalkeeper is in goal". A side may hold two keepers in its
   * eleven -- the lineup rule asks for one, not at most one -- and there is
   * only ever one GK slot, so the second has to stand somewhere outfield.
   * Demanding otherwise made the arranger produce arrangements its own
   * checker refused, which is how a club with two keepers in the test
   * project found this. The engine already charges the surplus keeper for
   * where he ends up: slotFit is 0.5 for a keeper out of goal, the harshest
   * penalty in the game, which is penalty enough.
   */
  const inGoal = xi.filter((m) => assignment[m.id] === 'GK')
  if (inGoal.length !== 1) {
    return { ok: false, why: 'Exactly one man must stand in goal.' }
  }
  if (inGoal[0].position !== 'GK') {
    return { ok: false, why: `${inGoal[0].name} is not a goalkeeper.` }
  }

  // and, as a last guard, the lines must count to the engine's own shape
  const shape = FORMATIONS[formation]?.shape
  let def = 0, mid = 0, fwd = 0
  for (const id of ids) {
    const l = lineOf(assignment[id])
    if (l === 'DEF') def++
    else if (l === 'MID') mid++
    else if (l === 'FWD') fwd++
  }
  if (!shape || def !== shape.def || mid !== shape.mid || fwd !== shape.fwd) {
    return { ok: false, why: `Those places make ${def}-${mid}-${fwd}, not ${formation}.` }
  }

  return { ok: true }
}

/**
 * The orders this arrangement writes, for this match only.
 *
 * A man standing in his own position carries no order at all, so the squad
 * page's settings come back at full time untouched -- which is the whole
 * reason mid-match changes live on the match row and not on the club.
 */
export function ordersFor(
  assignment: Record<string, string>,
  xi: Man[],
): Record<string, string | null> {
  const out: Record<string, string | null> = {}
  for (const m of xi) {
    const slot = assignment[m.id]
    out[m.id] = slot === m.position ? null : slot
  }
  return out
}

// --------------------------------------------------------------- best fit

/**
 * A man as the picker needs to weigh him: not just who he is, but what he
 * would actually give today.
 */
export interface Candidate extends Man {
  rating: number
  freshness: number
  injured: boolean
  /** true if he is a substitute, so using him costs one of the five */
  onBench: boolean
}

/** One change the arrangement needs. QUEUED, never made here. */
export interface SubPlan {
  offId: string
  offName: string
  onId: string
  onName: string
  /** the slot the man coming on is wanted in */
  slot: string
}

export interface BestFit {
  formation: string
  /** the eleven it would field, in their slots */
  assignment: Record<string, string>
  /** every man it would field, with what he gives in that slot */
  chosen: { id: string; name: string; position: string; slot: string; rating: number; effective: number; onBench: boolean }[]
  /** the changes it needs, for the queue */
  subs: SubPlan[]
  /** what the side is worth, on the day, in rating points */
  worth: number
}

/**
 * What a man is actually worth standing in that slot today.
 *
 * The engine's own reading: his rating, less what the slot costs him
 * (slotFit) and less what his legs cost him (freshnessFactor), which is
 * exactly `onTheDay`. Using anything else here would recommend sides the
 * engine then disagrees with.
 */
export function worthAt(c: Candidate, slot: string): number {
  return c.rating * onTheDay({
    position: c.position as Position,
    plays: slot as Position,
    freshness: c.freshness,
  })
}

/**
 * AUTO-PICK BEST FIT (chat 92).
 *
 * Ola: "Automatically propose the strongest suitable XI and positional
 * arrangement using the current players and eligible substitutes. Consider
 * effective ratings, natural positions, positional penalties and fitness."
 *
 * So it picks from the pitch AND the bench, and it may want changes. It
 * does NOT make them: the substitutions come back as a plan, for the queue
 * that already exists, because a substitution a manager did not ask for is
 * the one thing this must never spend. `subsLeft` caps how many it may
 * propose and an injured man is never proposed at all.
 *
 * Deterministic: candidates are sorted by id, every tie breaks on id, and
 * the improvement passes only move on a strict gain. The same squad and
 * shape give the same answer every time, which is what makes a proposal
 * something a manager can learn to trust.
 */
export function bestFit(
  pitch: Candidate[],
  bench: Candidate[],
  formation: string,
  subsLeft = 0,
): BestFit {
  const slots = TEMPLATES[formation]
  if (!slots) throw new Error(`No template for formation ${formation}`)

  const eligible = [...pitch, ...bench.filter((b) => !b.injured)]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const onPitch = new Set(pitch.map((p) => p.id))
  const byId = new Map(eligible.map((c) => [c.id, c]))

  /**
   * The assignment is solved, not searched for.
   *
   * It was greedy-by-slot with swap-and-replace passes afterwards, and on
   * the fifteen real squads that left rating on the table in 8 of 105
   * cases -- up to 9 points -- because a greedy start can sit in a local
   * optimum that no single swap escapes. A manager told this is the best
   * side available deserves it to be true, so it is a maximum-weight
   * assignment now, which cannot be beaten.
   *
   * THE CAP is handled by charging the bench. Every substitute carries a
   * toll on top of his cost; raise the toll and fewer are worth picking.
   * The search below raises it until no more than `subsLeft` are chosen,
   * which gives the best side reachable within the changes allowed.
   */
  /**
   * A HAIR'S WEIGHT TOWARDS A MAN'S OWN POSITION (chat 95, from Ola's
   * recording of Da Newbreed v Ibadan Athletic).
   *
   * The 4-4-2 it proposed stood F. Okafor -- a right back -- at centre back
   * and gave right back to K. Okonkwo, a CAM. That is not a worse side by
   * this function's own arithmetic, and that is precisely the problem:
   * slotFit returns exactly 1 for ANY move inside a line, so Okafor at RB
   * and Okafor at CB are worth the identical number and the solver had no
   * reason to prefer either. It broke the tie on player id.
   *
   * 1e-6 of a rating point is far below any real difference between two
   * arrangements -- worth is rating x slotFit x freshness, and two genuinely
   * different sides differ by whole points -- so this can only ever decide a
   * tie. And it is not trusted to: the result is checked against the
   * untouched optimum below and thrown away if it is worth even slightly
   * less. Ola's rule, and the right one: do not weaken the eleven to make
   * the team sheet read better.
   */
  const TIE = 1e-6

  const solve = (toll: number, natural = false): (string | null)[] => {
    const BIG = 1e7
    const cost = slots.map((slot) => eligible.map((c) => {
      /**
       * NOBODY BUT A KEEPER IN GOAL -- and that is the only forbidden
       * thing. A SURPLUS keeper standing outfield is legal and merely
       * dear: slotFit already charges him 0.5 for it. Treating that as
       * forbidden too was a real fault, because the toll below could
       * then never outweigh it, so a side with two keepers kept reaching
       * the bench however few substitutions it had left. The two-keeper
       * case in sim/best-fit.ts is what caught it.
       */
      if (slot === 'GK' && c.position !== 'GK') return BIG
      return -worthAt(c, slot) + (onPitch.has(c.id) ? 0 : toll)
        - (natural && c.position === slot ? TIE : 0)
    }))
    const pick = assign(cost)
    return pick.map((ci) => (ci >= 0 ? eligible[ci].id : null))
  }

  const benchIn = (t: (string | null)[]) =>
    t.filter((id) => id && !onPitch.has(id)).length

  let toll = 0
  let take = solve(0)
  if (benchIn(take) > subsLeft) {
    // the cheapest toll that fits: doubling up from a point, then bisecting
    let lo = 0
    let hi = 1
    while (benchIn(solve(hi)) > subsLeft && hi < 1e6) hi *= 2
    for (let k = 0; k < 40; k++) {
      const mid = (lo + hi) / 2
      if (benchIn(solve(mid)) > subsLeft) lo = mid
      else hi = mid
    }
    toll = hi
    take = solve(hi)
  }

  /**
   * THE TIE-BREAK IS PROPOSED, THEN PROVED.
   *
   * The same problem is solved again with the hair's weight above, and the
   * answer is only kept if it is worth what the untouched optimum is worth,
   * by worthAt alone -- the tie-break's own thumb is not on this scale --
   * and if it needs no more substitutes than the first answer did. So the
   * side can never be weakened, and the cap can never be exceeded, to put a
   * man in his own shirt. If anything at all is given up, the original
   * stands.
   */
  const worthOf = (t: (string | null)[]) =>
    t.reduce((sum, id, i) => sum + (id ? worthAt(byId.get(id)!, slots[i]) : 0), 0)
  const kinder = solve(toll, true)
  if (worthOf(kinder) >= worthOf(take) - 1e-9 && benchIn(kinder) <= Math.max(subsLeft, benchIn(take))) {
    take = kinder
  }
  const assignment: Record<string, string> = {}
  const chosen: BestFit['chosen'] = []
  take.forEach((id, i) => {
    if (!id) return
    const c = byId.get(id)!
    assignment[id] = slots[i]
    chosen.push({
      id: c.id,
      name: c.name,
      position: c.position,
      slot: slots[i],
      rating: c.rating,
      effective: effectiveRating(c.rating, c.position, slots[i]),
      onBench: !onPitch.has(c.id),
    })
  })

  /**
   * Who makes way. The men coming on are paired with the men dropped, line
   * for line where that is possible, so a manager reading the list sees a
   * midfielder replacing a midfielder rather than an arbitrary pairing.
   */
  const comingOn = chosen.filter((c) => c.onBench)
  const dropped = pitch
    .filter((p) => !take.includes(p.id))
    .sort((a, b) => (a.id < b.id ? -1 : 1))
  const subs: SubPlan[] = []
  const spare = [...dropped]
  for (const on of comingOn) {
    const sameLine = spare.findIndex((d) => lineOf(spotOf(d)) === lineOf(on.slot))
    const at = sameLine >= 0 ? sameLine : 0
    const off = spare.splice(at, 1)[0]
    if (!off) break
    subs.push({
      offId: off.id, offName: off.name, onId: on.id, onName: on.name, slot: on.slot,
    })
  }

  return { formation, assignment, chosen, subs, worth: Math.round(worthOf(take)) }
}

/**
 * Maximum-weight assignment: which candidate stands in which slot, so that
 * the side is worth as much as possible and no other arrangement beats it.
 *
 * The Hungarian method on a dense cost matrix, rows = slots, columns =
 * candidates, written out because eleven against twenty is small and being
 * provably right is the whole point of using it. Returns, for each row, the
 * column it took, or -1.
 *
 * sim/best-fit-diagnose.ts solves the same problem independently and
 * compares the two, so a mistake here does not pass quietly.
 */
function assign(cost: number[][]): number[] {
  const n = cost.length
  const m = cost[0]?.length ?? 0
  if (n === 0 || m === 0) return new Array(n).fill(-1)
  const INF = Number.POSITIVE_INFINITY
  const u = new Array(n + 1).fill(0)
  const v = new Array(m + 1).fill(0)
  const p = new Array(m + 1).fill(0)
  const way = new Array(m + 1).fill(0)

  for (let i = 1; i <= n; i++) {
    p[0] = i
    let j0 = 0
    const minv = new Array(m + 1).fill(INF)
    const done = new Array(m + 1).fill(false)
    do {
      done[j0] = true
      const i0 = p[j0]
      let delta = INF
      let j1 = 0
      for (let j = 1; j <= m; j++) {
        if (done[j]) continue
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j]
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0 }
        if (minv[j] < delta) { delta = minv[j]; j1 = j }
      }
      for (let j = 0; j <= m; j++) {
        if (done[j]) { u[p[j]] += delta; v[j] -= delta }
        else minv[j] -= delta
      }
      j0 = j1
    } while (p[j0] !== 0)
    do {
      const j1 = way[j0]
      p[j0] = p[j1]
      j0 = j1
    } while (j0)
  }

  const out: number[] = new Array(n).fill(-1)
  for (let j = 1; j <= m; j++) if (p[j] > 0) out[p[j] - 1] = j - 1
  return out
}
