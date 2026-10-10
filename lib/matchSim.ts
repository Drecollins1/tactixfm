/**
 * Tactix FM — a football match, simulated to be watched
 *
 * WHY THIS EXISTS (chat 43, Ola: "the players are actually moving, chasing the
 * ball, we can see physical passes, looks like real football, yours is too
 * boring")
 *
 * He was right, and the reason was structural rather than cosmetic. The match
 * engine emits one event a minute -- a goal at the 34th, a corner at the 35th
 * -- and carries no ball and no possession between them. So the pitch had
 * nothing to draw. It invented a spot for each event and slid the ball between
 * them, and moved the players as a formation translated by a fraction of where
 * that invented ball was. There were no passes because there was nothing to
 * pass; no pressing because nobody held the ball; no transition because
 * possession did not exist.
 *
 * This is the missing thing: an actual simulation. Players have velocity and
 * steer towards what their job in this phase asks of them. The ball is carried
 * by somebody, passed to somebody, and can be cut out on the way. The side in
 * possession stretches and supports; the side without it presses and recovers.
 *
 * WHAT IT IS NOT
 *
 * It does not decide the match. lib/engine/match-engine.ts does that, and
 * keeps doing it: goals, shots, cards and the result are its business and are
 * unchanged, along with every number fitted into it -- 2.66 goals a match,
 * formations level within 1.1 points, the tactic ring, the morale swing.
 *
 * This simulation is told the ending. "A shot saved, by the home side, here."
 * It then plays the ten seconds before it, honestly, and arrives there. What
 * you watch is real football that cannot contradict the result.
 *
 * THE ARITHMETIC THAT SHAPES IT
 *
 * A match minute is four seconds, which is fifteen times life. A sprinting
 * footballer covers eight metres a second, so at fifteen times he crosses the
 * pitch in under a second and a half: nothing drawn at that speed can look
 * like football. Football Manager, measured off a recording, runs its action
 * at TWICE real time and skips what is between.
 *
 * So each of these passages plays about ten match-seconds at two and a half
 * times, and the minute around it is not drawn. A pass is a pass, a run is a
 * run, and the cut between passages is what every broadcast does.
 *
 * DETERMINISTIC. Same seed, same passage, every time and on every device: the
 * clock is a fixed step, nothing reads Date.now, and the only randomness comes
 * from the seed. A manager who reloads sees the same football.
 */

import { W, H, clampN, seeded } from './pitchMotion'

/** metres to pixels: the pitch is 105 m long and drawn 680 wide */
const PX = W / 105

/** how much faster than life the passage runs */
export const SPEED_UP = 2.5

/** seconds of football in one passage, before the cut */
export const PASSAGE = 10

export type Side = 'home' | 'away'

export type Man = {
  side: Side
  /** 0 keeper, 1 defence, 2 midfield, 3 attack */
  line: number
  /** where he stands when nothing is happening, in pitch coordinates */
  baseX: number
  baseY: number
  x: number
  y: number
  vx: number
  vy: number
  /** his flat-out speed, in pixels a second of SIMULATED time */
  top: number
  /** how willing he is to leave his post: a full-back overlaps, a keeper does not */
  roam: number
}

export type Ball = {
  x: number
  y: number
  vx: number
  vy: number
  /** index into men, or null while it is travelling or loose */
  owner: number | null
  /** ticks until the man who just passed may touch it again */
  cooling: number
  /** who the pass was aimed at: he goes to meet it, which is how a pass works */
  meantFor: number | null
}

export type Sim = {
  men: Man[]
  ball: Ball
  /**
   * Whose moment this passage is, from the engine. Fixed for the passage.
   */
  attacking: Side
  /**
   * Who actually has the ball at this instant, which is a different thing and
   * is what the shape should answer to. A defender winning it and playing out
   * is the transition that was missing entirely before.
   */
  holding: Side
  /** seconds played of this passage */
  t: number
  /** where this passage has to finish, because the engine says so */
  endX: number
  endY: number
  /** the event the passage is heading for, so the last act can be a shot */
  endType: string
  seconds: number
  rnd: () => number
  /** set once the passage has delivered its ending */
  done: boolean
  /** the last act is under way: the ball is being put where the engine said */
  closing: boolean
}

export type Shape = { def: number; mid: number; fwd: number }

