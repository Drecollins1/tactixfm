/**
 * Tactix FM — what a forward can be told to do, and who may be told it
 *
 * ONE PLACE, because four files have to agree: the squad route, the match
 * route, the squad page and the match page. A list that lived in two of them
 * would drift, and the drift would read as "the button did nothing".
 *
 * The engine's side of this lives in lib/engine/match-engine.ts; the
 * measurements that set its dials are in the prototype record. Nothing here
 * decides what an instruction DOES -- only what exists and who may hold it.
 */

/** The slot a man holds decides what he may be told, not the card he carries. */
export const INSTRUCTIONS = ['behind', 'hold'] as const
export type Instruction = (typeof INSTRUCTIONS)[number]

/**
 * WHOSE INSTRUCTION IT IS, by the slot he plays.
 *
 * Running in behind is for anyone across the front; holding it up is for a
 * centre-forward, because it is about a man with his back to goal and
 * somebody arriving. These four positions are exactly the ones the engine
 * carries an ordinary-forward baseline for.
 */
export const ROLES_FOR: Record<Instruction, readonly string[]> = {
  behind: ['ST', 'CF', 'LW', 'RW'],
  hold: ['ST', 'CF'],
}

export const LABEL: Record<Instruction, string> = {
  behind: 'Get in behind',
  hold: 'Hold it up',
}

/** What the manager is told, in his own words, and true of what was measured. */
export const BLURB: Record<Instruction, string> = {
  behind:
    'Make runs beyond the defence. Best for quick forwards against a high line. '
    + 'A deep defence limits the space, and mistimed runs can cost you possession.',
  hold:
    'Slow the attack while support arrives. Best for strong aerial forwards against '
    + 'a deep block. An unsuited forward can make the attack less effective.',
}

export function isInstruction(v: unknown): v is Instruction {
  return typeof v === 'string' && (INSTRUCTIONS as readonly string[]).includes(v)
}

/** Everything a man in this slot may be told. Empty for anyone but a forward. */
export function allowedFor(slot: string | null | undefined): Instruction[] {
  if (!slot) return []
  return INSTRUCTIONS.filter((i) => ROLES_FOR[i].includes(slot))
}

export function allows(slot: string | null | undefined, instruction: unknown): boolean {
  return isInstruction(instruction) && allowedFor(slot).includes(instruction)
}

/**
 * WHAT HE KEEPS WHEN HE MOVES.
 *
 * A striker dragged into midfield does not go on running in behind from
 * there, and he does not get it back by being moved forward again. Null means
 * "he has none", which is also what the default is, so there is one answer to
 * read everywhere.
 */
export function keptAfterMove(
  instruction: unknown,
  newSlot: string | null | undefined,
): Instruction | null {
  return allows(newSlot, instruction) ? (instruction as Instruction) : null
}
