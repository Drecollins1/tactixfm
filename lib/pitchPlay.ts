/**
 * Tactix FM — the pitch plays the account
 *
 * STAGE 2 (chat 44). Stage 1 gave every minute a written account: who won
 * the ball and where, the passes, the run, the shot, the keeper. Until now
 * nothing drew it -- matchSim.ts still invented its own passage of play and
 * steered it to arrive at the right outcome, so the picture and the account
 * were two different pieces of football about the same minute.
 *
 * This replaces that. The ball is no longer approaching a destination: it
 * is being passed, by a named man, to another named man, from where the
 * first one is standing. Everything the manager sees is the account being
 * carried out.
 *
 * WHAT THIS MODULE OWNS
 *   the ball          position and flight, action by action
 *   the twenty-two    where each man is, and why he is moving there
 *
 * WHAT IT DOES NOT OWN
 *   outcomes. Nothing here can change a score, a shot count or a save. It
 *   is a camera, not a referee.
 *
 * THE OFF-BALL ELEVEN matter as much as the ball. Ola: "other teammates
 * must behave naturally even when they are not directly involved in the
 * event." So every man who is not in the current action still has a job --
 * hold the line, square up for a pass, get goal-side, close the space --
 * and the shape slides with the ball the way a real side does.
 *
 * Coordinates are metres, 105 x 68, home attacking +x: the same frame the
 * account is written in, so nothing has to be translated and therefore
 * nothing can be translated wrongly. The renderer projects to the screen.
 */

import type { Action, Sequence, Spot } from './engine/narrative'
import { PITCH_X, PITCH_Y } from './engine/narrative'

export type Side = 'home' | 'away'

export interface Slot {
  name: string
  position: string
}

export interface PlayMan {
  name: string
  position: string
  side: Side
  /** his station: where he stands when nothing is happening near him */
  baseX: number
  baseY: number
  /** 0 keeper, 1 defence, 2 midfield, 3 attack */
  line: number
  /**
   * What he is FOR, which is what the movement model reads. A
   * wing-back and a centre-back are both in the defensive line and have
   * almost opposite jobs, so 'line' alone could never express either.
   */
  role: 'gk' | 'cb' | 'wb' | 'cm' | 'wm' | 'st'
  /** his number within that role, so two strikers can run differently */
  roleIndex: number
  /** how many of his side share the role */
  roleOf: number
  x: number
  y: number
  /** where he is trying to be */
  goX: number
  goY: number
  /** how fast he is moving, metres a second, for drawing a lean or a sprint */
  speed: number
}

export interface Play {
  men: PlayMan[]
  ball: Spot
  /** the man with it, if anyone */
  holder: string | null
  /** the side in possession, for shape */
  holding: Side
  /** the account being played */
  actions: Action[]
  /** which action is running */
  at: number
  /** seconds into that action */
  t: number
  /** how much the whole sequence is stretched or squeezed to fit the window */
  rate: number
  /** actions already finished, so a caller can tell what has just happened */
  done: number
  /** set when a goal action has been reached: the ball is over the line */
  scored: boolean
  /** where the ball was when the running action started, so a deflection can travel */
  ballAt0: Spot
  /**
   * Seconds since the ball changed hands. A side that has just won it
   * is in transition and a side that has just lost it is recovering;
   * both look different from the settled phases, and both are over in
   * a couple of seconds.
   */
  sinceTurnover: number
  /** how hard each side hunts the ball, from its tactic */
  press: Record<Side, number>
  /** the man this passage is built to find, who is making the run */
  runner: string | null
  /** this step-s claims, so the eleven are placed as a side not as eleven */
  claims: Map<string, { x: number; y: number }>
}

const ROLE_OF: Record<string, 'gk' | 'cb' | 'wb' | 'cm' | 'wm' | 'st'> = {
  GK: 'gk',
  CB: 'cb',
  LB: 'wb', RB: 'wb', LWB: 'wb', RWB: 'wb',
  CDM: 'cm', CM: 'cm', CAM: 'cm',
  LM: 'wm', RM: 'wm', LW: 'wm', RW: 'wm',
  ST: 'st', CF: 'st',
}

/** how hard a tactic hunts the ball, 0 sits off, 1 presses high */
const PRESS: Record<string, number> = {
  attacking: 0.9, balanced: 0.6, counter: 0.4, defensive: 0.25,
}

const LINE_OF: Record<string, number> = {
  GK: 0,
  CB: 1, LB: 1, RB: 1, LWB: 1, RWB: 1,
  CDM: 2, CM: 2, CAM: 2, LM: 2, RM: 2,
  ST: 3, CF: 3, LW: 3, RW: 3,
}

/**
 * The same slot table narrative.ts lays its men out on. It has to be the
 * same: if the account says a pass went to the left-back at (24, 10) and
 * the picture draws the left-back somewhere else, the ball arrives at
 * nobody.
 */
const SLOT: Record<string, { depth: number; width: number }> = {
  GK:  { depth: 0.05, width: 0.50 },
  CB:  { depth: 0.19, width: 0.50 },
  LB:  { depth: 0.24, width: 0.14 },
  RB:  { depth: 0.24, width: 0.86 },
  LWB: { depth: 0.33, width: 0.10 },
  RWB: { depth: 0.33, width: 0.90 },
  CDM: { depth: 0.33, width: 0.50 },
  CM:  { depth: 0.45, width: 0.50 },
  CAM: { depth: 0.60, width: 0.50 },
  LM:  { depth: 0.46, width: 0.14 },
  RM:  { depth: 0.46, width: 0.86 },
  LW:  { depth: 0.64, width: 0.11 },
  RW:  { depth: 0.64, width: 0.89 },
  CF:  { depth: 0.72, width: 0.50 },
  ST:  { depth: 0.80, width: 0.50 },
}

const TACTIC_LINE: Record<string, number> = {
  attacking: 0.08, balanced: 0, defensive: -0.09, counter: -0.05,
}
const TACTIC_WIDTH: Record<string, number> = {
  attacking: 1.1, balanced: 1, defensive: 0.88, counter: 0.95,
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v))
}

/** Lay a side out exactly as narrative.layOut does. */
export function placeSide(lineup: Slot[], side: Side, tactic: string): PlayMan[] {
  const dir = side === 'home' ? 1 : -1
  const line = TACTIC_LINE[tactic] ?? 0
  const wide = TACTIC_WIDTH[tactic] ?? 1

  const groups = new Map<string, Slot[]>()
  for (const p of lineup) {
    const list = groups.get(p.position) ?? []
    list.push(p)
    groups.set(p.position, list)
  }

  const men: PlayMan[] = []
  for (const [pos, players] of groups) {
    const slot = SLOT[pos] ?? SLOT.CM
    players.forEach((p, i) => {
      const band = players.length === 1 ? 0 : (i / (players.length - 1) - 0.5) * 0.34
      const width = pos === 'GK' ? 0.5 : clamp(0.5 + (slot.width - 0.5) * wide + band, 0.06, 0.94)
      const depth = pos === 'GK' ? slot.depth : clamp(slot.depth + line, 0.05, 0.92)
      const x = dir > 0 ? depth * PITCH_X : PITCH_X - depth * PITCH_X
      const y = dir > 0 ? width * PITCH_Y : PITCH_Y - width * PITCH_Y
      men.push({
        name: p.name, position: pos, side,
        baseX: x, baseY: y, line: LINE_OF[pos] ?? 2,
        role: ROLE_OF[pos] ?? 'cm',
        roleIndex: 0, roleOf: 1,
        x, y, goX: x, goY: y, speed: 0,
      })
    })
  }
  /**
   * Number each role across the pitch, left to right, so the model can
   * say "the first of three centre-backs" and mean the left one. A
   * single centre-back is his own middle.
   */
  for (const role of ['cb', 'wb', 'cm', 'wm', 'st'] as const) {
    const group = men.filter((x) => x.role === role).sort((p, q) => p.baseY - q.baseY)
    group.forEach((x, i) => {
      x.roleIndex = i
      x.roleOf = group.length
    })
  }

  return men
}

