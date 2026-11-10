/**
 * Tactix FM — bringing a substitute on by hand  (lib/manualSub.ts)
 *
 * Ola, 10 November, with a narrated recording: "Auto-pick assists me; Manual
 * must let me choose the team I want." He picked 4-3-3, auto-pick stood a CAM
 * at RW, and he wanted the striker on his bench instead. He tapped the man in
 * the side, he tapped the striker, and nothing happened.
 *
 * Nothing happened because nothing could. The bench in Team Management was
 * drawn as plain text with no handler at all, and the proposal's own type said
 * so: "the changes it wants. Auto-pick may want some; manual never does."
 * Manual could rearrange the eleven already on the pitch and nothing else, so
 * the one thing auto-pick is allowed to do -- reach the bench -- was the one
 * thing a manager could not override.
 *
 * This is that override, kept pure so it can be asserted without a browser.
 * It does NOT make a substitution: it edits a DRAFT. The result is the same
 * shape the auto-picked proposal already has, so Confirm sends it through the
 * machinery that was already there, and the change still waits for the next
 * eligible stoppage exactly as before.
 */

import { effectiveRating } from './arrangeXi'

/** One man in the drafted eleven. Mirrors TacticalPitch's `Placing`. */
export interface DraftMan {
  id: string
  name: string
  position: string
  from: string
  to: string
  moved: boolean
  lineGap: number
  fit: number
  note: string | null
  rating: number
  effective: number
  freshness: number
}

/** One change the draft wants. Mirrors TacticalPitch's `SubOffOn`. */
export interface DraftSub {
  offId: string
  offName: string
  offRating: number
  onId: string
  onName: string
  onRating: number
  slot: string
}

/** As much of a substitute as this needs to know. */
export interface BenchMan {
  id: string
  name: string
  position: string
  rating: number
  freshness: number
  injured: boolean
}

export interface Draft {
  placings: DraftMan[]
  subs: DraftSub[]
}

export type SubResult =
  | ({ ok: true } & Draft)
  | { ok: false; why: string }

/**
 * THE SAME SENTENCE AUTO-PICK WRITES.
 *
 * A manager overriding the proposal must be told what it costs him in the
 * words he has already been reading, so this is auto-pick's own note, not a
 * second wording of the same idea.
 */
function noteFor(position: string, slot: string, rating: number, effective: number): string | null {
  if (position === slot) return null
  return `A ${position} playing ${slot}.`
    + (effective !== rating
      ? ` He gives about ${Math.round((1 - effective / rating) * 100)}% less there.`
      : '')
}

/**
 * Put a substitute into the place a man in the draft is standing in.
 *
 * `offId` is the man picked in the proposed eleven; `man` is the substitute
 * tapped on the bench. The slot does not move: whoever stands there keeps the
 * place, which is what makes this an override of auto-pick's CHOICE rather
 * than of its shape.
 *
 * `changesLeft` is how many substitutions are still available after those
 * already made and already queued -- the draft may never ask for more.
 *
 * REPLACING A MAN WHO IS HIMSELF COMING ON COSTS NOTHING EXTRA. Auto-pick may
 * have proposed a substitute for that slot already, and swapping that choice
 * for another is one change, not two: the original man still goes off, and the
 * newly chosen one comes on in his place.
 */
