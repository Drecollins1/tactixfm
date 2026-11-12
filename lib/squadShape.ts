/**
 * Tactix FM — putting an eleven into a shape.
 *
 * The arithmetic behind Squad & Tactics, kept out of the page so the page,
 * the server route and the tests all read the same one. Nothing here
 * touches the database and nothing here decides anything the engine
 * decides: the line a position belongs to comes from lineup.ts and the cost
 * of playing out of position comes from the engine's own slotFit.
 *
 * WHAT `plays` ACTUALLY DOES IN A MATCH. Three things, and only three:
 *
 *   1. slotFit(position, plays), through onTheDay -- the multiplier on what
 *      a man contributes. It prices a change of LINE and nothing else.
 *   2. at(p) = plays ?? position, in match-engine, which decides whether he
 *      is counted among the GK, DEF, MID or ATK of the side (avgRating and
 *      teamQuality both filter on it).
 *   3. shapeFor(), which counts those lines to say what shape is played,
 *      and so which FORMATIONS modifier the side gets.
 *
 * All three read only the LINE. His archetype comes from his own `position`
 * (qualityNorm takes position, not plays) and his profile was fixed when he
 * was generated. WIDE_DEF, WIDE_MID and WIDE_ATK are declared in
 * attributes.ts but the match engine never looks at them -- profilesFor() is
 * called by the player generator alone.
 *
 * So wide against central, and left against right, are worth exactly
 * nothing in a match. They are drawn because a manager thinks in them, and
 * sim/squad-shape.ts plays the same seeded matches both ways to prove the
 * scorelines are identical. Nothing here adds a penalty the engine does not
 * already charge.
 *
 * THE THREE THINGS THIS FILE SEPARATES, which it used to run together:
 *
 *   `want`     what each man PLAYS. The truth. It is what gets saved, and
 *              nothing but a manager's own choice ever changes it.
 *   slots      where a man STANDS on the drawing. Geometry. Changing the
 *              drawing never changes what anyone plays.
 *   baseline   the arrangement a manager has actually asked for. Picking a
 *              formation is worked out from THIS, never from the last
 *              automatic answer, so cycling through shapes and back cannot
 *              drift.
 */

import { LINE_OF } from './lineup'
import { slotFit } from './engine/attributes'
import type { Position } from './engine/types'

export type Shape = { def: number; mid: number; fwd: number }
export type Slot = { pos: string; x: number; y: number }

export interface Man {
  id: string
  name: string
  position: string
  overall_rating: number
}

/** Who plays where: player id -> the position he plays. */
export type Want = Map<string, string>

/** 0 keeper, 1 defence, 2 midfield, 3 attack — the engine's own lines. */
export function lineOf(pos: string): 0 | 1 | 2 | 3 {
  const l = LINE_OF[pos]
  return l === 'GK' ? 0 : l === 'DEF' ? 1 : l === 'FWD' ? 3 : 2
}

/** What a man plays, with his own position as the default. */
export function wantOf(man: Man, want: Want): string {
  return want.get(man.id) ?? man.position
}

/**
 * What a man is worth where he plays, from the engine and nowhere else.
 * 1.00 in his own line, 0.90 one line away, 0.75 two, 0.50 across the
 * goalkeeper.
 */
export function fitOf(own: string, plays: string): number {
  return slotFit(own as Position, plays as Position)
}

/** What a save stores for him: null when he plays his own position. */
export function playsValue(own: string, plays: string): string | null {
  return plays === own ? null : plays
}

/** In his own line but not his own position: free, but worth saying. */
export function reshuffled(own: string, plays: string): boolean {
  return plays !== own && lineOf(own) === lineOf(plays)
}

const LEFT = new Set(['LB', 'LWB', 'LM', 'LW'])
const RIGHT = new Set(['RB', 'RWB', 'RM', 'RW'])
const wide = (p: string) => LEFT.has(p) || RIGHT.has(p)
const side = (p: string) => (LEFT.has(p) ? -1 : RIGHT.has(p) ? 1 : 0)

// ---------------------------------------------------------------- the pitch