export function startPlay(
  homeLineup: Slot[], awayLineup: Slot[], homeTactic: string, awayTactic: string,
): Play {
  return {
    men: [...placeSide(homeLineup, 'home', homeTactic), ...placeSide(awayLineup, 'away', awayTactic)],
    ball: { x: PITCH_X / 2, y: PITCH_Y / 2 },
    holder: null,
    holding: 'home',
    actions: [],
    at: 0,
    t: 0,
    rate: 1,
    done: 0,
    scored: false,
    ballAt0: { x: PITCH_X / 2, y: PITCH_Y / 2 },
    sinceTurnover: 99,
    press: { home: PRESS[homeTactic] ?? 0.6, away: PRESS[awayTactic] ?? 0.6 },
    runner: null,
    claims: new Map(),
  }
}

/**
 * Hand the pitch the next account, and say how many real seconds there are
 * to play it in.
 *
 * The account's own seconds are football seconds and rarely add up to the
 * window between two engine events, so the whole sequence is stretched or
 * squeezed by one rate. Stretching it evenly keeps the RELATIVE timing
 * honest -- a long ball still takes longer than a short one -- which is
 * what makes the ball look like it is being kicked rather than scheduled.
 */
export function playSequence(play: Play, seq: Sequence, seconds: number) {
  // has anything been played yet? decided before play.actions is replaced
  const firstEver = play.actions.length === 0
  play.actions = seq.actions
  play.at = 0
  play.t = 0
  play.done = 0
  play.scored = false
  play.ballAt0 = { ...play.ball }
  play.runner = seq.runner ?? null
  const total = seq.actions.reduce((s, a) => s + a.seconds, 0)
  /**
   * HOW FAST TO PLAY IT.
   *
   * A believable passage runs about eleven seconds and the live clock gives
   * four a minute, so the first version squeezed every account by two and a
   * half and the whole match played like a fast-forward -- men at 27 m/s.
   *
   * 1.35 is the most that still reads as football: quick, the way a
   * highlight is quick. The accounts themselves were shortened to meet it
   * rather than the speed being raised to cover them.
   */
  play.rate = total <= 0 ? 1 : clamp(total / Math.max(0.5, seconds), 0.33, 1.35)

  /**
   * THE BALL IS NOT MOVED HERE unless the account opens by moving it.
   *
   * It used to be set to actions[0].from always -- and when the first
   * action is a man RUNNING to the ball, that  is where the MAN is
   * standing. The ball was therefore teleported onto a defender twenty-odd
   * metres away at the start of every recovery: 1,232 jumps a match, the
   * worst of them 23.8 metres in a thirtieth of a second.
   */
  /**
   * A LIVE BALL IS NOT PICKED UP AND PUT DOWN (chat 45).
   *
   * Ola watched the round 8 replay and said the jumping happens exactly
   * when the commentary advances. It does, and this was the last of it.
   * The men never moved at a boundary -- measured, 0.000 m -- but the
   * BALL did: snapping to actions[0].from set it to where the NARRATIVE
   * believes it is, which is not always where the renderer has just
   * left it. Twice in round 8, 18.4 m and 19.2 m, and the whole pitch
   * then surged after it.
   *
   * The two disagree legitimately. narrate() threads its own `carry`
   * from one passage to the next, and endBall is a PREMISE for the
   * following passage rather than a record of where the ball finished
   * -- a goal sets it to the centre spot while the ball is drawn
   * sitting in the net, which is the kick-off, on purpose.
   *
   * So for a live ball the passage now starts from where the ball
   * actually is: the opening action is re-based rather than the ball
   * being teleported to meet it. Same destination, same trajectory
   * shape, no jump. A dead ball is untouched by this -- the laws put it
   * on the spot, and the branch below still does exactly that.
   */
  const opens = seq.actions[0]
  if (opens && BALL_FROM_ACTOR.has(opens.kind)) {
    if (firstEver) {
      // kick-off: there is nowhere for the ball to have come from
      play.ball = { ...opens.from }
    } else {
      // a copy, so the event's own sequence is never written to
      play.actions = [{ ...opens, from: { x: play.ball.x, y: play.ball.y } }, ...seq.actions.slice(1)]
    }
  }
  /**
   * A DEAD BALL IS PUT WHERE THE LAWS PUT IT, at the boundary.
   *
   * narrative.ts emits `restart` only when the previous account ended
   * dead, and its `to` is that account's endBall -- where the ball went
   * dead. For a corner, a free kick, a goal kick, that is where the ball
   * already is, so this does nothing at all. After a GOAL it is the
   * centre spot, and the ball is sitting in the net.
   *
   * So the kick-off is set here, in the one frame between two accounts,
   * while the ball is dead and the celebration is still up -- rather
   * than popping fifty metres across the pitch two or three seconds
   * later when the taker finally reaches the spot. The taker then walks
   * to a ball that is already there, which is what he is doing.
   */
  else if (opens && opens.kind === 'restart') play.ball = { ...opens.to }
}

/** the goal a side attacks */
function goalOf(side: Side): Spot {
  return { x: side === 'home' ? PITCH_X : 0, y: PITCH_Y / 2 }
}

const BALL_FROM_ACTOR = new Set([
  'carry', 'pass', 'through', 'cross', 'dribble', 'shot', 'header', 'clear',
])

/** does this action move the ball, or move a man to it? */
function movesBall(kind: string) {
  return BALL_FROM_ACTOR.has(kind)
}

/**
 * WHERE EVERY OTHER MAN SHOULD BE.
 *
 * Not a fraction of the ball's position -- that is what produced the
 * huddle. A job, decided by his line, his side's phase, and where the ball
 * is:
 *
 *   in possession   the side stretches: forwards push beyond the ball, wide
 *                   men hold the touchline, the back line steps up to keep
 *                   the team compact rather than stringing it out.
 *   out of it       the side drops and narrows, goal-side of the ball, and
 *                   the nearest man or two go and press it.
 */