export function bringOnFromBench(
  draft: Draft,
  offId: string,
  man: BenchMan,
  changesLeft: number,
  /**
   * HE MAY ALREADY BE COMING ON SOMEWHERE ELSE (found on the bench, 10
   * November: auto-pick's own 4-3-3 had already brought the bench striker on
   * at ST, so tapping him for the man at LW meant "move him", not "refuse").
   *
   * Pass the man he is currently replacing and he is MOVED: that man goes
   * back into the slot he was losing, and the substitute takes the new one.
   * It is still one change -- the same substitute, a different man making
   * way. Without this the caller is told he is already coming on, which is
   * true and useless.
   */
  movedFrom?: ReturnTo,
): SubResult {
  const out = draft.placings.find((p) => p.id === offId)
  if (!out) return { ok: false, why: 'That man is not in your side.' }
  if (out.id === man.id) return { ok: false, why: `${man.name} is already on the pitch.` }
  if (man.injured) return { ok: false, why: `${man.name} is injured and cannot come on.` }
  if (draft.subs.some((s) => s.onId === man.id)) {
    if (!movedFrom) return { ok: false, why: `${man.name} is already coming on.` }
    const freed = sendBackToBench(draft, man.id, movedFrom)
    if (!freed.ok) return freed
    /** the man he was standing in for is back; now place him properly */
    return bringOnFromBench(
      { placings: freed.placings, subs: freed.subs }, offId, man, changesLeft,
    )
  }

  /** was the man going off himself a substitute this draft wanted? */
  const already = draft.subs.find((s) => s.onId === out.id) ?? null
  const subs = draft.subs.filter((s) => s.onId !== out.id)

  if (!already && subs.length >= changesLeft) {
    return {
      ok: false,
      why: changesLeft <= 0
        ? 'You have no substitutions left.'
        : `You have ${changesLeft} ${changesLeft === 1 ? 'substitution' : 'substitutions'} left.`,
    }
  }

  const slot = out.to
  const effective = effectiveRating(man.rating, man.position, slot)
  const coming: DraftMan = {
    id: man.id,
    name: man.name,
    position: man.position,
    from: 'bench',
    to: slot,
    moved: true,
    lineGap: 0,
    fit: man.rating === 0 ? 1 : effective / man.rating,
    note: noteFor(man.position, slot, man.rating, effective),
    rating: man.rating,
    effective,
    freshness: man.freshness,
  }

  return {
    ok: true,
    placings: draft.placings.map((p) => (p.id === out.id ? coming : p)),
    subs: [
      ...subs,
      {
        offId: already ? already.offId : out.id,
        offName: already ? already.offName : out.name,
        offRating: already ? already.offRating : out.rating,
        onId: man.id,
        onName: man.name,
        onRating: man.rating,
        slot,
      },
    ],
  }
}

/**
 * Take a man out of the draft again -- used when a substitute who was coming
 * on is sent back to the bench, which is the only way to undo this without
 * throwing the whole proposal away.
 *
 * The man he was replacing comes back into the same slot, with the rating he
 * is worth there, so the draft returns to exactly what it was before.
 */
/** The man a substitute is standing in for, as he was before. */
export interface ReturnTo {
  id: string
  name: string
  position: string
  rating: number
  freshness: number
  plays?: string | null
}

export function sendBackToBench(
  draft: Draft,
  onId: string,
  wasOn: ReturnTo,
): SubResult {
  const sub = draft.subs.find((s) => s.onId === onId)
  if (!sub) return { ok: false, why: 'He is not one of the changes you have made.' }
  const here = draft.placings.find((p) => p.id === onId)
  if (!here) return { ok: false, why: 'He is not in your side.' }

  const slot = here.to
  const effective = effectiveRating(wasOn.rating, wasOn.position, slot)
  const back: DraftMan = {
    id: wasOn.id,
    name: wasOn.name,
    position: wasOn.position,
    from: wasOn.plays ?? wasOn.position,
    to: slot,
    moved: (wasOn.plays ?? wasOn.position) !== slot,
    lineGap: 0,
    fit: wasOn.rating === 0 ? 1 : effective / wasOn.rating,
    note: noteFor(wasOn.position, slot, wasOn.rating, effective),
    rating: wasOn.rating,
    effective,
    freshness: wasOn.freshness,
  }
  return {
    ok: true,
    placings: draft.placings.map((p) => (p.id === onId ? back : p)),
    subs: draft.subs.filter((s) => s.onId !== onId),
  }
}