/** how wide a line stands, as a share of the pitch (same rule as the flat view) */
function lineWidth(group: 'def' | 'mid' | 'fwd', n: number): number {
  if (group === 'fwd') return n <= 1 ? 0 : n === 2 ? 0.34 : 0.78
  if (group === 'def') return n <= 2 ? 0.34 : n === 3 ? 0.52 : 0.92
  return n <= 2 ? 0.4 : n === 3 ? 0.6 : 0.94
}

/**
 * The eleven, in their shape, for a side attacking to the right. Depth is
 * given as a share of the pitch so the whole side can be pushed up or dropped
 * off as one without the lines losing their spacing.
 */
function eleven(shape: Shape, side: Side, rnd: () => number): Man[] {
  const rightward = side === 'home'
  const out: Man[] = []

  const place = (depth: number, n: number, group: 'def' | 'mid' | 'fwd', line: number) => {
    const width = lineWidth(group, n) * (H - 90)
    const top = H / 2 - width / 2
    for (let i = 0; i < n; i++) {
      const y = n === 1 ? H / 2 : top + (width / (n - 1)) * i
      const x = rightward ? depth * W : (1 - depth) * W
      // a wide player roams more than a centre-back, a keeper hardly at all
      const wide = n > 1 && (i === 0 || i === n - 1)
      out.push({
        side,
        line,
        baseX: x,
        baseY: y,
        x,
        y,
        vx: 0,
        vy: 0,
        top: (62 + rnd() * 16) * PX * 0.1,
        roam: line === 0 ? 0.06 : line === 1 ? (wide ? 0.85 : 0.5) : line === 2 ? 0.95 : 1,
      })
    }
  }

  out.push({
    side, line: 0,
    baseX: rightward ? 0.045 * W : 0.955 * W, baseY: H / 2,
    x: rightward ? 0.045 * W : 0.955 * W, y: H / 2,
    vx: 0, vy: 0, top: 55 * PX * 0.1, roam: 0.06,
  })
  place(0.2, shape.def, 'def', 1)
  place(0.38, shape.mid, 'mid', 2)
  place(0.55, shape.fwd, 'fwd', 3)
  return out
}

/** which way this side attacks: +1 towards x = W, -1 towards x = 0 */
const forward = (s: Side) => (s === 'home' ? 1 : -1)

/**
 * Set up a passage of play that must end with `endType` at (endX, endY).
 *
 * It starts the ball a sensible distance back from the ending, in the
 * attacking side's own territory, so there is somewhere to come from. Both
 * sides are arranged around that starting point rather than at kickoff
 * positions, because this is a passage out of a match in progress.
 */
export function startPassage(opts: {
  homeShape: Shape
  awayShape: Shape
  attacking: Side
  endX: number
  endY: number
  endType: string
  seed: number
  seconds?: number
}): Sim {
  const rnd = seeded(opts.seed)
  const men = [...eleven(opts.homeShape, 'home', rnd), ...eleven(opts.awayShape, 'away', rnd)]

  const dir = forward(opts.attacking)
  // start the move 30 to 50 metres behind where it ends
  const back = (30 + rnd() * 20) * PX
  const startX = clampN(opts.endX - dir * back, 30, W - 30)
  const startY = clampN(opts.endY + (rnd() - 0.5) * 120, 30, H - 30)

  const sim: Sim = {
    men,
    ball: { x: startX, y: startY, vx: 0, vy: 0, owner: null, cooling: 0, meantFor: null },
    attacking: opts.attacking,
    holding: opts.attacking,
    t: 0,
    endX: opts.endX,
    endY: opts.endY,
    endType: opts.endType,
    seconds: opts.seconds ?? PASSAGE,
    rnd,
    done: false,
    closing: false,
  }

  // shift everybody to where they would be with the ball here, then give it to
  // the nearest attacker so the passage opens with somebody on it
  for (const m of men) {
    const want = post(sim, m)
    m.x = want.x
    m.y = want.y
  }
  let best = -1
  let bestD = Infinity
  men.forEach((m, i) => {
    if (m.side !== opts.attacking || m.line === 0) return
    const d = (m.x - startX) ** 2 + (m.y - startY) ** 2
    if (d < bestD) {
      bestD = d
      best = i
    }
  })
  if (best >= 0) {
    sim.ball.owner = best
    sim.ball.x = men[best].x
    sim.ball.y = men[best].y
  }
  return sim
}