/**
 * WHERE THE ELEVEN GO, DECIDED TOGETHER (chat 44).
 *
 * Every man used to work out his own target from the ball, his role and
 * the phase -- alone. Men with similar jobs therefore wanted similar
 * places, and when the ball reached the final third their depth ceilings
 * dropped several of them into the same band. Eighty-two per cent of the
 * match had eight or more men in one huddle, and the pairwise spacing
 * check could not see it because nobody was actually touching.
 *
 * The missing idea was that a footballer takes up a space BECAUSE a
 * team-mate has taken the other one. So the side is placed as a side: a
 * set of spaces worth occupying is laid out for the phase, and the
 * eleven are matched to them.
 *
 * NOT EXCLUSIVE ZONES. Ola was right to warn about that -- a man locked
 * in a box is the formation-slot problem again wearing a different hat.
 * A space has roles it SUITS, and a man outside those roles can still
 * take it; it just costs him. So a wing-back normally has the touchline,
 * but if he is thirty metres away a midfielder will take it instead,
 * which is an overlap, and the wing-back takes the inside space, which is
 * an underlap. Rotations fall out of the arithmetic rather than being
 * special-cased.
 *
 * There is always one more space than there are men, so nobody is ever
 * forced into the last remaining spot regardless of where he is.
 */

type Role = PlayMan['role']

interface Space {
  x: number
  y: number
  /** the roles this space suits; anyone else may take it, at a price */
  suits: Role[]
  tag: string
}

/** a space, from a depth up the pitch and a channel across it */
function spaceAt(side: Side, depth: number, channel: number, suits: Role[], tag: string): Space {
  return {
    x: clamp(side === 'home' ? depth : PITCH_X - depth, 2, PITCH_X - 2),
    y: clamp(PITCH_Y / 2 + channel * (PITCH_Y / 2 - 3), 2, PITCH_Y - 2),
    suits,
    tag,
  }
}

/**
 * THE SPACES WORTH OCCUPYING, for this side, in this phase.
 *
 * In possession: width from the touchlines, runners beyond, support at
 * angles either side of the ball, and a rest-defence that does not join
 * in. Out of it: a back line, a screen in front of it, and one or two
 * ahead of that pressing or waiting.
 */
function spacesFor(play: Play, side: Side): Space[] {
  const dir = side === 'home' ? 1 : -1
  /**
   * THE SIDE MOVES TO WHERE THE BALL IS GOING.
   *
   * Spaces hung off the ball alone, so while a man jogged three seconds
   * to a loose ball the other twenty-one had nothing to respond to and
   * stood still -- seventeen of twenty-two at 0.0 m/s in the passage Ola
   * flagged. A side does not wait for the ball to arrive before it
   * moves; it goes where the ball is about to be. The reference point
   * leans towards the end of the action in progress.
   */
  const act = play.actions[Math.min(play.at, play.actions.length - 1)]
  const lead = act ? 0.45 : 0
  const b = act
    ? { x: play.ball.x + (act.to.x - play.ball.x) * lead,
        y: play.ball.y + (act.to.y - play.ball.y) * lead }
    : play.ball
  const ballUp = dir > 0 ? b.x : PITCH_X - b.x
  const ballWide = ((b.y - PITCH_Y / 2) / (PITCH_Y / 2)) * dir
  const mine = side === play.holding

  if (mine) {
    // the last defender of the other side, so a runner can sit on him
    const offside = offsideLine(play, side)

    /**
     * NEAR THE GOAL, THE SPACES ARE THE BOX -- near post, penalty spot,
     * far post, the edge -- not a stack of ceilings.
     *
     * Every forward space was ballUp plus something, clamped at
     * PITCH_X - 7. With the ball on the byline that put five of them
     * within three metres of each other and twelve men in the box. A
     * side attacking a penalty area spreads ACROSS it and leaves
     * somebody on the edge; it does not all stand on the six-yard line.
     */
    const deep = ballUp > 74
    const high = deep ? PITCH_X - 10 : clamp(ballUp + 10, 28, PITCH_X - 7)
    const support = deep ? PITCH_X - 26 : clamp(ballUp + 1, 16, PITCH_X - 16)
    const behind = deep ? PITCH_X - 38 : clamp(ballUp - 9, 12, PITCH_X - 24)
    const rest = clamp(ballUp - 28, 14, 58)

    return [
      spaceAt(side, high, -0.92, ['wb', 'wm'], 'left touchline'),
      spaceAt(side, high, 0.92, ['wb', 'wm'], 'right touchline'),
      spaceAt(side, deep ? PITCH_X - 6 : clamp(offside - 2, 30, PITCH_X - 4),
        ballWide * 0.12 - 0.1, ['st'], deep ? 'far post' : 'beyond'),
      spaceAt(side, deep ? PITCH_X - 16 : clamp(ballUp + 6, 24, PITCH_X - 12),
        ballWide * 0.12 + 0.56, ['st', 'wm', 'cm'], 'inside right'),
      spaceAt(side, deep ? PITCH_X - 16 : clamp(ballUp + 6, 24, PITCH_X - 12),
        ballWide * 0.12 - 0.56, ['st', 'wm', 'cm'], 'inside left'),
      spaceAt(side, support, ballWide * 0.22 + 0.44, ['cm', 'wm'], 'short right'),
      spaceAt(side, support, ballWide * 0.22 - 0.44, ['cm', 'wm'], 'short left'),
      spaceAt(side, behind, ballWide * 0.18, ['cm'], 'behind the ball'),
      spaceAt(side, rest, -0.46, ['cb', 'wb'], 'rest left'),
      spaceAt(side, rest - 3, 0, ['cb'], 'rest centre'),
      spaceAt(side, rest, 0.46, ['cb', 'wb'], 'rest right'),
      spaceAt(side, clamp(rest + 12, 16, 62), ballWide * 0.16, ['cm', 'cb'], 'screen'),
    ]
  }

  // ---- out of possession: a block, goal-side, compact ------------------
  const line = clamp(ballUp * 0.52 - 2, 6, 54)
  const hunt = play.press[side]
  const front = clamp(line + 26 + (1 - hunt) * 10, 18, PITCH_X - 12)

  return [
    spaceAt(side, line, -0.64, ['wb', 'cb'], 'back left'),
    spaceAt(side, line, -0.3 + ballWide * 0.1, ['cb'], 'back centre left'),
    spaceAt(side, line, 0.02 + ballWide * 0.1, ['cb'], 'back centre'),
    spaceAt(side, line, 0.34 + ballWide * 0.1, ['cb'], 'back centre right'),
    spaceAt(side, line, 0.64, ['wb', 'cb'], 'back right'),
    spaceAt(side, clamp(line + 13, 8, 66), ballWide * 0.16 - 0.44, ['cm', 'wm'], 'screen left'),
    spaceAt(side, clamp(line + 13, 8, 66), ballWide * 0.16, ['cm'], 'screen centre'),
    spaceAt(side, clamp(line + 13, 8, 66), ballWide * 0.16 + 0.44, ['cm', 'wm'], 'screen right'),
    spaceAt(side, clamp(line + 20, 10, 72), ballWide * 0.2 - 0.72, ['wm', 'cm'], 'wide left'),
    spaceAt(side, clamp(line + 20, 10, 72), ballWide * 0.2 + 0.72, ['wm', 'cm'], 'wide right'),
    spaceAt(side, front, ballWide * hunt * 0.4 - 0.16, ['st'], 'press left'),
    spaceAt(side, front, ballWide * hunt * 0.4 + 0.16, ['st'], 'press right'),
  ]
}