const FIVE = [10, 30, 50, 70, 90]
function across(n: number): number[] {
  if (n <= 1) return [50]
  if (n === 2) return [35, 65]
  if (n === 3) return [22, 50, 78]
  if (n === 4) return [14, 38, 62, 86]
  return FIVE
}
function defLine(n: number): string[] {
  if (n <= 3) return Array(n).fill('CB')
  if (n === 4) return ['LB', 'CB', 'CB', 'RB']
  return ['LWB', 'CB', 'CB', 'CB', 'RWB']
}
function midLine(n: number): string[] {
  if (n <= 3) return Array(n).fill('CM')
  if (n === 4) return ['LM', 'CM', 'CM', 'RM']
  // flat, which is what makes it a 4-5-1 and not a 4-2-3-1
  return ['LM', 'CM', 'CM', 'CM', 'RM']
}
function fwdLine(n: number): string[] {
  if (n <= 1) return ['ST']
  if (n === 2) return ['ST', 'ST']
  return ['LW', 'ST', 'RW']
}

/**
 * The slots of a shape, from the game's own def/mid/fwd counts.
 *
 * Written out by hand this was wrong twice: it missed 4-5-1 and 5-4-1,
 * which the game has and managers field, and it invented 3-4-3, which the
 * game does not have. The counts come from FORMATIONS in the engine, so a
 * shape added there appears here without being retyped.
 */
export function slotsFor(name: string, shape: Shape): Slot[] {
  const slots: Slot[] = []
  const bands = bandsFor(name, shape)

  /**
   * The rows are spread evenly down the pitch, top to bottom.
   *
   * They used to sit at fixed percentages -- 16, 46, 70, 88 -- chosen by
   * eye for a 3-5-2 and then used for everything. A man is not a badge
   * though: he is a badge with a name, a position and a stamina bar hanging
   * under it, about 60px of him below the badge's centre and 22 above. At
   * those percentages a 4-2-3-1's five rows stood 56px apart in places, so
   * the midfielders' labels sat on top of the centre-backs' badges, and the
   * keeper's name fell off the bottom of the pitch entirely (Ola, chat 61,
   * with screenshots from an iPhone and an Android).
   *
   * Even spacing between TOP and BOTTOM gives every shape room for the
   * whole block, and the page makes the pitch taller when a shape has five
   * rows rather than four. BOTTOM keeps the keeper's own label inside the
   * pitch instead of clipped by it.
   */
  /**
   * Measured, not guessed: a man's block is 89px tall from the top of his
   * badge on a phone -- badge, name, position, stamina bar. Rows therefore
   * need about 95px between badge centres, and the last row needs 71px of
   * pitch below its centre or the keeper's name is clipped by the edge.
   *
   * Those two demands are what set the pitch heights the page uses (392px
   * for four rows, 480px for five): the numbers below put the rows inside
   * them with room to spare, and sim/squad-layout.ts checks the arithmetic
   * without a browser.
   */
  const { top: TOP, bottom: BOTTOM } = bands.length >= 5
    ? { top: 5.5, bottom: 85 }
    : { top: 7, bottom: 81 }
  const step = bands.length > 1 ? (BOTTOM - TOP) / (bands.length - 1) : 0

  bands.forEach((row, i) => {
    const y = TOP + step * i
    const xs = across(row.length)
    row.forEach((pos, j) => slots.push({ pos, x: xs[j], y }))
  })

  // the goalkeeper first, as every other reader of this list expects
  return slots.sort((p, q) => (p.pos === 'GK' ? -1 : q.pos === 'GK' ? 1 : 0))
}

/**
 * The rows of a shape, from the forwards down to the goalkeeper. Separated
 * out so the page can ask how many there are and give a five-row shape a
 * taller pitch.
 */
export function bandsFor(name: string, shape: Shape): string[][] {
  const bands: string[][] = [fwdLine(shape.fwd)]

  // 4-2-3-1 is the one shape whose midfield stands in two bands; every
  // other five is flat, which is what makes it a 4-5-1 and not this
  if (name === '4-2-3-1' && shape.mid === 5) {
    bands.push(['LM', 'CAM', 'RM'], ['CDM', 'CDM'])
  } else {
    bands.push(midLine(shape.mid))
  }

  bands.push(defLine(shape.def), ['GK'])
  return bands
}

// ------------------------------------------------------- assignment, exactly

/**
 * The best one-to-one matching of men to places, worked out over all of
 * them at once.
 *
 * One man at a time, taken in rating order, put a centre-back on the left
 * wing: by his turn two midfielders had filled the full-back slots and the
 * only places left were two lines from home. Best remaining pair each round
 * fixed that case and was still short of the best on four of the forty-nine
 * changes of shape -- greedy matching always can be. Ten men over ten places
 * is 1,024 states, so this does it exactly, and the test brute-forces the
 * answer to check.
 *
 * `score` must rank its terms so that no number of low ones can outweigh a
 * single high one; the callers below leave two orders of magnitude of room.
 */