/**
 * WHERE A MAN SHOULD BE, given the ball and what his side is doing.
 *
 * This is the heart of it, and it is what the old renderer had no way to ask:
 * a job in the current phase rather than a fraction of the ball's position.
 *
 *   in possession  the side stretches. Forwards push beyond the ball, wide men
 *                  hug the touchline, midfielders square up to offer a pass,
 *                  the back line steps up to keep the team compact.
 *   out of it      the side compresses and drops. The line sits goal-side of
 *                  the ball, midfielders recover, and the nearest one or two
 *                  go to the ball -- handled separately, in press().
 */
function post(sim: Sim, m: Man): { x: number; y: number } {
  const b = sim.ball
  const mine = m.side === sim.holding
  const dir = forward(m.side)

  // how far up the pitch the ball is, for this man's side: 0 own goal, 1 theirs
  const up = dir > 0 ? b.x / W : 1 - b.x / W

  /**
   * The whole side slides up and down with the ball. In possession it goes
   * further, because a team on the ball stretches the pitch; without it the
   * side holds a line nearer its own goal.
   */
  const shift = mine ? (up - 0.45) * 0.55 : (up - 0.55) * 0.45
  const lineBoost = mine ? [0, 0.1, 0.16, 0.26][m.line] : [0, 0.04, 0.08, 0.1][m.line]

  let x = m.baseX + dir * (shift + lineBoost * (mine ? up : -0.2)) * W * m.roam
  // ...and squeezes towards the ball's channel, defenders more than attackers
  const pullY = mine ? 0.18 : 0.42
  let y = m.baseY + (b.y - H / 2) * pullY * m.roam

  // a keeper stays home, nudged along his line towards the ball
  if (m.line === 0) {
    x = m.baseX + dir * (up - 0.5) * 30
    y = H / 2 + (b.y - H / 2) * 0.28
  }

  return {
    x: clampN(x, 14, W - 14),
    y: clampN(y, 14, H - 14),
  }
}

/** the opponent nearest the ball, who goes to close it down */
function closestTo(sim: Sim, side: Side, x: number, y: number, skipKeeper = true): number {
  let best = -1
  let bestD = Infinity
  sim.men.forEach((m, i) => {
    if (m.side !== side) return
    if (skipKeeper && m.line === 0) return
    const d = (m.x - x) ** 2 + (m.y - y) ** 2
    if (d < bestD) {
      bestD = d
      best = i
    }
  })
  return best
}

/** move a man towards a point, with acceleration rather than teleporting */
function steer(m: Man, tx: number, ty: number, dt: number, urgency: number) {
  const dx = tx - m.x
  const dy = ty - m.y
  const d = Math.hypot(dx, dy)
  const speed = m.top * urgency
  // ease off as he arrives, so nobody oscillates around his target
  const want = d < 8 ? (d / 8) * speed : speed
  const wx = d > 0.001 ? (dx / d) * want : 0
  const wy = d > 0.001 ? (dy / d) * want : 0
  // acceleration limited: a footballer does not change direction instantly
  const accel = m.top * 2.4 * dt
  const ax = clampN(wx - m.vx, -accel, accel)
  const ay = clampN(wy - m.vy, -accel, accel)
  m.vx += ax
  m.vy += ay
}

/** nobody stands on anybody: a short-range shove, so the dots stay readable */
function separate(men: Man[], dt: number) {
  for (let i = 0; i < men.length; i++) {
    for (let j = i + 1; j < men.length; j++) {
      const a = men[i]
      const b = men[j]
      const dx = b.x - a.x
      const dy = b.y - a.y
      const d2 = dx * dx + dy * dy
      if (d2 > 26 * 26 || d2 < 0.01) continue
      const d = Math.sqrt(d2)
      const push = ((26 - d) / 26) * 140 * dt
      const ux = dx / d
      const uy = dy / d
      a.vx -= ux * push
      a.vy -= uy * push
      b.vx += ux * push
      b.vy += uy * push
    }
  }
}

/**
 * The man on the ball decides. He carries it towards goal, and every so often
 * looks up: is there a better man ahead of me, am I being closed down, am I
 * near enough to have a go?
 *
 * The passage has an ending it must reach, so his judgement is weighted
 * towards it -- a team-mate nearer the ending looks like a better option than
 * one who is not. He is not on rails: he can be tackled, his pass can be cut
 * out, and the ending simply arrives a little later.
 */