/**
 * MATCH THE MEN TO THE SPACES, cheapest first.
 *
 * Cost is how far he has to go, plus a penalty if the space does not
 * suit him. The penalty is eighteen metres: enough that a wing-back
 * normally takes the touchline, small enough that a midfielder will
 * overlap into it when the wing-back is somewhere else. That is the
 * whole of the flexibility Ola asked for, and it needs no special case.
 */
function claimSpaces(play: Play, side: Side): Map<string, { x: number; y: number }> {
  const men = play.men.filter((m) => m.side === side && m.role !== 'gk')
  const spaces = spacesFor(play, side)
  const out = new Map<string, { x: number; y: number }>()

  const WRONG_ROLE = 18
  const pairs: { m: PlayMan; s: Space; cost: number }[] = []
  for (const m of men) {
    for (const s of spaces) {
      const far = Math.hypot(m.x - s.x, m.y - s.y)
      const misfit = s.suits.includes(m.role) ? 0 : WRONG_ROLE
      pairs.push({ m, s, cost: far + misfit })
    }
  }
  pairs.sort((a, b) => a.cost - b.cost)

  const takenMan = new Set<string>()
  const takenSpace = new Set<Space>()
  for (const p of pairs) {
    if (takenMan.has(p.m.name) || takenSpace.has(p.s)) continue
    takenMan.add(p.m.name)
    takenSpace.add(p.s)
    out.set(p.m.name, { x: p.s.x, y: p.s.y })
  }
  return out
}

/**
 * RESPONSIBILITIES, NOT DESTINATIONS (chat 44).
 *
 * The claim decides WHAT a man is responsible for; this decides where
 * that responsibility puts him right now. The difference matters because
 * a point is finished the moment he reaches it -- twenty of the
 * twenty-two were executing an instruction that changed in one frame in
 * fifteen, and one man stood still for twenty-four seconds. A
 * relationship is to something that moves, so it is never finished.
 *
 * Three relationships cover nearly all off-ball football:
 *
 *   MARKING    a defender answers for an opponent -- tightly when that
 *              man is dangerous, loosely when he is not, and he hands him
 *              over when a team-mate is better placed.
 *   THE LINE   the back four or five hold a line TOGETHER, which is a
 *              relationship among themselves as much as with the ball.
 *   THE LANE   a supporting player keeps a clear line to the man on the
 *              ball, and moves when an opponent steps into it.
 *
 * None of this needs anything new from the account, and none of it
 * touches the outcome engine. And none of it moves a man who has no
 * reason to move: standing in the right place is football.
 */

/**
 * THE OFFSIDE LINE IS THE SECOND-LAST OPPONENT, not the deepest one.
 *
 * I had it as the deepest OUTFIELD opponent, which gives the right
 * answer only while the goalkeeper is the deepest man -- true most of
 * the time, and wrong exactly when it matters: a keeper off his line
 * makes the second-last opponent the second-deepest DEFENDER, and a
 * forward playing off the old figure would be stood offside.
 *
 * It is also a different thing from the TACTICAL line, which is where a
 * side chooses to hold its defence. The tactical line is an average the
 * defenders are pulled towards; the offside line is wherever the
 * second-last of them has actually ended up. A defender stepping out of
 * the shape moves one and not the other, which is the whole reason they
 * must not share a name.
 */
export function offsideLine(play: Play, attacking: Side): number {
  const defending = attacking === 'home' ? 'away' : 'home'
  const depths = play.men
    .filter((m) => m.side === defending)
    .map((m) => (attacking === 'home' ? m.x : PITCH_X - m.x))
    .sort((a, b) => b - a)   // deepest first, from the attacker-s view
  if (depths.length === 0) return PITCH_X
  // the second of them: the keeper is usually first, so this is the last
  // defender -- but when the keeper comes out it correctly becomes the
  // second-deepest defender instead
  return depths[1] ?? depths[0]
}

/** how far up the pitch a spot is, for this side */
function upFor(side: Side, x: number) {
  return side === 'home' ? x : PITCH_X - x
}

/** pull a point towards another, by a fraction */
function lean(from: Spot, to: Spot, by: number): Spot {
  return { x: from.x + (to.x - from.x) * by, y: from.y + (to.y - from.y) * by }
}

/**
 * WHO ANSWERS FOR WHOM.
 *
 * Each opponent worth marking is taken by the defender best placed to
 * take him, and nobody takes two. A defender left without a man keeps
 * his zone, which is the whole point of not following one player
 * everywhere: most of the time a defender is holding a space, and only
 * sometimes is he on somebody.
 */
function markingPairs(play: Play, side: Side, claims: Map<string, Spot>) {
  const defenders = play.men.filter(
    (m) => m.side === side && (m.role === 'cb' || m.role === 'wb'),
  )
  const foes = play.men.filter(
    (m) => m.side !== side && (m.role === 'st' || m.role === 'wm' || m.role === 'cm'),
  )
  const pairs: { d: PlayMan; f: PlayMan; cost: number }[] = []
  for (const d of defenders) {
    const home = claims.get(d.name) ?? { x: d.x, y: d.y }
    for (const f of foes) {
      // the man he would naturally pick up: nearest to the space he holds
      pairs.push({ d, f, cost: Math.hypot(home.x - f.x, home.y - f.y) })
    }
  }
  pairs.sort((a, b) => a.cost - b.cost)
  const taken = new Map<string, PlayMan>()
  const done = new Set<string>()
  for (const p of pairs) {
    if (taken.has(p.d.name) || done.has(p.f.name)) continue
    // beyond twenty-five metres he is not your man, he is somebody else's
    if (p.cost > 25) continue
    taken.set(p.d.name, p.f)
    done.add(p.f.name)
  }
  return taken
}

/**
 * Turn each man's claimed space into where his responsibility actually
 * puts him. Everything here ADJUSTS the claim; nothing replaces it, so
 * the shape, the roles and the tactical differences all survive.
 */