function assign<M, S>(men: M[], places: S[], score: (m: M, s: S) => number): (number | null)[] {
  const n = men.length
  const k = places.length
  if (n === 0 || k === 0) return men.map(() => null)

  const full = 1 << k
  const best: Float64Array[] = []
  const take: Int16Array[] = []
  for (let i = 0; i <= n; i++) {
    best.push(new Float64Array(full).fill(-Infinity))
    take.push(new Int16Array(full).fill(-1))
  }
  best[n].fill(0)

  for (let i = n - 1; i >= 0; i--) {
    for (let mask = 0; mask < full; mask++) {
      // Every man takes a place while one is free. Letting him be skipped
      // when his best pairing scored zero is what left a side of ten on the
      // pitch: a man no place suited at all was simply dropped.
      let bestV = -Infinity
      let bestJ = -1
      for (let j = 0; j < k; j++) {
        if (mask & (1 << j)) continue
        const v = score(men[i], places[j]) + best[i + 1][mask | (1 << j)]
        if (v > bestV) { bestV = v; bestJ = j }
      }
      if (bestJ < 0) bestV = best[i + 1][mask] // nowhere left to stand
      best[i][mask] = bestV
      take[i][mask] = bestJ
    }
  }

  const out: (number | null)[] = []
  let mask = 0
  for (let i = 0; i < n; i++) {
    const j = take[i][mask]
    if (j < 0) { out.push(null); continue }
    mask |= 1 << j
    out.push(j)
  }
  return out
}

