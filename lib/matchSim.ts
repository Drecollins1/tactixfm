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

export type TacticName = 'attacking' | 'balanced' | 'defensive' | 'counter'

/**
 * HOW A TACTIC LOOKS, rather than what it is worth.
 *
 * The engine already decides what each tactic is WORTH -- attacking multiplies
 * attack by 1.18 and defence by 0.88, and the four sit in a ring that was
 * balanced and measured. None of that changes here and none of it is read
 * here. This is only how the same choice should LOOK on the pitch, so that a
 * manager who switches at half time can see the difference rather than take
 * it on trust.
 *
 *   line    how far up the pitch the side sets itself
 *   press   how far from its own goal it will go to close you down
 *   direct  how much a pass is judged on progress rather than safety
 *   runs    how readily a forward gambles on getting in behind
 *   width   how far apart the side stands across the pitch
 *
 * Counter is the interesting one: it sits deep like a defensive side and
 * plays forward harder than an attacking one, which is the whole idea.
 */
export const PLAY: Record<TacticName, {
  line: number; press: number; direct: number; runs: number; width: number
}> = {
  attacking: { line: 0.11, press: 0.85, direct: 1.35, runs: 1.4, width: 1.14 },
  balanced: { line: 0, press: 0.55, direct: 1, runs: 1, width: 1 },
  defensive: { line: -0.11, press: 0.28, direct: 0.68, runs: 0.55, width: 0.86 },
  counter: { line: -0.07, press: 0.38, direct: 1.65, runs: 1.3, width: 0.94 },
}

const tacticOf = (t: string | undefined | null): TacticName =>
  t === 'attacking' || t === 'defensive' || t === 'counter' ? t : 'balanced'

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
  /** how much he gambles on a run in behind, fixed for the match */
  runs: number
  /** how long he has had the ball, so he does not pass it first touch every time */
  held: number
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
  /** what each side has been told to do */
  tactics: Record<Side, TacticName>
  seconds: number
  rnd: () => number
  /** set once the passage has delivered its ending */
  done: boolean
  /** the last act is under way: the ball is being put where the engine said */
  closing: boolean
}

export type Shape = { def: number; mid: number; fwd: number }

/**
 * How wide a line stands, as a share of the pitch.
 *
 * Widened (chat 43). Measured, the sides were using 52 metres of a 68 metre
 * pitch and the ball was near a touchline 16% of the time: there was no wing
 * play because nobody stood wide enough to have any.
 */
function lineWidth(group: 'def' | 'mid' | 'fwd', n: number): number {
  if (group === 'fwd') return n <= 1 ? 0 : n === 2 ? 0.44 : 0.9
  if (group === 'def') return n <= 2 ? 0.4 : n === 3 ? 0.62 : 0.98
  return n <= 2 ? 0.46 : n === 3 ? 0.7 : 0.98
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
    const width = lineWidth(group, n) * (H - 58)
    const top = H / 2 - width / 2
    /**
     * The away side stands half a slot across from the home side (chat 43).
     *
     * Both shapes used the same spacing from the same centre line, so every
     * home player ended up level with an away player and the pitch filled
     * with orange-and-blue couples -- which is what Ola saw in his recording
     * and what no measurement had caught. A defender stands in the gap
     * between two attackers, not on top of one.
     */
    const nudge = rightward || n < 2 ? 0 : width / (n - 1) / 2
    for (let i = 0; i < n; i++) {
      const y = n === 1 ? H / 2 : top + (width / (n - 1)) * i + nudge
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
        // 8.2 to 9.4 m/s flat out, which is a footballer. It was a third of
        // that, so "urgency 1" was a jog and nobody ever sprinted (measured:
        // 0% of the time at a sprint).
        top: (8.2 + rnd() * 1.2) * PX,
        roam: line === 0 ? 0.06 : line === 1 ? (wide ? 0.85 : 0.5) : line === 2 ? 0.95 : 1,
        runs: line === 3 ? rnd() : line === 2 ? rnd() * 0.5 : 0,
        held: 0,
      })
    }
  }

  out.push({
    side, line: 0,
    baseX: rightward ? 0.045 * W : 0.955 * W, baseY: H / 2,
    x: rightward ? 0.045 * W : 0.955 * W, y: H / 2,
    vx: 0, vy: 0, top: 7 * PX, roam: 0.06, runs: 0, held: 0,
  })
  /**
   * How far up the pitch each line stands at rest.
   *
   * These were 0.2, 0.38 and 0.55, which put the forwards barely past
   * halfway: the whole shape lived in the first half and both sides therefore
   * played inside two thirds of the pitch (measured: 66 metres of 105). A
   * side should span most of it, with the forward line in the opposition half.
   */
  place(0.23, shape.def, 'def', 1)
  place(0.46, shape.mid, 'mid', 2)
  place(0.69, shape.fwd, 'fwd', 3)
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
  homeTactic?: string | null
  awayTactic?: string | null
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
    tactics: { home: tacticOf(opts.homeTactic), away: tacticOf(opts.awayTactic) },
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
 * CARRY ON INTO THE NEXT MOMENT, without rebuilding anybody.
 *
 * Each moment used to start a brand new passage: twenty-two men created at
 * their formation posts and the ball put behind the move. On screen that is
 * the whole pitch teleporting every four seconds, which is exactly what it
 * looked like in Ola's recording of a live match -- and it is why the players
 * read as markers being rearranged rather than a team playing.
 *
 * So the men and the ball stay where they are. Only the thing being played
 * towards changes. The football is continuous for the whole match, and the
 * only discontinuity left is the one the engine genuinely has: a new moment
 * to head for.
 */