function applyRelations(play: Play, side: Side, claims: Map<string, Spot>) {
  const mine = side === play.holding
  const ourGoal = goalOf(side === 'home' ? 'away' : 'home')

  if (!mine) {
    const marks = markingPairs(play, side, claims)

    // ---- each defender, against his man -------------------------------
    for (const [name, foe] of marks) {
      const base = claims.get(name)
      if (!base) continue
      /**
       * HOW TIGHT. A man near the ball, or in the box, gets picked up
       * properly. A man idling forty metres away is watched from inside
       * the shape. Tightness between the two, never pinned at a fixed
       * distance, which would make a defender a shadow rather than a
       * defender.
       */
      const toBall = Math.hypot(foe.x - play.ball.x, foe.y - play.ball.y)
      const inBox = upFor(side, foe.x) < 20
      const danger = clamp(1 - toBall / 34, 0, 1) * (inBox ? 1 : 0.8)
      // goal-side of him, and a stride off
      const goalSide = lean({ x: foe.x, y: foe.y }, ourGoal, 0.06)
      claims.set(name, lean(base, goalSide, 0.22 + danger * 0.5))
    }

    // ---- and the line holds together ----------------------------------
    /**
     * A back line is a unit. Each man is pulled part of the way to the
     * line's own average depth, so when one steps up to his man the
     * others come with him instead of leaving a hole. The CHOSEN line is
     * this average; the OFFSIDE line is where the second-last of them
     * actually is, and the two are not the same thing -- which is why a
     * defender stepping out of the shape can play somebody onside.
     */
    const line = play.men.filter(
      (m) => m.side === side && (m.role === 'cb' || m.role === 'wb'),
    )
    if (line.length >= 2) {
      const depths = line.map((m) => upFor(side, (claims.get(m.name) ?? m).x))
      const chosen = depths.reduce((s, d) => s + d, 0) / depths.length
      for (const m of line) {
        const c = claims.get(m.name)
        if (!c) continue
        const own = upFor(side, c.x)
        // two thirds his own responsibility, one third the line's
        const held = own + (chosen - own) * 0.34
        claims.set(m.name, {
          x: side === 'home' ? held : PITCH_X - held,
          y: c.y,
        })
      }
    }
    return
  }

  // ---- in possession: keep the lane open -------------------------------
  const carrier = play.holder
    ? play.men.find((m) => m.name === play.holder)
    : null
  const from = carrier ?? { x: play.ball.x, y: play.ball.y }
  const foes = play.men.filter((m) => m.side !== side)

  for (const m of play.men) {
    if (m.side !== side || m.role === 'gk') continue
    if (carrier && m.name === carrier.name) continue
    const want = claims.get(m.name)
    if (!want) continue

    /**
     * IS ANYBODY STANDING IN IT? A supporting player is only an option
     * if the ball can reach him. If an opponent is sitting on the line
     * between the carrier and his space he shifts across until it is
     * clear -- which is a man adjusting to show for the ball, and it
     * stops two team-mates offering the same blocked angle.
     */
    const dx = want.x - from.x
    const dy = want.y - from.y
    const len = Math.hypot(dx, dy)
    if (len < 6) continue
    const ux = dx / len
    const uy = dy / len
    let worst = 0
    let side_ = 1
    for (const f of foes) {
      const along = (f.x - from.x) * ux + (f.y - from.y) * uy
      if (along < 2 || along > len - 1) continue
      const across = (f.x - from.x) * -uy + (f.y - from.y) * ux
      const blocked = clamp(1 - Math.abs(across) / 4.5, 0, 1)
      if (blocked > worst) {
        worst = blocked
        side_ = across >= 0 ? -1 : 1
      }
    }
    if (worst > 0.05) {
      // step out of the shadow, never more than a few metres
      const shift = worst * 6 * side_
      claims.set(m.name, {
        x: clamp(want.x + -uy * shift, 2, PITCH_X - 2),
        y: clamp(want.y + ux * shift, 2, PITCH_Y - 2),
      })
    }
  }
}

/**
 * WHAT EACH MAN IS FOR, phase by phase (chat 44).
 *
 * The old station() was one formula with a `mine` boolean, and every
 * attempt to improve it traded one fault for the other: pull the
 * coefficients up and the twenty-two huddle round the ball, pull them
 * down and they hang off their formation slots like a diagram. Ola
 * watched that cycle three times and was right to stop it.
 *
 * The fault was never the numbers. It was that a man's job in football
 * does not come from his distance to the ball -- it comes from what his
 * side is doing. A wing-back in possession is a winger; out of it he is
 * the fifth defender. Same player, same formation, opposite ends of the
 * pitch, and no coefficient can express that because it is not a matter
 * of degree.
 *
 * So the model is roles and phases. Five phases, six roles, and a
 * responsibility for each pairing written as the football principle it
 * is: width, depth, support, rest-defence, marking, recovery.
 *
 * NOTHING HERE SNAPS. These are only targets; the mover in step() walks
 * every man towards his at a human speed, so a 3-5-2 becoming a 5-3-2
 * takes the seconds it should take.
 */

/** where a man sits across the pitch, -1 left touchline to +1 right */
function widthOf(y: number) {
  return (y - PITCH_Y / 2) / (PITCH_Y / 2)
}

/** turn a width in -1..1 and a depth from his own goal into a spot */
function place(m: PlayMan, depth: number, width: number): Spot {
  const dir = m.side === 'home' ? 1 : -1
  return {
    x: clamp(dir > 0 ? depth : PITCH_X - depth, 1.5, PITCH_X - 1.5),
    y: clamp(PITCH_Y / 2 + width * (PITCH_Y / 2 - 3), 1.5, PITCH_Y - 1.5),
  }
}

