/**
 * Tactix FM — how the live pitch moves
 *
 * Pulled out of app/match/[id]/page.tsx (chat 43) so it can be measured. The
 * page is three thousand lines of React and none of this needs any of it: given
 * the two moments either side of now, these functions say where the ball is and
 * where twenty-two men should be standing. Pure, so sim/pitch.ts can run a whole
 * match through them and check the motion rather than anyone squinting at dots.
 *
 * WHAT THE PICTURE IS ALLOWED TO CLAIM
 *
 * The engine knows WHEN things happened and to WHOM, not where anybody stood.
 * So the pitch draws what is known -- the moment, its place, the man it belongs
 * to -- and fills the gaps with shape rather than invention. Every earlier
 * complaint about it ("the dots don't simulate properly") came from the parts
 * that were invented: a random detour between moments, a random wobble while
 * nothing happened, and a crowd of all twenty-two chasing the ball.
 */

export type Moment = {
  minute: number
  type: string
  team: 'home' | 'away' | null
  player: string | null
  commentary: string
  /**
   * The account of this minute (chat 44): the passes, the runs, the shot.
   * Optional because a match kicked off before chat 44 has none, and the
   * renderer must still draw those.
   */
  sequence?: import('./engine/narrative').Sequence
  /**
   * Football for a minute in which nothing happened (chat 45). It is
   * background: the pitch plays it, and nothing captions it.
   */
  filler?: boolean
}

export type Shape = { def: number; mid: number; fwd: number }

export const W = 680
export const H = 440
export const MID_X = W / 2
export const MID_Y = H / 2