export function nextMoment(
  sim: Sim,
  opts: { attacking: Side; endX: number; endY: number; endType: string; seed: number },
): void {
  sim.attacking = opts.attacking
  sim.endX = opts.endX
  sim.endY = opts.endY
  sim.endType = opts.endType
  sim.t = 0
  sim.done = false
  sim.closing = false
  sim.rnd = seeded(opts.seed)

  /**
   * After a goal or a stoppage the ball genuinely does go back to the middle
   * or out of play, and pretending otherwise would contradict the engine. For
   * everything else it stays exactly where the last moment left it.
   */
  if (['goal', 'own_goal', 'penalty_goal'].includes(sim.endType)) return
  if (sim.ball.owner === null && Math.hypot(sim.ball.vx, sim.ball.vy) < 1) {
    // a dead ball: give it to the nearest man of the side the moment belongs to
    const take = closestTo(sim, opts.attacking, sim.ball.x, sim.ball.y)
    if (take >= 0) {
      sim.ball.owner = take
      sim.men[take].held = 0
      sim.holding = opts.attacking
    }
  }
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
  const tac = PLAY[sim.tactics[m.side]]
  const shift = (mine ? (up - 0.45) * 0.55 : (up - 0.55) * 0.45) + tac.line
  const lineBoost = mine ? [0, 0.1, 0.16, 0.26][m.line] : [0, 0.04, 0.08, 0.1][m.line]

  let x = m.baseX + dir * (shift + lineBoost * (mine ? up : -0.2)) * W * m.roam
  // ...and squeezes towards the ball's channel, defenders more than attackers
  /**
   * How far the side slides across towards the ball. It was 0.18 and 0.42,
   * which put 51% of the outfield men in the ball's third of the pitch -- the
   * huddle Ola saw in his recording. A defending side does shift across; it
   * does not all stand in one channel.
   */
  const pullY = mine ? 0.12 : 0.26
  let y = H / 2 + (m.baseY - H / 2) * tac.width + (b.y - H / 2) * pullY * m.roam

  /**
   * THE RUN IN BEHIND.
   *
   * Measured: a forward got beyond the last defender 0% of the time, because
   * the whole side was being slid up the pitch together and the last man slid
   * with it. Nobody was running into space because nothing told anybody to.
   *
   * So a forward whose side has the ball in the opposition half looks for the
   * space past the last defender. Not all of them, and not all the time --
   * `runs` is fixed per man, so one striker peels off while the other comes
   * short, which is what makes a passing option rather than a queue.
   */
  if (mine && m.line === 3 && up > 0.45 && m.runs * tac.runs > 0.45) {
    const theirs = sim.men.filter((o) => o.side !== m.side && o.line > 0)
    if (theirs.length) {
      const last = dir > 0 ? Math.max(...theirs.map((o) => o.x)) : Math.min(...theirs.map((o) => o.x))
      const beyond = last + dir * (4 + m.runs * 10) * PX
      x = dir > 0 ? Math.max(x, beyond) : Math.min(x, beyond)
      // and he goes to a channel rather than standing on the centre-back
      y = m.baseY + (b.y - H / 2) * 0.1
    }
  }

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

/**
 * Nobody stands on anybody.
 *
 * A shove alone was not enough -- measured, two men got within 0.2 metres,
 * which on screen is one dot on top of another. So the shove is harder AND
 * the overlap is taken out of their positions directly afterwards. A shove
 * can be overwhelmed by two men both steering at the same ball; moving them
 * apart cannot.
 */
const ROOM = 17
/** he notices somebody in his way before he walks into him */
const AWARE = 25

function separate(men: Man[], dt: number, px: number) {
  for (let i = 0; i < men.length; i++) {
    for (let j = i + 1; j < men.length; j++) {
      const a = men[i]
      const b = men[j]
      let dx = b.x - a.x
      let dy = b.y - a.y
      let d2 = dx * dx + dy * dy
      if (d2 > AWARE * AWARE) continue
      if (d2 < 0.01) {
        // exactly on top of each other: shift one, or the maths divides by nothing
        dx = 0.1
        dy = 0
        d2 = 0.01
      }
      const d = Math.sqrt(d2)
      const ux = dx / d
      const uy = dy / d
      const push = ((AWARE - d) / AWARE) * 620 * dt
      a.vx -= ux * push
      a.vy -= uy * push
      b.vx += ux * push
      b.vy += uy * push
      /**
       * And if they are genuinely overlapping, ease them apart -- never
       * faster than a slow walk, because correcting it in one step registered
       * as a man moving at 74 m/s and on screen is a twitch.
       */
      if (d >= ROOM) continue
      const fix = Math.min((ROOM - d) * 0.5, 1.1 * px * dt)
      a.x -= ux * fix
      a.y -= uy * fix
      b.x += ux * fix
      b.y += uy * fix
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

  /**
   * He keeps it for a moment before looking up. Measured, the ball was
   * leaving one man's feet every 0.4 seconds, which is pinball rather than
   * football -- the look-up was far too eager and a defender five metres away
   * counted as pressure.
   */
  me.held += dt
  if (me.held < 0.45) return
  const wantsOut = pressure < 22 || sim.rnd() < dt * 0.4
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
    /**
     * A direct side plays longer as well as more forward. Judging only on
     * progress made attacking sides pass SHORTER than defensive ones -- they
     * push so high that the nearest man is always close -- which is backwards
     * and was visible in the numbers before it was visible on the pitch.
     */
    const tac = PLAY[sim.tactics[me.side]]
    const score = progress * 1.6 * tac.direct +
      Math.min(free, 60) * 0.5 - dist * (0.05 - (tac.direct - 1) * 0.055)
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
        sim.men[take].held = 0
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

  /**
   * SHOWING FOR IT.
   *
   * The two nearest team-mates to the man on the ball stop holding their
   * post and take an angle off him -- one ahead and inside, one square and
   * behind. That is a triangle, and it is the difference between a side that
   * passes and eleven men standing where the formation told them to.
   *
   * Only two of them, and only near the ball: everybody else keeps the shape,
   * which is what stops it becoming a scrum.
   */
  const support: Map<number, { x: number; y: number }> = new Map()
  if (b.owner !== null) {
    const on = sim.men[b.owner]
    const dir = forward(on.side)
    const mates = sim.men
      .map((m, i) => ({ m, i, d: Math.hypot(m.x - on.x, m.y - on.y) }))
      .filter((q) => q.i !== b.owner && q.m.side === on.side && q.m.line > 0 && q.d < 190)
      .sort((p1, p2) => p1.d - p2.d)
      .slice(0, 2)

    /**
     * How far ahead the support goes is the tactic. A direct side pushes on
     * past him and asks for it long; a patient one comes short. Without this
     * the triangle was a fixed shape, so every pass was the same length and
     * directness could not show up however it was weighted -- the geometry
     * was deciding, not the instruction.
     */
    const reach = PLAY[sim.tactics[on.side]].direct
    mates.forEach((q, k) => {
      // one ahead on the far side of him, one short and wide the other way
      const ahead = k === 0 ? 1 : -0.55
      const across = (q.m.y >= on.y ? 1 : -1) * (k === 0 ? 1 : -1)
      support.set(q.i, {
        x: clampN(on.x + dir * ahead * 105 * reach, 20, W - 20),
        y: clampN(on.y + across * 95, 20, H - 20),
      })
    })
  }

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
      // the second man sits off, between the ball and goal -- further off the
      // less this side presses
      const dir = forward(defending)
      const off = 46 + (1 - PLAY[sim.tactics[defending]].press) * 55
      steer(m, b.x - dir * off, b.y * 0.7 + H / 2 * 0.3, dt, 0.82)
    } else if (i === chaseLoose) {
      steer(m, b.x, b.y, dt, 1)
    } else if (support.has(i)) {
      const q = support.get(i)!
      steer(m, q.x, q.y, dt, 0.85)
    } else {
      const want = post(sim, m)
      /**
       * A man running into space goes at it -- that is the whole point of the
       * run, and without it nobody ever reached a sprint (measured: 0%, then
       * 4%). A defender holding his shape strolls; one recovering goalside
       * gets back sharply.
       */
      const far = Math.hypot(want.x - m.x, want.y - m.y)
      const mine = m.side === sim.holding
      const urgency = mine
        ? m.line === 3
          ? far > 40
            ? 1
            : 0.8
          : far > 70
            ? 0.85
            : 0.55
        : far > 55
          ? 0.9
          : 0.62
      steer(m, want.x, want.y, dt, urgency)
    }
  })

  separate(sim.men, dt, PX)

  for (const m of sim.men) {
    /**
     * Nobody exceeds his own top speed, whatever the steering and the
     * shoving between them add up to. Without this the avoidance forces
     * stacked on top of a sprint and somebody hit 12 m/s, which no
     * footballer does.
     */
    const v = Math.hypot(m.vx, m.vy)
    const cap = m.top * 1.05
    if (v > cap) {
      m.vx = (m.vx / v) * cap
      m.vy = (m.vy / v) * cap
    }
    m.x = clampN(m.x + m.vx * dt, 10, W - 10)
    m.y = clampN(m.y + m.vy * dt, 10, H - 10)
    // friction, so nobody drifts for ever once he stops steering
    const drag = Math.pow(0.1, dt)
    m.vx *= drag
    m.vy *= drag
  }
}