function station(play: Play, m: PlayMan): { x: number; y: number } {
  const dir = m.side === 'home' ? 1 : -1
  const b = play.ball
  // how far up the pitch the ball is FOR HIM: 0 his own goal, 105 theirs
  const ballUp = dir > 0 ? b.x : PITCH_X - b.x
  const ballWide = widthOf(b.y) * (m.side === 'home' ? 1 : -1)
  const mine = m.side === play.holding
  const fresh = play.sinceTurnover < 2.5
  const own = widthOf(m.baseY) * (m.side === 'home' ? 1 : -1)
  /** which side of the pitch he belongs on, as -1, 0 or 1 */
  const flank = own < -0.3 ? -1 : own > 0.3 ? 1 : 0
  /** is the ball on his flank? */
  const near = flank === 0 ? Math.abs(ballWide) < 0.35 : Math.sign(ballWide) === flank

  // ---------------------------------------------------------------- keeper
  if (m.role === 'gk') {
    return place(m, 4, widthOf(b.y) * (m.side === 'home' ? 1 : -1) * 0.3)
  }

  /**
   * THE MAN THE MOVE IS BUILT TO FIND plays on the shoulder of the last
   * defender for the whole passage, whatever his shirt says. He was
   * standing in his ordinary position until the pass was actually
   * struck, which left a through-ball going into space eighteen metres
   * ahead of the only man who was supposed to attack it. A run is not
   * something you begin when the ball has already gone.
   */
  if (mine && m.name === play.runner && m.role !== 'cb') {
    const offside = offsideLine(play, m.side)
    /**
     * AND HE STAYS ONSIDE WHILE HE WAITS. The max() meant that whenever
     * the ball was already past the defensive line -- on a counter, say
     * -- it won, and the man the move was built to find stood six metres
     * beyond the last defender waiting for a pass that would have been
     * flagged. A forward times his run from an onside position; being
     * there early is not an advantage, it is a free-kick against you.
     */
    // three metres, not one: he is moving, and the line moves too, so a
    // one metre margin was being eaten by both
    const wait = Math.min(offside - 3, Math.max(ballUp + 3, 30))
    return place(m, clamp(wait, 24, PITCH_X - 3), widthOf(m.y) * (m.side === 'home' ? 1 : -1) * 0.8)
  }

  /**
   * HIS CLAIM. Worked out for the whole side at the top of the step, so
   * two men can never want the same place. A space he does not suit is
   * still open to him, which is what makes an overlap possible.
   */
  const claim = play.claims.get(m.name)
  if (claim) return claim

  // ------------------------------------------------------------ in possession
  if (mine) {
    switch (m.role) {
      /**
       * REST-DEFENCE. The centre-backs do not join in. They hold a line
       * well behind the ball so a turnover does not find an empty half,
       * and they spread across the width of the penalty area rather than
       * standing on each other.
       */
      case 'cb': {
        const depth = clamp(ballUp - 30, 18, 62)
        const spread = m.roleOf > 1 ? [-0.34, 0, 0.34][Math.min(2, m.roleIndex)] : own * 0.7
        return place(m, depth, spread + ballWide * 0.12)
      }
      /**
       * WING-BACKS ARE WINGERS. They take the touchline and push level
       * with the ball, which is the whole point of the shape: width comes
       * from the full-backs so the midfield can be narrow.
       */
      case 'wb': {
        const depth = clamp(ballUp + (near ? 4 : -6), 24, PITCH_X - 10)
        return place(m, depth, (flank || (m.roleIndex % 2 ? 1 : -1)) * 0.86)
      }
      /**
       * MIDFIELD SUPPORTS THE MAN ON THE BALL: one ahead of it, one
       * level, one behind, and offset to the side so he is a passing
       * angle rather than a man standing in the same place.
       */
      case 'cm': {
        const rung = [11, -5, -15][Math.min(2, m.roleIndex)]
        const lean = [0.2, -0.24, 0.05][Math.min(2, m.roleIndex)]
        // 0.45 dragged the whole unit into the ball-s channel and left the
        // far side of the pitch with two men in it
        return place(m, clamp(ballUp + rung, 14, PITCH_X - 14), ballWide * 0.28 + lean)
      }
      /** a wide midfielder holds his touchline, high on the ball's side */
      case 'wm': {
        // AHEAD of the ball, both of them. The far one used to sit level
        // with it, so a side building from the back had only two men to
        // aim at -- the two strikers.
        const depth = clamp(ballUp + (near ? 12 : 6), 24, PITCH_X - 8)
        return place(m, depth, (flank || 1) * 0.74)
      }
      /**
       * COMPLEMENTARY RUNS. One forward goes beyond the last defender,
       * the other drops in to be found. Two strikers making the same run
       * is one striker twice.
       */
      case 'st':
      default: {
        const beyond = m.roleIndex % 2 === 0
        /**
         * A STRIKER PLAYS OFF THE LAST MAN, not off the ball.
         *
         * He used to stand sixteen metres ahead of the ball wherever
         * that happened to be, which left him eighteen metres short of
         * the defence when the through-ball came -- so the pass was
         * into space nobody was running into. What a forward actually
         * does is sit on the shoulder of the deepest defender: close
         * enough to be played in, the right side of him to be onside,
         * and he goes when the ball goes.
         */
        const offside = offsideLine(play, m.side)
        // on his shoulder, and never past it: see the runner rule above
        const depth = beyond
          ? clamp(Math.min(offside - 3, Math.max(ballUp + 4, 30)), 28, PITCH_X - 3)
          : clamp(ballUp - 2, 30, PITCH_X - 16)
        const across = beyond ? ballWide * 0.3 + (m.roleIndex ? 0.2 : -0.2) : ballWide * 0.55
        return place(m, depth, across)
      }
    }
  }

  // --------------------------------------------------------- out of possession
  /**
   * The block drops goal-side of the ball and narrows. How deep depends
   * on where the ball is, but it is a RELATIONSHIP, not a fixed offset --
   * a side defending on the halfway line is not standing on its own box.
   */
  const line = clamp(ballUp * 0.52 - 2, 6, 54)

  switch (m.role) {
    /** the back line: compact, goal-side, spread across the box */
    case 'cb': {
      const spread = m.roleOf > 1 ? [-0.26, 0, 0.26][Math.min(2, m.roleIndex)] : own * 0.5
      return place(m, line, spread + ballWide * 0.22)
    }
    /**
     * WING-BACKS RECOVER. This is the 5-3-2: they come back into the
     * defensive line and tuck in off the touchline. In the recovery
     * moment right after losing it they are sprinting, which the mover
     * shows because the target has moved forty metres and he cannot get
     * there instantly.
     */
    case 'wb':
      return place(m, line + (fresh ? 4 : 0), (flank || (m.roleIndex % 2 ? 1 : -1)) * 0.56 + ballWide * 0.12)
    /** the three in front protect the middle, between the ball and goal */
    case 'cm': {
      const rung = [16, 13, 10][Math.min(2, m.roleIndex)]
      const lean = [-0.2, 0.2, 0][Math.min(2, m.roleIndex)]
      return place(m, clamp(line + rung, 10, 66), ballWide * 0.3 + lean)
    }
    /** a wide midfielder comes in to make a four, or five, across */
    case 'wm':
      return place(m, clamp(line + 14, 10, 70), (flank || 1) * 0.5 + ballWide * 0.2)
    /**
     * FORWARDS PRESS OR SCREEN, by how far forward the side is told to
     * play. An attacking side hunts the ball; a defensive one stands in
     * the passing lane and waits.
     */
    case 'st':
    default: {
      const hunt = play.press[m.side]
      const depth = clamp(ballUp - 6 + (1 - hunt) * 22, 20, PITCH_X - 10)
      return place(m, depth, ballWide * hunt * 0.5 + (m.roleIndex % 2 ? 0.16 : -0.16))
    }
  }
}


/**
 * Nobody stands on anybody. The push is CAPPED per frame, because an
 * instant correction is a teleport by another name: uncapped it put men on
 * screen at 14 m/s while every other part of this module was holding them
 * to 8. The same mistake was made once before, in matchSim.
 */
function unstack(men: PlayMan[], dt: number) {
  const ROOM = 2.8
  /**
   * The budget is PER MAN, not per pair. Capping each pair separately let
   * a man standing among three others be shoved three times in one frame
   * -- which is how a 8.2 m/s runner was measured at 14.2. The shoves are
   * summed first and then clamped once.
   */
  const MOST = 6 * dt
  const push = men.map(() => ({ x: 0, y: 0 }))

  for (let i = 0; i < men.length; i++) {
    for (let j = i + 1; j < men.length; j++) {
      const a = men[i], b = men[j]
      const dx = b.x - a.x, dy = b.y - a.y
      const d = Math.hypot(dx, dy)
      if (d >= ROOM || d === 0) continue
      const by = (ROOM - d) * 0.25
      const ux = dx / d, uy = dy / d
      push[i].x -= ux * by; push[i].y -= uy * by
      push[j].x += ux * by; push[j].y += uy * by
    }
  }

  for (let i = 0; i < men.length; i++) {
    const p = push[i]
    const len = Math.hypot(p.x, p.y)
    if (len === 0) continue
    const t = Math.min(1, MOST / len)
    /**
     * The bounds are the PITCH, not an inset. Clamping to 0.5 snapped a
     * keeper standing on his goal line -- legitimately at x = 0 because a
     * shot ends there -- half a metre sideways in a single frame, which
     * the audit read, correctly, as 14 m/s.
     */
    men[i].x = clamp(men[i].x + p.x * t, 0, PITCH_X)
    men[i].y = clamp(men[i].y + p.y * t, 0, PITCH_Y)
  }
}
/** the fastest a man moves, metres a second */
const TOP_SPEED = 8.2

