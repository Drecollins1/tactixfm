/**
 * Tactix FM — what a player can be told to do, and who may be told it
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
export const INSTRUCTIONS = ['behind', 'hold', 'press', 'bringout'] as const
export type Instruction = (typeof INSTRUCTIONS)[number]

/**
 * WHOSE INSTRUCTION IT IS, by the slot he plays.
 *
 * Running in behind is for anyone across the front; holding it up is for a
 * centre-forward, because it is about a man with his back to goal and
 * somebody arriving.
 *
 * Pressing is for every midfield slot, and bringing it out for a back four.
 * Those are not taste: they are the slots where the game's own players have
 * anything to choose between. A generated midfielder's bite spans about 24
 * rating points from a Ball-Winner to a Playmaker, and a defender's passing
 * about 30 from a Ball-Playing Defender to a Stopper, so an instruction keyed
 * to either of those means something different for different men. A
 * wing-back's every quality spans about 2, which is why LWB and RWB are
 * absent -- see sim/instructions-room.ts, which prints all of it.
 */
export const ROLES_FOR: Record<Instruction, readonly string[]> = {
  behind: ['ST', 'CF', 'LW', 'RW'],
  hold: ['ST', 'CF'],
  press: ['CDM', 'CM', 'CAM', 'LM', 'RM'],
  bringout: ['CB', 'LB', 'RB'],
}

export const LABEL: Record<Instruction, string> = {
  behind: 'Get in behind',
  hold: 'Hold it up',
  press: 'Press them',
  bringout: 'Bring it out',
}

/** What the manager is told, in his own words, and true of what was measured. */
export const BLURB: Record<Instruction, string> = {
  behind:
    'Make runs beyond the defence. Best for quick forwards against a high line. '
    + 'A deep defence limits the space, and mistimed runs can cost you possession.',
  hold:
    'Slow the attack while support arrives. Best for strong aerial forwards against '
    + 'a deep block. An unsuited forward can make the attack less effective.',
  press:
    'Get tight and win it back. Best for a ball-winner; a passer told to do it gives '
    + 'the ball away instead. He concedes more free kicks, and the bookings follow.',
  bringout:
    'Step out of the back line and start the move himself. Best for a defender who can '
    + 'pass. While he is up the pitch there is one man fewer in the duel.',
}

export function isInstruction(v: unknown): v is Instruction {
  return typeof v === 'string' && (INSTRUCTIONS as readonly string[]).includes(v)
}

/** Everything a man in this slot may be told. Empty for a goalkeeper. */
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
