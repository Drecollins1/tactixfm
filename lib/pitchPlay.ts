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
        x, y, goX: x, goY: y, speed: 0,
      })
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
  play.actions = seq.actions
  play.at = 0
  play.t = 0
  play.done = 0
  play.scored = false
  play.ballAt0 = { ...play.ball }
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
  const opens = seq.actions[0]
  if (opens && BALL_FROM_ACTOR.has(opens.kind)) play.ball = { ...opens.from }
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
function station(play: Play, m: PlayMan): { x: number; y: number } {
  const b = play.ball
  const mine = m.side === play.holding
  const dir = m.side === 'home' ? 1 : -1

  // a keeper stays on his line, drifting across with the ball
  if (m.line === 0) {
    const own = goalOf(m.side === 'home' ? 'away' : 'home')
    return {
      x: own.x + (m.side === 'home' ? 3.5 : -3.5),
      y: clamp(PITCH_Y / 2 + (b.y - PITCH_Y / 2) * 0.3, 20, PITCH_Y - 20),
    }
  }

  /**
   * A BLOCK, NOT ELEVEN TETHERS.
   *
   * This used to be `baseX + a small shift`: every man hung off his
   * formation slot and the whole side could move about twelve metres. Ola,
   * watching: "much of the visible movement is concentrated around the
   * ball; many other players remain close to their formation positions
   * while the action moves elsewhere." He was describing the tether.
   *
   * It is the other half of a mistake I made twice. The first renderer
   * pulled everybody towards the ball and made a huddle; I pulled the
   * coefficients right down and made a diagram. A real side is neither:
   * it is a BLOCK of three lines that travels up and down the pitch
   * together, keeps its shape, and is positioned by where the ball is
   * rather than by where the men started.
   *
   * So the back line is placed first, from the ball and the phase, and
   * everyone else is placed relative to IT. A man's slot now contributes
   * only his role -- left, centre or right, and which line he is in.
   */
  const ballUp = dir > 0 ? b.x : PITCH_X - b.x

  /**
   * Where the back line sits, measured up from his own goal. In
   * possession it pushes up and squeezes the pitch; out of possession it
   * drops goal-side of the ball and stays compact.
   */
  /**
   * A FRACTION of the ball rather than a fixed offset from it. Pinning
   * the line a set distance behind the ball dragged BOTH blocks onto it:
   * 87% of the twenty-two ended up in the ball-s half and the far side of
   * the pitch was deserted. A side does follow the ball up the pitch, but
   * it keeps a relationship with its own goal too.
   */
  const backLine = mine
    ? clamp(ballUp * 0.62 - 4, 14, PITCH_X - 46)
    : clamp(ballUp * 0.58, 6, PITCH_X - 34)

  // how far each line stands in front of the back line
  const ahead = mine ? [0, 0, 21, 38] : [0, 0, 15, 27]
  let along = backLine + ahead[m.line]

  /**
   * A FORWARD RUNS BEYOND THE BALL. Without this the front line sat level
   * with the man on it and no pass could ever be played forward into
   * anybody -- which is why the attacking movement read as sideways.
   */
  if (mine && m.line === 3) along = Math.max(along, ballUp + 5)
  if (mine && m.line === 2) along = Math.max(along, ballUp - 8)

  const x = dir > 0 ? along : PITCH_X - along

  /**
   * Width: his own role across the pitch, kept when his side has the ball
   * and narrowed when it does not, with the whole block shifted towards
   * the ball's channel. A side shifts across; it does not stand in one
   * column, which is what the first version did.
   */
  const role = (m.baseY - PITCH_Y / 2) / (PITCH_Y / 2)
  const spread = mine ? 1 : 0.74
  const across = mine ? 0.16 : 0.34
  let y = PITCH_Y / 2 + role * (PITCH_Y / 2 - 4) * spread + (b.y - PITCH_Y / 2) * across

  /**
   * AND DEFENDERS TRACK MEN, not the ball. Ola asked for players
   * "tracking runners instead of merely approaching the ball". A defender
   * out of possession looks for the nearest attacker in front of him and
   * takes up a position goal-side of him -- between his man and his own
   * goal, which is the whole job.
   */
  if (!mine && m.line === 1) {
    let mark: PlayMan | null = null
    let best = Infinity
    for (const o of play.men) {
      if (o.side === m.side || o.line < 2) continue
      const d = Math.hypot(o.x - x, o.y - y)
      if (d < best) {
        best = d
        mark = o
      }
    }
    if (mark && best < 30) {
      const own = goalOf(m.side === 'home' ? 'away' : 'home')
      const gx = mark.x + (own.x - mark.x) * 0.12
      const gy = mark.y + (own.y - mark.y) * 0.12
      // half his block position, half his man: he holds the line and marks
      return {
        x: clamp((x + gx) / 2, 1.5, PITCH_X - 1.5),
        y: clamp((y + gy) / 2, 1.5, PITCH_Y - 1.5),
      }
    }
  }

  return {
    x: clamp(x, 1.5, PITCH_X - 1.5),
    y: clamp(y, 1.5, PITCH_Y - 1.5),
  }
}

/**
 * Nobody stands on anybody. The push is CAPPED per frame, because an
 * instant correction is a teleport by another name: uncapped it put men on
 * screen at 14 m/s while every other part of this module was holding them
 * to 8. The same mistake was made once before, in matchSim.
 */
function unstack(men: PlayMan[], dt: number) {
  const ROOM = 2.4
  /**
   * The budget is PER MAN, not per pair. Capping each pair separately let
   * a man standing among three others be shoved three times in one frame
   * -- which is how a 8.2 m/s runner was measured at 14.2. The shoves are
   * summed first and then clamped once.
   */
  const MOST = 2.5 * dt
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

export function step(play: Play, dt: number) {
  if (dt <= 0) return
  const scaled = dt * play.rate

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
  const live = play.actions[Math.min(play.at, play.actions.length - 1)]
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
        to = movesBall(live.kind) ? { x: play.ball.x, y: play.ball.y } : { x: live.to.x, y: live.to.y }
      } else if (m.name === live.target && movesBall(live.kind)) {
        // the receiver is already going to meet it
        to = { x: live.to.x, y: live.to.y }
      } else if (m.side !== live.side && m.line > 0) {
        /**
         * DEFENDING, which Ola asked for by name. The nearest defender
         * closes the ball down; the next nearest tucks in behind him to
         * cover; everyone else holds the line. Without this the side out of
         * possession just drifted, and a goal looked unopposed.
         */
        const d = Math.hypot(m.x - play.ball.x, m.y - play.ball.y)
        if (d < 22) {
          const closest = play.men
            .filter((o) => o.side === m.side && o.line > 0)
            .reduce((best, o) =>
              Math.hypot(o.x - play.ball.x, o.y - play.ball.y) <
              Math.hypot(best.x - play.ball.x, best.y - play.ball.y) ? o : best)
          if (closest.name === m.name) {
            // go and get it
            to = { x: play.ball.x, y: play.ball.y }
          } else if (d < 14) {
            // cover the space between the ball and his own goal
            const g = goalOf(m.side === 'home' ? 'away' : 'home')
            to = {
              x: play.ball.x + (g.x - play.ball.x) * 0.22,
              y: play.ball.y + (g.y - play.ball.y) * 0.22,
            }
          }
        }
      }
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

  unstack(play.men, dt)
}

/** has the account been played out? */
export function finished(play: Play) {
  return play.at >= play.actions.length
}