/**
 * THE SHAPE KEEPS BREATHING WHEN THERE IS NO BALL TO CHASE (chat 45).
 *
 * Measured on a real match: the engine writes 71 moments for 90 minutes
 * and 57 of those minutes sit inside a gap of two or more, so for about
 * two thirds of a match the pitch has no football to animate. During a
 * gap the ball does not move, station() is a pure function of the ball,
 * and every man therefore runs to a CONSTANT target and stops dead
 * within a centimetre of it. Twenty-two men holding fixed points is a
 * photograph, which is what Ola saw: the clock ran 25' to 29' while
 * nothing on the pitch moved at all.
 *
 * WHAT THIS IS NOT. The first idea was to give each man his own
 * oscillation. Ola, rightly: "making 22 players oscillate repeatedly
 * could look artificial... I want realistic formation adjustments, not
 * players simply shaking". Twenty-two independent wobbles is a fidgeting
 * crowd, not a football team.
 *
 * SO THE SIDE MOVES AS A SIDE. Two slow figures per team -- one up and
 * down the pitch, one across it -- on different periods so the pair
 * never repeats as an obvious loop, and the two teams out of step with
 * each other. Every man reads the SAME two numbers, so the shape holds
 * and translates rather than deforming: a back line stepping up and
 * dropping off, the block sliding towards the ball side. The line it
 * weighs most heavily is the defence, which is the line that actually
 * holds a shape; the forwards drift least.
 *
 * It returns to base rather than wandering: the longest gap measured was
 * twenty-four seconds, and anything that accumulated would leave men out
 * of position by the time real football resumed -- which would then look
 * like a teleport when the next passage snapped them back.
 *
 * The ball is never touched, and neither is any outcome. This is the
 * second between the moments the engine wrote, not a moment of its own.
 */
function breathe(play: Play, m: PlayMan): { x: number; y: number } {
  if (m.role === 'gk') return { x: 0, y: 0 }
  const t = play.sinceTurnover
  const dir = m.side === 'home' ? 1 : -1
  // the two sides are not in step with one another
  const ph = m.side === 'home' ? 0 : 1.7
  // up and down the pitch: the line steps up, then drops off
  const up = Math.sin(t * 0.42 + ph) * 1.7
  // and across it, on a period that does not divide the first
  const across = Math.sin(t * 0.27 + ph + 2.1) * 1.2
  // a back line holds a line; a forward wanders his own way, less
  const weight = m.role === 'cb' ? 1 : m.role === 'wb' ? 0.9
    : m.role === 'cm' ? 0.75 : m.role === 'wm' ? 0.7 : 0.45
  return { x: dir * up * weight, y: across * weight }
}