/** Better men first, and the same order every time. */
function byStrength(a: Man, b: Man): number {
  const d = (b.overall_rating ?? 0) - (a.overall_rating ?? 0)
  return d !== 0 ? d : a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

// -------------------------------------------------------------- the drawing

export interface Placed {
  player: Man
  /** the position he plays -- his tag, and what a save would store */
  plays: string
  slot: Slot
  index: number
}

/**
 * WHERE EACH MAN STANDS: player id -> which place in `slots` he occupies.
 *
 * The third thing, and the one this file was missing. `want` says what a
 * man PLAYS and the slots say what the places ARE, but until now nothing
 * said which man was in which place -- it was worked out afresh from
 * `want` every time the pitch was drawn.
 *
 * That is why swapping two centre-backs did nothing (Ola, 9 November, with
 * a recording). The swap exchanged what the two men play; both play CB; so
 * it exchanged CB for CB, and the drawing, being a function of `want`,
 * came back identical. Two strikers, two full-backs and any other pair of
 * the same position were all the same button that did nothing.
 *
 * An arrangement is ALL OR NOTHING. It is obeyed only when it is a
 * complete one-to-one answer for exactly these men in exactly these
 * places; anything else -- a man sold, a side changed by another route, a
 * row stored before this existed, a shape with different places -- falls
 * back to working the drawing out, which is what it always did. There is
 * no half-obeyed arrangement to reason about.
 */
export type Spots = Map<string, number>

/** The arrangement a drawing actually made, which is what a swap starts from. */
export function spotsOf(placed: Placed[]): Spots {
  return new Map(placed.map((p) => [p.player.id, p.index]))
}

/**
 * Exchange two men's places. Nobody else is touched, which is the whole
 * point: "only the selected players move".
 */
export function swapSpots(spots: Spots, a: string, b: string): Spots {
  const out: Spots = new Map(spots)
  const at = spots.get(a)
  const bt = spots.get(b)
  if (at === undefined || bt === undefined) return out
  out.set(a, bt)
  out.set(b, at)
  return out
}

/**
 * Is this arrangement one the pitch can actually be drawn from?
 *
 * Every man placed, no two men in one place, every place real, and the
 * goalkeeper's place belonging to the man who plays in goal and to nobody
 * else. Anything short of that is not repaired, it is ignored.
 */
export function validSpots(
  xi: Man[], want: Want, slots: Slot[], spots: Spots | null | undefined,
): boolean {
  if (!spots || spots.size === 0) return false
  const taken = new Set<number>()
  for (const m of xi) {
    const at = spots.get(m.id)
    if (at === undefined || !Number.isInteger(at) || at < 0 || at >= slots.length) return false
    if (taken.has(at)) return false
    taken.add(at)
  }
  const gkSlot = slots.findIndex((s) => s.pos === 'GK')
  if (gkSlot < 0) return true
  const inGoal = xi.find((m) => spots.get(m.id) === gkSlot)
  const keeper = xi.find((m) => wantOf(m, want) === 'GK')
  // a side with no keeper at all is a different problem, and not this
  // function's to object to -- but if there is one, the goal is his
  if (keeper && inGoal !== keeper) return false
  if (!keeper && inGoal && wantOf(inGoal, want) !== 'GK') return false
  return true
}

/**
 * Put the eleven on the pitch WITHOUT changing what any of them plays.
 *
 * This is drawing, not team selection. A man stands in a place in his own
 * line, as near as possible to the place his own position belongs in, and
 * his tag still reads what he actually plays. When his line holds more men
 * than the chosen shape has places for -- which happens the moment a saved
 * side does not match its saved formation -- he stands in a spare place
 * somewhere else and his tag STILL reads what he plays, because moving the
 * drawing must never quietly move the man (Ola, chat 49: opening the page
 * must preserve the exact saved XI and positions).
 *
 * `spots` is the manager's own arrangement, where he has made one. It is
 * obeyed exactly when it is usable and ignored entirely when it is not;
 * see validSpots above.
 */
export function placeOnPitch(
  xi: Man[], want: Want, slots: Slot[], spots: Spots | null = null,
): Placed[] {
  if (validSpots(xi, want, slots, spots)) {
    return xi
      .map((m) => {
        const index = (spots as Spots).get(m.id) as number
        return { player: m, plays: wantOf(m, want), slot: slots[index], index }
      })
      .sort((a, b) => a.index - b.index)
  }

  const placed: Placed[] = []
  const used = new Set<number>()

  const gkSlot = slots.findIndex((s) => s.pos === 'GK')
  const keeper = xi.find((p) => wantOf(p, want) === 'GK') ?? xi.find((p) => p.position === 'GK')
  if (keeper && gkSlot >= 0) {
    used.add(gkSlot)
    placed.push({ player: keeper, plays: wantOf(keeper, want), slot: slots[gkSlot], index: gkSlot })
  }

  const men = xi.filter((p) => p !== keeper).sort(byStrength)
  // the keeper's place is open to nobody else -- unless there is no keeper,
  // in which case leaving it shut would drop a man off the pitch entirely
  const open = slots
    .map((slot, index) => ({ slot, index }))
    .filter((s) => !used.has(s.index) && (keeper ? s.slot.pos !== 'GK' : true))

  const score = (m: Man, s: { slot: Slot }) => {
    const plays = wantOf(m, want)
    return (
      (lineOf(plays) === lineOf(s.slot.pos) ? 1e8 : 0) +
      (plays === s.slot.pos ? 1e5 : 0) +
      (wide(plays) === wide(s.slot.pos) ? 1e3 : 0) +
      (side(plays) === side(s.slot.pos) ? 1e1 : 0)
    )
  }

  const picks = assign(men, open, score)
  men.forEach((m, i) => {
    const j = picks[i]
    if (j === null) return
    const spot = open[j]
    placed.push({ player: m, plays: wantOf(m, want), slot: spot.slot, index: spot.index })
  })

  placed.sort((a, b) => a.index - b.index)
  return placed
}

// ------------------------------------------------------------- the reshaping

export interface Move { id: string; name: string; from: string; to: string }

/**
 * Work out what the eleven should play in a chosen shape.
 *
 * This is the only function that changes what a man plays without being
 * told to by a manager, and it changes as little as it can: everyone whose
 * LINE still has room keeps the position he was playing, whatever it is --
 * a holding midfielder stays a holding midfielder in a shape whose
 * midfield slots are all marked CM. Only the men a line has no room for are
 * moved, and they are told.
 *
 * It takes the BASELINE, not whatever is on screen. Picking 4-3-3 and then
 * 3-5-2 again works the second shape out from the manager's own
 * arrangement, so it lands exactly where it started instead of compounding
 * an automatic answer with another one (Ola, chat 49).
 */
export function reshape(xi: Man[], baseline: Want, slots: Slot[]): { want: Want; moved: Move[] } {
  const want: Want = new Map()
  const moved: Move[] = []

  const keeper = xi.find((p) => wantOf(p, baseline) === 'GK') ?? xi.find((p) => p.position === 'GK')
  if (keeper) want.set(keeper.id, 'GK')

  const outfield = xi.filter((p) => p !== keeper).sort(byStrength)
  const openSlots = slots.map((slot, index) => ({ slot, index })).filter((s) => s.slot.pos !== 'GK')

  const displaced: Man[] = []
  const free = new Set(openSlots.map((s) => s.index))

  // a line at a time: everyone it has room for keeps what he plays
  for (const line of [1, 2, 3] as const) {
    const here = outfield.filter((p) => lineOf(wantOf(p, baseline)) === line)
    const places = openSlots.filter((s) => lineOf(s.slot.pos) === line)
    const keep = here.slice(0, places.length)
    for (const p of here.slice(places.length)) displaced.push(p)

    // which of this line's places the men who stay take, so the rest are
    // known to be free for whoever had to move
    const picks = assign(
      keep,
      places,
      (m, s) => {
        const plays = wantOf(m, baseline)
        return (
          (plays === s.slot.pos ? 1e5 : 0) +
          (wide(plays) === wide(s.slot.pos) ? 1e3 : 0) +
          (side(plays) === side(s.slot.pos) ? 1e1 : 0)
        )
      },
    )
    keep.forEach((m, i) => {
      want.set(m.id, wantOf(m, baseline))
      const j = picks[i]
      if (j !== null) free.delete(places[j].index)
    })
  }

  // whoever a line had no room for fills what is left, as near home as the
  // engine's own slotFit can put him
  const spare = openSlots.filter((s) => free.has(s.index))
  const order = [...displaced].sort(byStrength)
  const picks = assign(
    order,
    spare,
    (m, s) => fitOf(m.position, s.slot.pos) * 1e6 +
      (m.position === s.slot.pos ? 1e3 : 0) +
      (wide(m.position) === wide(s.slot.pos) ? 1e1 : 0),
  )
  order.forEach((m, i) => {
    const j = picks[i]
    const was = wantOf(m, baseline)
    if (j === null) { want.set(m.id, was); return }
    const now = spare[j].slot.pos
    want.set(m.id, now)
    if (now !== was) moved.push({ id: m.id, name: m.name, from: was, to: now })
  })

  return { want, moved }
}

// ------------------------------------------------------------------ the diff

export interface Lineup {
  formation: string
  tactic: string
  xi: string[]
  /** the substitutes, who can come on; everyone else is a reserve */
  bench: string[]
  /** player id -> what a save would store, null when it is his own position */
  plays: Record<string, string | null>
  /** player id -> the place on the pitch he stands in */
  spots: Record<string, number>
}

export type Change =
  | { kind: 'formation'; to: string }
  | { kind: 'tactic'; to: string }
  | { kind: 'sub'; onId: string; offId: string }
  | { kind: 'moved'; id: string; from: string | null; to: string | null }
  | { kind: 'bench'; onId: string; offId: string }
  /** men who changed places without changing what they play */
  | { kind: 'stand'; ids: string[] }

/**
 * What a save would actually change, by comparing two states rather than
 * counting taps. Counting taps said "2 changes" after a manager swapped two
 * men and swapped them straight back; this says nothing to save, because
 * there is nothing to save.
 *
 * A substitution is one change, not a man out and a man in.
 */
export function diffLineup(saved: Lineup, now: Lineup): Change[] {
  const out: Change[] = []
  if (now.formation !== saved.formation) out.push({ kind: 'formation', to: now.formation })
  if (now.tactic !== saved.tactic) out.push({ kind: 'tactic', to: now.tactic })

  const inNow = new Set(now.xi)
  const dropped = saved.xi.filter((id) => !inNow.has(id))
  const added = now.xi.filter((id) => !saved.xi.includes(id))
  dropped.forEach((offId, i) => {
    const onId = added[i]
    if (onId) out.push({ kind: 'sub', onId, offId })
  })

  for (const id of now.xi) {
    if (!saved.xi.includes(id)) continue
    const before = saved.plays[id] ?? null
    const after = now.plays[id] ?? null
    if (before !== after) out.push({ kind: 'moved', id, from: before, to: after })
  }

  /**
   * Who changed places between the substitutes and the reserves. Men
   * already counted in a substitution are left out of it: one of them
   * leaving the bench is part of coming on, not a separate decision.
   */
  const inSub = new Set([...dropped, ...added])
  const benchWas = saved.bench.filter((id) => !inSub.has(id))
  const benchNow = now.bench.filter((id) => !inSub.has(id))
  const off = benchWas.filter((id) => !benchNow.includes(id))
  const on = benchNow.filter((id) => !benchWas.includes(id))
  /**
   * WHO SIMPLY CHANGED PLACES. Two centre-backs trading sides change
   * nothing a save used to store, so without this Save would be greyed
   * out and the arrangement would die with the page.
   *
   * Only when the shape is the same. Picking a new formation rearranges
   * the whole side by design, and listing all eleven under a change the
   * manager can already read as "Formation to 3-5-2" is noise, not news.
   *
   * Men already named in another change are left out for the same reason.
   * A substitute standing where the man he replaced stood is part of the
   * substitution; a centre-back sent up front has already been told "to
   * striker", and "and he also changed places" is the same decision
   * counted twice -- which is how swapping a defender with a forward came
   * out as three changes when a manager had made one.
   */
  if (now.formation === saved.formation) {
    const named = new Set([
      ...inSub,
      ...out.flatMap((c) => (c.kind === 'moved' ? [c.id] : [])),
    ])
    const stood = now.xi.filter(
      (id) => saved.xi.includes(id) && !named.has(id)
        && (saved.spots?.[id] ?? -1) !== (now.spots?.[id] ?? -1),
    )
    if (stood.length > 0) out.push({ kind: 'stand', ids: stood })
  }

  off.forEach((offId, i) => {
    const onId = on[i]
    if (onId) out.push({ kind: 'bench', onId, offId })
  })

  return out
}

// ------------------------------------------------------- picking a side

export interface Candidate extends Man {
  injured_for?: number | null
  /** league matches he must still miss. He may be picked -- he may play a
   *  friendly (chat 95) -- but only where nobody eligible can fill the place */
  ban_matches?: number | null
}

/**
 * SUSPENDED: PICKABLE, BUT LAST (chat 95, approved by Ola).
 *
 * 094 left him out of both lists, because set_lineup refused any side
 * containing him and an Auto-pick that chose him would have handed the
 * manager an eleven he could not save. 095 took that refusal out: a league
 * suspension keeps him out of LEAGUE matches, and he may play a friendly.
 *
 * So he can be saved now, and the question is only whether Auto-pick should
 * reach for him. It cannot know which kind of match is next -- it has a
 * squad and a shape, not a fixture -- and league matches are nearly all of
 * the football. Picked into a league eleven he would be taken out again by
 * the pre-kickoff cover, which is a side the manager did not choose. Left
 * out of a friendly he is one man short of the best available side, and the
 * manager can put him in by hand, which is exactly what the policy now
 * allows.
 *
 * So: eligible men first, every time, and a suspended man only where
 * nobody else can fill the place. An injured man is still never in the
 * eleven -- he cannot play football of any kind -- but may sit on the
 * bench, behind a suspended man, because the ban will be served before the
 * injury heals as often as not.
 */
const suspended = (p: Candidate) => (p.ban_matches ?? 0) > 0

/**
 * The strongest available eleven for a shape.
 *
 * This is SELECTION, which is a different job from choosing a formation:
 * reshape() rearranges the men already in the side, while this one picks
 * who is in it. The rule is the game's own, as bestXI in sim/harness.ts
 * and the old fitTo() both had it -- the best men of each line, as many as
 * the shape calls for -- with two things fitTo() added and the simulator
 * does not need: an injured man is never picked, and if a line is short of
 * bodies the places left are filled with the best men still available,
 * whatever their position, rather than refusing the shape (chat 42, Ola:
 * "STOP forcing formation down their throat").
 *
 * Ties break by id so the same squad always gives the same eleven.
 */
export function bestEleven(squad: Candidate[], shape: Shape): string[] {
  const able = squad.filter((p) => (p.injured_for ?? 0) === 0)
  /* eligible men first and suspended men after them, so the order below is
     unchanged whenever there are eleven eligible men to pick (chat 95) */
  const fit = [
    ...able.filter((p) => !suspended(p)).sort(byStrength),
    ...able.filter((p) => suspended(p)).sort(byStrength),
  ]
  const want: [0 | 1 | 2 | 3, number][] = [[0, 1], [1, shape.def], [2, shape.mid], [3, shape.fwd]]

  const picked: Candidate[] = []
  const taken = new Set<string>()
  for (const [line, count] of want) {
    for (const p of fit) {
      if (picked.filter((x) => lineOf(x.position) === line).length >= count) break
      if (taken.has(p.id) || lineOf(p.position) !== line) continue
      picked.push(p)
      taken.add(p.id)
    }
  }

  // a line short of bodies is filled by whoever is left, best first
  for (const p of fit) {
    if (picked.length >= 11) break
    if (taken.has(p.id)) continue
    picked.push(p)
    taken.add(p.id)
  }

  return picked.slice(0, 11).map((p) => p.id)
}

/**
 * The substitutes, by the server's own rule: the best of the rest, a fit
 * man always before an injured one (chat 42, Ola: "I am moving injured A.
 * Diallo to reserves but he is coming back to substitute").
 */
export function bestBench(rest: Candidate[], size = 7): string[] {
  const fit = rest.filter((p) => (p.injured_for ?? 0) === 0 && !suspended(p)).sort(byStrength)
  /* he may play a friendly, so he is a substitute ahead of an injured man
     and behind every eligible one (chat 95) */
  const out = rest.filter((p) => (p.injured_for ?? 0) === 0 && suspended(p)).sort(byStrength)
  const hurt = rest.filter((p) => (p.injured_for ?? 0) > 0).sort(byStrength)
  const bench = [...fit, ...out, ...hurt].slice(0, size)

  /**
   * One place is always a fit goalkeeper's, where the squad has one to
   * spare. The server refuses a bench without one (chat 42, after Opefc's
   * starting keeper was hurt two minutes before kickoff and he had nobody
   * to bring on), so a side picked automatically has to honour that rule
   * or the manager is handed an eleven he cannot save.
   */
  const keeper = (p: Candidate) => p.position === 'GK' && (p.injured_for ?? 0) === 0
  if (bench.length > 0 && !bench.some(keeper)) {
    const spare = fit.find(keeper)
    if (spare) bench.splice(bench.length - 1, 1, spare)
  }

  return bench.map((p) => p.id)
}

/**
 * What the server should write when a manager saves a set of positions.
 *
 * Pure, so the rule can be tested without a database and so the page and
 * the route cannot drift apart. A man is stored as null in his own
 * position, which is what every other reader of the column expects; a
 * position nobody sent is left exactly as it was.
 */
export function positionWrites(
  xi: { id: string; position: string; plays?: string | null }[],
  requested: { playerId: string; plays: string | null }[],
): { writes: { id: string; plays: string | null }[] } | { error: string } {
  const byId = new Map(xi.map((p) => [p.id, p]))
  const writes: { id: string; plays: string | null }[] = []
  const seen = new Set<string>()

  for (const r of requested) {
    const man = byId.get(r.playerId)
    if (!man) return { error: 'One of those players is not in your Starting XI.' }
    if (seen.has(r.playerId)) return { error: 'A player was given two positions.' }
    seen.add(r.playerId)

    const asked = r.plays === null || r.plays === '' ? man.position : String(r.plays)
    if (!(asked in LINE_OF)) return { error: 'That is not a position.' }
    if ((asked === 'GK') !== (man.position === 'GK')) {
      return {
        error: man.position === 'GK'
          ? 'A goalkeeper stays in goal.'
          : 'Only a goalkeeper can play in goal.',
      }
    }

    const next = playsValue(man.position, asked)
    if (next !== (man.plays ?? null)) writes.push({ id: man.id, plays: next })
  }

  return { writes }
}

/**
 * The lineup a `want` describes, in the form a save and a diff both use.
 *
 * `spots` is where the men stand. It is given as the arrangement the page
 * is holding rather than recomputed here, so that the diff compares the
 * drawing a manager is looking at with the drawing he last saved.
 */
export function lineupOf(
  xi: Man[],
  want: Want,
  formation: string,
  tactic: string,
  bench: string[] = [],
  spots: Spots | null = null,
): Lineup {
  const plays: Record<string, string | null> = {}
  for (const p of xi) plays[p.id] = playsValue(p.position, wantOf(p, want))
  const where: Record<string, number> = {}
  if (spots) for (const p of xi) {
    const at = spots.get(p.id)
    if (at !== undefined) where[p.id] = at
  }
  return { formation, tactic, xi: xi.map((p) => p.id), bench, plays, spots: where }
}