export const clampN = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** Small seeded random, so the same moment always lands in the same spot. */
export function seeded(seed: number) {
  let t = seed >>> 0
  return () => {
    t += 0x6d2b79f5
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r)
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

export function keyOf(e: Moment) {
  let h = 7
  const k = `${e.minute}|${e.type}|${e.player ?? ''}|${e.team ?? ''}`
  for (let i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) >>> 0
  return h
}

/** Where each line stands for the home side, attacking right. */
const LINE_X = { def: 130, mid: 255, fwd: 360 }

/**
 * How wide each line stands, as a share of the pitch. Real shapes are not
 * spread evenly across the whole width: two strikers play close together in the
 * middle, three centre-backs stay central, and only full-backs and wide
 * midfielders hug the touchline. (chat 39, from Ola's test)
 */
export function lineWidth(group: 'def' | 'mid' | 'fwd', n: number): number {
  if (group === 'fwd') return n <= 1 ? 0 : n === 2 ? 0.34 : 0.78
  if (group === 'def') return n <= 2 ? 0.34 : n === 3 ? 0.52 : 0.92
  return n <= 2 ? 0.4 : n === 3 ? 0.6 : 0.94
}

export function shapePositions(shape: Shape): [number, number][] {
  const spread = (n: number, x: number, group: 'def' | 'mid' | 'fwd'): [number, number][] => {
    if (n === 1) return [[x, MID_Y]]
    const width = lineWidth(group, n) * (H - 80)
    const top = MID_Y - width / 2
    const step = width / (n - 1)
    return Array.from({ length: n }, (_, i) => [x, top + i * step] as [number, number])
  }
  return [
    [40, MID_Y],
    ...spread(shape.def, LINE_X.def, 'def'),
    ...spread(shape.mid, LINE_X.mid, 'mid'),
    ...spread(shape.fwd, LINE_X.fwd, 'fwd'),
  ]
}

/** Where on the pitch a moment happens. Home attacks to the right. */
export function spot(e: Moment | null): [number, number] {
  if (!e || e.team === null) return [MID_X, MID_Y]
  const rnd = seeded(keyOf(e))
  const right = e.team === 'home'
  const y = MID_Y + (rnd() - 0.5) * 160
  switch (e.type) {
    case 'goal':
    case 'own_goal':
    case 'penalty_goal':
      return [right ? W - 14 : 14, MID_Y + (rnd() - 0.5) * 30]
    case 'shot_saved':
    case 'shot_missed':
    case 'shot_blocked':
    case 'penalty_missed':
      return [right ? W - 85 : 85, y]
    case 'corner':
      return [right ? W - 12 : 12, rnd() < 0.5 ? 12 : H - 12]
    case 'offside':
      return [right ? W - 170 : 170, y]
    case 'attack':
      // build-up play in the other team's half
      return [right ? W - 230 : 230, y]
    case 'tackle':
      // the team that won the ball, in its own half
      return [right ? 200 : W - 200, y]
    case 'foul':
    case 'yellow_card':
    case 'red_card':
      // the team given the foul or card was defending, deep in its own half
      return [right ? 200 : W - 200, y]
    default:
      return [MID_X, MID_Y]
  }
}

/** the ball still sits on the moment being read out for this much of the gap */
export const HOLD = 0.45

/** struck, not passed: these arrive almost before the travel begins */
const FAST = new Set([
  'goal', 'own_goal', 'penalty_goal', 'penalty_missed',
  'shot_saved', 'shot_missed', 'shot_blocked',
])

/**
 * How the ball covers the ground between two moments. A shot and a throw-in
 * used to travel at the same even pace, which is part of why the picture looked
 * mechanical.
 */
export function pace(type: string | undefined, k: number): number {
  if (type && FAST.has(type)) return 1 - (1 - k) ** 3
  return k * k * (3 - 2 * k)
}

export type BallNow = { x: number; y: number; holding: boolean; restart: boolean }

/** Where the ball is at a given instant. */
export function ballAt(
  prev: Moment | null,
  next: Moment | null,
  prevAt: number,
  nextAt: number,
  at: number,
  restartUntil: number,
  frozen: boolean,
): BallNow {
  const a = spot(prev)
  const justScored = prev !== null && ['goal', 'own_goal', 'penalty_goal'].includes(prev.type)
  let restart = at < restartUntil
  let holding = true
  let x = a[0]
  let y = a[1]

  if (!frozen && next && nextAt > prevAt) {
    const b = spot(next)
    const t = clampN((at - prevAt) / (nextAt - prevAt), 0, 1)
    holding = t < HOLD
    if (justScored && t >= HOLD && t < 0.7) {
      // after a goal: back to the centre for the restart
      x = MID_X
      y = MID_Y
      restart = true
    } else if (t >= HOLD) {
      /**
       * STRAIGHT THERE (chat 42). The ball used to detour via a random point on
       * its way between two moments, so the path meant nothing and changed every
       * time. The only part of the picture genuinely known -- WHERE each moment
       * happened -- was being joined up by invention.
       */
      const from: [number, number] = justScored ? [MID_X, MID_Y] : a
      const start = justScored ? 0.7 : HOLD
      const k = pace(next.type, clampN((t - start) / (1 - start), 0, 1))
      x = lerp(from[0], b[0], k)
      y = lerp(from[1], b[1], k)
    }
  }

  if (restart) {
    x = MID_X
    y = MID_Y
  }
  return { x, y, holding, restart }
}

/** how far the block travels with the ball, by line: GK, DEF, MID, FWD */
const BLOCK_X = [0.1, 0.46, 0.54, 0.6]
const BLOCK_Y = [0.1, 0.26, 0.3, 0.3]
/** a defender holds a line behind the ball, a forward runs beyond it */
const AHEAD = [-150, -25, 45, 260]

export type Trait = {
  bx: number
  by: number
  line: number
  ownX: number
  ownY: number
  offX: number
  offY: number
  ownLimit: number
  edge: number
  /** how fast he closes on where he should be, per second */
  rate: number
}

/**
 * Each man's fixed habits, worked out once so nothing wanders between frames.
 * The spread on `rate` matters more than it looks: when every dot closed on its
 * spot at the same speed the whole side moved as one object, which is half of
 * why managers said "they all move together".
 */
export function traitsOf(shape: Shape, home: boolean): Trait[] {
  const lineOf = (i: number) => {
    if (i === 0) return 0
    if (i <= shape.def) return 1
    if (i <= shape.def + shape.mid) return 2
    return 3
  }
  return shapePositions(shape).map(([x, y], i) => {
    const own = seeded(i * 131 + (home ? 7 : 4001))
    const ownX = 0.88 + own() * 0.24
    const ownY = 0.85 + own() * 0.3
    const rate = 1.7 + own() * 2.6
    const offX = (own() - 0.5) * 22
    const offY = (own() - 0.5) * 18
    const ownLimit = (own() - 0.5) * 56
    return {
      bx: home ? x : W - x,
      by: y,
      line: lineOf(i),
      ownX,
      ownY,
      offX,
      offY,
      ownLimit,
      // his own touchline margin, or a whole line pins to one column
      edge: 16 + Math.abs(offX),
      rate,
    }
  })
}

/**
 * Where each shirt should be, for this position of the ball.
 *
 * A side holds its SHAPE and the shape moves; it does not dissolve into a crowd
 * round the ball. First the whole formation is TRANSLATED by a fraction of
 * where the ball is, so the side pushes up, drops off and shifts across
 * together. Only then does anyone leave the block to contest it.
 */
export function targetsAt(
  traits: Trait[],
  ball: { x: number; y: number },
  held: boolean,
  home: boolean,
  /**
   * How hard the side converges on the ball. The default holds the shape and
   * lets the nearest man contest it. Football Manager gathers far harder --
   * counted off a recording, about fourteen of the twenty outfield players
   * sit inside a third of the pitch -- so the highlight view asks for more.
   */
  gather = 1.45,
): { x: number; y: number }[] {
  const forward = home ? 1 : -1

  const spots = traits.map((t) => {
    const shiftX = held ? 0 : (ball.x - MID_X) * BLOCK_X[t.line] * t.ownX
    const shiftY = held ? 0 : (ball.y - MID_Y) * BLOCK_Y[t.line] * t.ownY
    let px = t.bx + shiftX + t.offX
    if (!held) {
      // his own limit, not one shared by the line, or the line comes out dead straight
      const limit = ball.x + forward * (AHEAD[t.line] + t.ownLimit)
      px = home ? Math.min(px, limit) : Math.max(px, limit)
    }
    return {
      x: clampN(px, t.edge, W - t.edge),
      y: clampN(t.by + shiftY + t.offY, t.edge, H - t.edge),
    }
  })

  if (held) return spots

  /**
   * WHO GOES FOR IT.
   *
   * This used to be the nearest two men, chosen outright. The trouble is that
   * the nearest two change as the ball travels, and at the moment they changed,
   * two dots were handed brand new targets and lurched. So the claim is now a
   * share rather than a rank: each man's pull falls away with his distance, so
   * when two swap places their pull crosses over smoothly and nothing jumps.
   *
   * Dividing by the total is what keeps the shape. A plain distance falloff
   * pulled the whole side in and they collapsed into a crowd, which is the
   * version managers called clumsy.
   */
  const TEMP = 60
  const CONTEST = gather
  const weight = spots.map((p, i) => {
    const d = Math.hypot(p.x - ball.x, p.y - ball.y)
    // the keeper leaves his line only when the ball is nearly on him, and the
    // gate opens gradually or he springs out of his goal at a threshold
    const gate = traits[i].line === 0 ? clampN((120 - d) / 60, 0, 1) : 1
    return Math.exp(-d / TEMP) * gate
  })
  const total = weight.reduce((s, v) => s + v, 0) || 1

  return spots.map((p, i) => {
    const t = traits[i]
    const pull = clampN((weight[i] / total) * CONTEST, 0, 0.82)
    return {
      x: clampN(p.x + (ball.x - p.x) * pull, t.edge, W - t.edge),
      y: clampN(p.y + (ball.y - p.y) * pull, t.edge, H - t.edge),
    }
  })
}

export type Pt = { x: number; y: number }

/**
 * A TOP SPEED (chat 43).
 *
 * There was none, and measuring found men crossing a third of the pitch in a
 * fifth of a second whenever the ball jumped between two distant moments.
 *
 * The figure is not a real footballer's. A match minute is played in four
 * seconds, so the picture already runs about fifteen times life, and capping
 * these dots at 9 m/s would leave the whole side crawling behind a ball it can
 * never reach. What matters instead is the eye: past roughly twelve pixels a
 * frame a dot stops reading as a thing that moved and starts reading as a thing
 * that was somewhere else. So the cap is drawn there -- fast enough to keep up
 * with play, slow enough that every run is a run.
 */
export const TOP_SPEED = 700

/**
 * Move each man towards where he should be. Shared by the live pitch and by
 * sim/pitch.ts on purpose: a measurement of motion the page does not actually
 * use would be worth nothing.
 */
export function follow(have: Pt[], want: Pt[], traits: Trait[], dt: number) {
  const most = TOP_SPEED * dt
  for (let i = 0; i < want.length && i < have.length; i++) {
    const f = 1 - Math.exp(-dt * traits[i].rate)
    let dx = (want[i].x - have[i].x) * f
    let dy = (want[i].y - have[i].y) * f
    const d = Math.hypot(dx, dy)
    if (d > most) {
      dx = (dx / d) * most
      dy = (dy / d) * most
    }
    have[i].x += dx
    have[i].y += dy
  }
}

/**
 * THE HIGHLIGHT BALL (chat 43)
 *
 * Measured off a Football Manager recording: during the action its clock runs
 * at TWICE real time -- eight match-seconds every four real seconds, dead
 * steady -- and between the action it skips fourteen match-minutes in ten.
 * It never animates a whole minute. It shows a few seconds around something
 * worth seeing and cuts to the next.
 *
 * Ours compresses everything uniformly at fifteen times and skips nothing, so
 * it has to draw sixty seconds of football in four from two known points. That
 * is why the ball slides thirty-five metres in a straight line: measured over
 * twelve real matches, the median journey, and 29% of them travel faster than
 * a struck ball.
 *
 * So this spends the same four seconds showing the LAST few seconds before the
 * moment instead of the whole minute leading to it: two or three short passes
 * ending exactly where the moment happens, each one a pass's distance at a
 * pass's pace. What came before is not drawn at all. A cut is honest -- it is
 * what every football broadcast does -- and an invented slide is not.
 *
 * The chain is seeded off the moment, so it is the same every time the page
 * polls and the same for everybody watching.
 */

/** how much of the window is the beat after the previous moment, before play restarts */
const AFTER = 0.18
/** of each pass, the share spent travelling; the rest the ball is at a player's feet */
const TRAVEL = 0.62

export type ChainBall = BallNow & { cut: boolean }

export function chainAt(
  prev: Moment | null,
  next: Moment | null,
  prevAt: number,
  nextAt: number,
  at: number,
  restartUntil: number,
  frozen: boolean,
): ChainBall {
  const still = ballAt(prev, next, prevAt, nextAt, at, restartUntil, frozen)
  if (frozen || !next || nextAt <= prevAt) return { ...still, cut: false }

  const t = clampN((at - prevAt) / (nextAt - prevAt), 0, 1)
  const end = spot(next)

  // the beat after the previous moment: the ball is still where that happened
  if (t < AFTER) {
    const a = spot(prev)
    return { x: a[0], y: a[1], holding: true, restart: still.restart, cut: t < 0.05 }
  }

  /**
   * Walk backwards from where the moment lands to build the passes before it.
   * Away from the goal being attacked, because that is where a move comes
   * from, and never so far that a pass becomes a punt.
   */
  const rnd = seeded(keyOf(next) ^ 0x9e3779b9)
  const passes = 2 + (rnd() < 0.5 ? 0 : 1)
  const back = next.team === 'home' ? -1 : 1
  const path: [number, number][] = [end]
  for (let i = 0; i < passes; i++) {
    const from = path[0]
    const d = 70 + rnd() * 70            // 11 to 21 metres
    const across = (rnd() - 0.5) * 150
    path.unshift([
      clampN(from[0] + back * d, 24, W - 24),
      clampN(from[1] + across, 24, H - 24),
    ])
  }

  // equal time per pass across what is left of the window
  const span = (1 - AFTER) / passes
  const k = (t - AFTER) / span
  const leg = Math.min(passes - 1, Math.floor(k))
  const within = clampN(k - leg, 0, 1)

  // at a player's feet, then a quick pass to the next man
  const moving = clampN((within - (1 - TRAVEL)) / TRAVEL, 0, 1)
  const ease = moving * moving * (3 - 2 * moving)
  const a = path[leg]
  const b = path[leg + 1]

  return {
    x: lerp(a[0], b[0], ease),
    y: lerp(a[1], b[1], ease),
    // the label belongs to the moment just gone, which is over by now
    holding: false,
    restart: still.restart,
    cut: false,
  }
}