export function step(play: Play, dt: number) {
  if (dt <= 0) return
  const scaled = dt * play.rate

  /**
   * THE CLOCK ON THE TRANSITION. A side that has just won the ball is
   * breaking; a side that has just lost it is running back. Both are
   * over in a couple of seconds, and both look nothing like the settled
   * phases, so the model needs to know how long ago it happened.
   */
  const was = play.holding
  play.sinceTurnover += scaled

  // ---------------------------------------------------------------- the ball
  const a: Action | undefined = play.actions[play.at]
  if (a) {
    play.t += scaled
    const span = Math.max(0.05, a.seconds)
    const k = clamp(play.t / span, 0, 1)
    // ease a travelling ball slightly: it leaves the foot fast and slows
    /**
     * A struck ball does slow down, but the old curve, 1-(1-k)^2, left
     * the foot at exactly twice its average speed -- a 40 m pass peaking
     * near 55 m/s, which is not a pass, it is a jump. This peaks at 1.3x.
     */
    const e = movesBall(a.kind) ? k * (1 + 0.3 * (1 - k)) : k

    if (movesBall(a.kind)) {
      play.ball = {
        x: a.from.x + (a.to.x - a.from.x) * e,
        y: a.from.y + (a.to.y - a.from.y) * e,
      }
      play.holder = k < 1 ? null : (a.target ?? a.actor)
      play.holding = a.side
    } else {
      // a man going TO the ball: the ball waits, he arrives
      play.holding = a.kind === 'press' ? play.holding : a.side
      if (a.kind === 'save' || a.kind === 'block') {
        /**
         * A PARRY IS THE BALL TRAVELLING. It used to appear at the
         * parry spot the instant the action finished -- up to twenty
         * metres in one frame. The keeper gets a hand to it and it goes
         * somewhere; both take the same moment.
         */
        play.ball = {
          x: play.ballAt0.x + (a.to.x - play.ballAt0.x) * k,
          y: play.ballAt0.y + (a.to.y - play.ballAt0.y) * k,
        }
        if (k >= 1) { play.holder = a.actor; play.holding = a.side }
      } else if (k >= 1 && (a.kind === 'recover' || a.kind === 'restart')) {
        play.ball = { ...a.to }
        play.holder = a.actor
        play.holding = a.side
      }
    }

    /**
     * THE GOAL FLAG IS A MOMENT, not a latch. It used to be set when the
     * goal action was reached and left true for the rest of the
     * sequence -- which now includes the walk back to the centre circle,
     * so the pitch claimed a goal was being scored while the ball sat on
     * the halfway line. It is true while the ball is over the line and
     * for a second after, and that is all.
     */
    play.scored = a.kind === 'goal' && play.t < a.seconds + 1

    if (play.t >= span) {
      play.t -= span
      play.at++
      play.ballAt0 = { ...play.ball }
      play.done++
      if (play.at >= play.actions.length) {
        // hold the final picture rather than snapping anywhere
        play.at = play.actions.length
      }
    }
  }

  // ------------------------------------------------------------- the players
  const before = play.men.map((m) => ({ x: m.x, y: m.y }))
  /**
   * The side is placed before anybody moves. Doing it per man, inside
   * the loop, would have each one claiming against half-updated
   * positions and the answer would depend on the order of the array.
   */
  const homeClaims = claimSpaces(play, 'home')
  const awayClaims = claimSpaces(play, 'away')
  /**
   * The claim says what he answers for; the relations say where that
   * puts him this instant. Applied per side, after both have claimed,
   * so marking can see the men it is marking.
   */
  applyRelations(play, 'home', homeClaims)
  applyRelations(play, 'away', awayClaims)
  play.claims = new Map([...homeClaims, ...awayClaims])

  const live = play.actions[Math.min(play.at, play.actions.length - 1)]
  const next = play.actions[Math.min(play.at, play.actions.length - 1) + 1]
  for (const m of play.men) {
    let to = station(play, m)

    if (live) {
      /**
       * THE MEN IN THE ACTION go where the action says, which is the whole
       * point: the ball arrives at a man because the man is there, not
       * because the ball was aimed at a coordinate that happens to be near
       * somebody.
       */
      if (m.name === live.actor) {
        /**
         * A MAN WHO HAS STRUCK THE BALL DOES NOT CHASE IT (chat 45).
         *
         * Every ball-moving kind sent its actor after the ball, and only
         * two of them should: carry and dribble, where he is running
         * with it. The rest he has released. Measured over twelve
         * matches, the man who crossed it then travelled 13.9 m along
         * its path, the passer 12.0 m, and the keeper taking the ball
         * back to the centre spot after conceding sprinted 26 m off his
         * line at 8.2 m/s -- which is what Ola saw.
         *
         * He falls back to `to`, which is station(play, m), his ordinary
         * tactical position. NOT to live.from: that is where he is
         * standing already, so it would tell him to hold still for the
         * whole action -- 3.75 s of it after a goal -- and a frozen man
         * is the fault we have been removing, not one to add.
         *
         * The ball is untouched by this. It is interpolated from
         * a.from to a.to in the branch above, which never reads a man's
         * position, so every trajectory and every arrival is the same.
         */
        const withBall = live.kind === 'carry' || live.kind === 'dribble'
        to = withBall
          ? { x: play.ball.x, y: play.ball.y }
          : movesBall(live.kind)
            ? to
            : { x: live.to.x, y: live.to.y }
      } else if (m.name === live.target && movesBall(live.kind)) {
        // the receiver is already going to meet it
        to = { x: live.to.x, y: live.to.y }
      } else if (next && m.name === next.target && movesBall(next.kind)) {
        /**
         * HE STARTS HIS RUN BEFORE THE BALL IS PLAYED.
         *
         * A man only began moving towards a pass once the pass had been
         * struck, so at the moment a through-ball was played the runner
         * was twenty-four metres behind the last defender and the ball
         * was going into space nobody was attacking. That is not a
         * timing problem in the pass; it is a forward who had not set
         * off. He goes when he sees it coming.
         */
        to = { x: next.to.x, y: next.to.y }
      } else if (m.side !== live.side && m.line > 0) {
        /**
         * DEFENDING, which Ola asked for by name. The nearest defender
         * closes the ball down; the next nearest tucks in behind him to
         * cover; everyone else holds the line. Without this the side out of
         * possession just drifted, and a goal looked unopposed.
         */
        const d = Math.hypot(m.x - play.ball.x, m.y - play.ball.y)
        if (d < 22) {
          const defs = play.men.filter((o) => o.side === m.side && o.line > 0)
          const near = (o: { x: number; y: number }) =>
            Math.hypot(o.x - play.ball.x, o.y - play.ball.y)
          const closest = defs.reduce((best, o) => (near(o) < near(best) ? o : best))
          if (closest.name === m.name) {
            // go and get it
            to = { x: play.ball.x, y: play.ball.y }
          } else if (d < 14) {
            /**
             * ONE MAN COVERS, NOT EVERY MAN WITHIN FOURTEEN METRES.
             *
             * The line above this branch has always said "the next
             * nearest tucks in behind him to cover; everyone else holds
             * the line", and the code did no such thing: every defender
             * inside 14 m was sent to the same single coordinate. Across
             * four formations and 300,000 frames, two or more men shared
             * that one point in 39-43% of frames, three or more in
             * 22-26%, and as many as nine at once.
             *
             * It is worst exactly where Ola saw it. The point is 22% of
             * the way from the ball to the defenders' own goal, so the
             * offset shrinks as the ball nears the goal: with the ball
             * at (4,34) the shared target was (3.1,34), a metre off the
             * ball and on the goal line. Three men sprinting there at
             * top speed is the knot in the recording at 0:58 and 3:54.
             *
             * So the second nearest covers, and the rest fall through to
             * `to` -- which is station() as adjusted by claimSpaces and
             * applyRelations, i.e. their line and their man. That is
             * what the comment promised.
             */
            const rest = defs.filter((o) => o.name !== closest.name)
            const cover = rest.length
              ? rest.reduce((best, o) => (near(o) < near(best) ? o : best))
              : null
            if (cover && cover.name === m.name) {
              const g = goalOf(m.side === 'home' ? 'away' : 'home')
              to = {
                x: play.ball.x + (g.x - play.ball.x) * 0.22,
                y: play.ball.y + (g.y - play.ball.y) * 0.22,
              }
            }
          }
        }
      }
    }

    /**
     * Only while the account has run out. With football running, station()
     * is already moving under the ball and this would fight it.
     */
    if (play.at >= play.actions.length) {
      const b = breathe(play, m)
      to = { x: to.x + b.x, y: to.y + b.y }
    }

    m.goX = to.x
    m.goY = to.y

    // move him there, never faster than a man runs
    const dx = m.goX - m.x
    const dy = m.goY - m.y
    const d = Math.hypot(dx, dy)
    if (d > 0.01) {
      // he eases off as he arrives rather than stopping dead
      const want = Math.min(TOP_SPEED, d * 2.2)
      const go = Math.min(d, want * scaled)
      m.x += (dx / d) * go
      m.y += (dy / d) * go
      m.speed = go / Math.max(0.0001, dt)
    } else {
      m.speed = 0
    }
  }

  if (play.holding !== was) play.sinceTurnover = 0

  unstack(play.men, dt)

  /**
   * ONE SPEED LIMIT, APPLIED LAST. Moving towards a target and being
   * shoved out of a crowd are two displacements, and clamping them
   * separately let them add up. The shove was also losing: it was
   * allowed 2.5 m/s against a mover doing 8, so men walked through each
   * other to reach the same spot -- 18% of pairs inside a metre and a
   * half. It gets 6 m/s now and the total is capped once.
   */
  const LIMIT = 10 * dt
  for (let i = 0; i < play.men.length; i++) {
    const m = play.men[i]
    const dx = m.x - before[i].x
    const dy = m.y - before[i].y
    const d = Math.hypot(dx, dy)
    if (d > LIMIT) {
      const t = LIMIT / d
      m.x = before[i].x + dx * t
      m.y = before[i].y + dy * t
    }
    m.speed = Math.hypot(m.x - before[i].x, m.y - before[i].y) / dt
  }
}

/** has the account been played out? */
export function finished(play: Play) {
  return play.at >= play.actions.length
}

/**
 * BOTH SIDES RETURN TO THEIR OWN HALF FOR A KICK-OFF (chat 45).
 *
 * The renderer never repositions anybody between passages -- by design,
 * so the men flow from one phase into the next. That is right for every
 * restart except the two that are not restarts of play but restarts of
 * the MATCH: a kick-off after a goal, and the second half.
 *
 * Ola, watching his second half begin: "the players appear to retain
 * their previous positions. There is no clearly visible second-half
 * kick-off from the centre." They were wherever the 47th minute's save
 * had left them, all twenty-two inside one penalty area, while the ball
 * sat on the centre spot.
 *
 * Letting them run back under their own power would take seven seconds
 * at a sprint, and Ola was explicit: a controlled reset, not "22 players
 * sprinting back". So they GLIDE to their stations over the dead ball,
 * finishing exactly when the window closes -- a deliberate-looking
 * formation reset while the celebration is up and the ball is dead,
 * rather than a jump mid-play.
 *
 * `left` is how long the reset has to run. Speed is recomputed each
 * frame from the distance still to cover, so it arrives on time however
 * far anyone had to come, and eases out naturally as the gap closes.
 */
export function formUp(play: Play, dt: number, left: number): boolean {
  let settled = true
  const share = left > dt ? dt / left : 1
  for (const m of play.men) {
    const dx = m.baseX - m.x
    const dy = m.baseY - m.y
    const d = Math.hypot(dx, dy)
    if (d < 0.05) { m.speed = 0; continue }
    settled = false
    m.x += dx * share
    m.y += dy * share
    m.speed = (d * share) / Math.max(0.0001, dt)
  }
  return settled
}

/** is this passage a restart of the MATCH -- a kick-off from the centre spot? */
export function isKickoff(seq: { actions: { kind: string; to: Spot }[] }): boolean {
  const a = seq.actions[0]
  if (!a || a.kind !== 'restart') return false
  return Math.abs(a.to.x - PITCH_X / 2) < 2 && Math.abs(a.to.y - PITCH_Y / 2) < 2
}