function onTheBall(sim: Sim, dt: number) {
  const b = sim.ball
  if (b.owner === null) return
  const me = sim.men[b.owner]
  const dir = forward(me.side)

  const chaser = closestTo(sim, me.side === 'home' ? 'away' : 'home', me.x, me.y)
  const pressure =
    chaser >= 0 ? Math.hypot(sim.men[chaser].x - me.x, sim.men[chaser].y - me.y) : 999

  /**
   * Where this man is trying to get to. The side whose moment it is heads for
   * the ending the engine decided; anybody else simply plays towards the goal
   * he is attacking, which is what makes a turnover look like a turnover.
   */
  const scripted = me.side === sim.attacking
  const cx = scripted ? sim.endX : me.side === 'home' ? W - 70 : 70
  const cy = scripted ? sim.endY : H / 2 + (me.y - H / 2) * 0.5

  const toEnd = Math.hypot(sim.endX - me.x, sim.endY - me.y)
  const late = sim.t > sim.seconds - 2.4


  // the man on the ball drives at it once the moment is close
  if (scripted && late) {
    steer(me, sim.endX, sim.endY, dt, 1)
    return
  }

  // carry it
  steer(me, cx, cy, dt, pressure < 26 ? 0.72 : 0.9)

  // being closed down, or just time to look up
  const wantsOut = pressure < 30 || sim.rnd() < dt * 0.85
  if (!wantsOut) return

  // the best man to pass to: ahead, free, and nearer the ending than I am
  let bestI = -1
  let bestScore = -Infinity
  sim.men.forEach((t, i) => {
    if (i === b.owner || t.side !== me.side || t.line === 0) return
    const dist = Math.hypot(t.x - me.x, t.y - me.y)
    if (dist < 40 || dist > 230) return
    const marker = closestTo(sim, me.side === 'home' ? 'away' : 'home', t.x, t.y)
    const free = marker >= 0 ? Math.hypot(sim.men[marker].x - t.x, sim.men[marker].y - t.y) : 999
    const progress = (Math.hypot(cx - me.x, cy - me.y) -
      Math.hypot(cx - t.x, cy - t.y)) / PX
    const score = progress * 1.6 + Math.min(free, 60) * 0.5 - dist * 0.05
    if (score > bestScore) {
      bestScore = score
      bestI = i
    }
  })

  if (bestI < 0) return
  const t = sim.men[bestI]
  // lead him: pass to where he will be, not where he is
  const lead = 0.22
  const tx = t.x + t.vx * lead
  const ty = t.y + t.vy * lead
  const dx = tx - b.x
  const dy = ty - b.y
  const d = Math.hypot(dx, dy) || 1
  const pace = clampN(d * 2.4, 150, 420)
  b.vx = (dx / d) * pace
  b.vy = (dy / d) * pace
  b.owner = null
  b.cooling = 0.22
  b.meantFor = bestI
  void dir
}

/** one fixed step of football */
export function step(sim: Sim, dt: number) {
  const b = sim.ball
  sim.t += dt
  if (b.cooling > 0) b.cooling -= dt

  /**
   * THE LAST ACT.
   *
   * The engine has already decided what happens and where -- a shot saved,
   * here -- and the picture is not allowed to disagree with the commentary
   * that is about to appear. So for the closing moment the ball is put on a
   * course that arrives exactly on time.
   *
   * It is the only part of the passage that is steered rather than played,
   * and it is the only part the engine genuinely knows. If the distance left
   * needs more than a sprint, it leaves the man's feet and travels as a
   * struck ball should; if not, he carries it there himself.
   */
  const LAST = 2.4
  if (!sim.done && sim.t > sim.seconds - LAST) {
    const left = Math.max(0.08, sim.seconds - sim.t)
    const dx = sim.endX - b.x
    const dy = sim.endY - b.y
    const d = Math.hypot(dx, dy)
    const need = d / left
    const sprint = 9 * PX
    sim.closing = true
    if (need > sprint || b.owner === null) {
      // struck, and travelling: no drag on it while it is going where it must
      b.owner = null
      b.meantFor = null
      b.cooling = 0.3
      b.vx = d > 0.01 ? (dx / d) * need : 0
      b.vy = d > 0.01 ? (dy / d) * need : 0
    }
    if (sim.t >= sim.seconds) {
      b.x = sim.endX
      b.y = sim.endY
      b.vx = 0
      b.vy = 0
      sim.done = true
    }
  }

  onTheBall(sim, dt)

  // ---- the ball ---------------------------------------------------------
  if (b.owner === null) {
    b.x += b.vx * dt
    b.y += b.vy * dt
    // rolling: it slows, but a pass has to reach the man it was hit at. The
    // closing ball is not slowed -- it has an appointment.
    if (!sim.closing) {
      const drag = Math.pow(0.72, dt)
      b.vx *= drag
      b.vy *= drag
    }
    b.x = clampN(b.x, 6, W - 6)
    b.y = clampN(b.y, 6, H - 6)

    // first man to it gets it, whoever he plays for -- that is an interception
    if (b.cooling <= 0 && !sim.done && !sim.closing) {
      let take = -1
      let takeD = 17
      sim.men.forEach((m, i) => {
        const d = Math.hypot(m.x - b.x, m.y - b.y)
        if (d < takeD) {
          takeD = d
          take = i
        }
      })
      if (take >= 0) {
        b.owner = take
        b.meantFor = null
        b.vx = 0
        b.vy = 0
        // whoever has it, his side is the one in possession now. This is the
        // transition the old renderer could not show, because it had no idea
        // who had the ball.
        sim.holding = sim.men[take].side
      }
    }
  } else {
    const me = sim.men[b.owner]
    b.x = me.x + me.vx * 0.06
    b.y = me.y + me.vy * 0.06
  }

  /**
   * THE BALL HAS TO GET BACK TO THE RIGHT SIDE.
   *
   * The engine already said this moment belongs to one side. A defender may
   * win it and play out -- that is the transition and it is worth watching --
   * but if he still has it with the clock nearly gone, the passage cannot
   * deliver what the commentary is about to say. So late on, the side whose
   * moment it is wins it back. Not scripted away: it simply happens, the way
   * a side chasing a goal forces a mistake.
   */
  if (!sim.done && sim.holding !== sim.attacking && sim.t > sim.seconds - 3.2) {
    const thief = closestTo(sim, sim.attacking, b.x, b.y)
    if (thief >= 0 && Math.hypot(sim.men[thief].x - b.x, sim.men[thief].y - b.y) < 30) {
      b.owner = thief
      b.meantFor = null
      b.vx = 0
      b.vy = 0
      sim.holding = sim.attacking
    }
  }

  // ---- the men ----------------------------------------------------------
  const defending: Side = sim.holding === 'home' ? 'away' : 'home'
  const presser = closestTo(sim, defending, b.x, b.y)
  const cover = (() => {
    let best = -1
    let bestD = Infinity
    sim.men.forEach((m, i) => {
      if (m.side !== defending || m.line === 0 || i === presser) return
      const d = (m.x - b.x) ** 2 + (m.y - b.y) ** 2
      if (d < bestD) {
        bestD = d
        best = i
      }
    })
    return best
  })()
  // whoever is nearest a loose ball goes for it, from either side
  const chaseLoose = b.owner === null ? closestTo(sim, sim.holding, b.x, b.y) : -1

  sim.men.forEach((m, i) => {
    if (i === b.owner) return

    if (b.owner === null && i === b.meantFor) {
      // the man it was hit at runs to meet it, which is what makes a pass a
      // pass rather than a ball rolling past somebody standing still
      steer(m, b.x + b.vx * 0.18, b.y + b.vy * 0.18, dt, 1)
    } else if (i === presser) {
      // close him down, hard, cutting the angle to goal
      const dir = forward(defending)
      steer(m, b.x - dir * 8, b.y, dt, 1)
    } else if (i === cover) {
      // the second man sits off, between the ball and goal
      const dir = forward(defending)
      steer(m, b.x - dir * 46, b.y * 0.7 + H / 2 * 0.3, dt, 0.82)
    } else if (i === chaseLoose) {
      steer(m, b.x, b.y, dt, 1)
    } else {
      const want = post(sim, m)
      // a forward making a run goes at it; a defender holding shape strolls
      const urgency = m.side === sim.holding ? (m.line === 3 ? 0.8 : 0.55) : 0.62
      steer(m, want.x, want.y, dt, urgency)
    }
  })

  separate(sim.men, dt)

  for (const m of sim.men) {
    m.x = clampN(m.x + m.vx * dt, 10, W - 10)
    m.y = clampN(m.y + m.vy * dt, 10, H - 10)
    // friction, so nobody drifts for ever once he stops steering
    const drag = Math.pow(0.1, dt)
    m.vx *= drag
    m.vy *= drag
  }
}
