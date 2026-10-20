/**
 * Tactix FM — what actually happened, between the dice and the pitch
 *
 * THE FAULT THIS FIXES (chat 44, Ola's review of Da Newbreed FC 0-1 Arsenal).
 *
 * The outcome engine decides a minute with one roll: a side attacks, a shot
 * happens or does not, it goes in or it does not. The event it emits carries
 * a minute, a type, a side and a name -- and nothing else. No ball, no
 * positions, no passes, nobody who won it back.
 *
 * So the renderer had nothing to read. startPassage() worked BACKWARDS from
 * the outcome: it put the ball thirty to fifty metres behind wherever the
 * event would end and played forward to arrive on time. The commentary had
 * nothing to read either, and picked a line at random from a bank keyed on
 * the event type. Three systems describing the same minute, none of them
 * from the same account of it.
 *
 * Ola, watching the goal: "the attacking transition and finish are not
 * convincingly demonstrated by the visual action." They could not be. At 71
 * minutes his header went wide; at 72 Arsenal scored. Nothing in between was
 * ever computed, so nothing in between could be shown.
 *
 * THIS MODULE WRITES THAT ACCOUNT. Given the outcome the engine has already
 * decided, and where the last passage left the ball, it works out how the
 * minute got there: who recovered it and where, who he gave it to, who ran,
 * who closed him down, where the shot came from and what the keeper did.
 * Named players, real positions, real coordinates, real seconds.
 *
 * WHAT IT MUST NOT DO, and this is the whole safety of it:
 *
 *   IT NEVER CHANGES AN OUTCOME. It is handed the result and explains it.
 *   Goals, shots, cards and possession come out exactly as they did before.
 *
 *   IT NEVER TOUCHES Math.random. The engine's dice are a single stream and
 *   the replay machinery depends on it: drawing one number here would shift
 *   every roll after it and silently retune a game that was fitted over
 *   thousands of matches. Every random choice below comes from a seed
 *   derived from the event itself, so it is also stable across replays --
 *   the same minute narrates identically however many times the live
 *   simulation resumes over it.
 *
 * Coordinates are metres on a 105 x 68 pitch, always from the HOME side's
 * point of view: home attacks towards x = 105. The renderer mirrors as it
 * likes; the account itself has one frame of reference so that two systems
 * reading it cannot disagree about which way anyone is kicking.
 */

import type { MatchEvent, Player, Position, Team } from './types'

export const PITCH_X = 105
export const PITCH_Y = 68

export type Side = 'home' | 'away'

export interface Spot {
  x: number
  y: number
}

export type ActionKind =
  | 'restart'   // goal kick, throw-in, kick-off, free kick: the ball is dead
  | 'recover'   // won back in open play
  | 'carry'     // driven forward at his feet
  | 'pass'
  | 'through'   // split the line
  | 'cross'
  | 'dribble'   // beat his man
  | 'press'     // a defender closing the carrier down
  | 'shot'
  | 'header'
  | 'save'
  | 'block'
  | 'clear'
  | 'goal'
  | 'wide'
  | 'offside'
  | 'foul'

export interface Action {
  kind: ActionKind
  side: Side
  /** whose action it is */
  actor: string
  actorPos: Position
  /** who it is meant for -- the receiver of a pass, the keeper facing a shot */
  target?: string
  targetPos?: Position
  from: Spot
  to: Spot
  /** how long it takes, in match seconds */
  seconds: number
}

export interface Sequence {
  minute: number
  /**
   * The man the move is built to reach -- the target of the last ball
   * played. He is the one making the run, and he has been making it
   * since the move started, not since the pass was struck.
   */
  runner?: string
  /** the side in possession when it ends, for the next sequence to start from */
  possession: Side
  /** where the ball finishes */
  ball: Spot
  /** true when the ball is dead at the end: a restart must follow */
  dead: boolean
  actions: Action[]
}

// ------------------------------------------------------------------ the dice

/** A number from a string, so a seed can be built out of what happened. */
function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** mulberry32, so this module never reaches for Math.random. */
function dice(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * The seed for one minute. Built from the event and both club names, so the
 * same fixture narrates the same way every time it is replayed, and two
 * different matches never share an account.
 */
export function seedFor(event: MatchEvent, home: string, away: string): number {
  return hash(
    `${home}|${away}|${event.minute}|${event.type}|${event.team ?? ''}|${event.player ?? ''}|${event.assist ?? ''}`,
  )
}

// ------------------------------------------------------------------ the pitch

/**
 * WHERE A MAN STANDS, by the position he is playing.
 *
 * depth runs 0 at his own goal line to 1 at the opponent's; width 0 is the
 * left touchline from that side's point of view. These are the slots a
 * manager would recognise, which matters because Ola's complaint is that the
 * football is not legible: a left-back must be at left-back.
 */
const SLOT: Record<Position, { depth: number; width: number }> = {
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

/** how far up the pitch a tactic pushes the whole side */
const LINE: Record<string, number> = {
  attacking: 0.08,
  balanced: 0,
  defensive: -0.09,
  counter: -0.05,
}

/** how wide it plays */
const WIDTH: Record<string, number> = {
  attacking: 1.1,
  balanced: 1,
  defensive: 0.88,
  counter: 0.95,
}

export interface Man {
  name: string
  position: Position
  side: Side
  rating: number
  /** his station, in home-frame metres */
  home: Spot
}

/**
 * Lay a side out in its slots, in HOME-frame metres.
 *
 * Players sharing a position are spread across the width of that slot rather
 * than stacked on it -- two centre-backs stand apart, three stand in a line
 * of three. Without this a 3-5-2's back three is one dot.
 */
export function layOut(team: Team, side: Side): Man[] {
  const dir = side === 'home' ? 1 : -1
  const tactic = team.tactic ?? 'balanced'
  const line = LINE[tactic] ?? 0
  const wide = WIDTH[tactic] ?? 1

  const byPosition = new Map<Position, Player[]>()
  for (const p of team.players) {
    const pos = (p.plays ?? p.position) as Position
    const list = byPosition.get(pos) ?? []
    list.push(p)
    byPosition.set(pos, list)
  }

  const men: Man[] = []
  for (const [pos, players] of byPosition) {
    const slot = SLOT[pos] ?? SLOT.CM
    players.forEach((p, i) => {
      // spread a shared slot across a band, centred on it
      const band = players.length === 1 ? 0 : ((i / (players.length - 1)) - 0.5) * 0.34
      const width = pos === 'GK' ? 0.5 : clamp(0.5 + (slot.width - 0.5) * wide + band, 0.06, 0.94)
      const depth = pos === 'GK' ? slot.depth : clamp(slot.depth + line, 0.05, 0.92)
      // depth is measured from a side's OWN goal, so mirror for the away side
      const x = dir > 0 ? depth * PITCH_X : PITCH_X - depth * PITCH_X
      const y = dir > 0 ? width * PITCH_Y : PITCH_Y - width * PITCH_Y
      men.push({
        name: p.name,
        position: pos,
        side,
        rating: p.rating,
        home: { x, y },
      })
    })
  }
  return men
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v))
}

function dist(a: Spot, b: Spot) {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

/** the goal a side is shooting at, in home-frame metres */
function goalOf(side: Side): Spot {
  return { x: side === 'home' ? PITCH_X : 0, y: PITCH_Y / 2 }
}

/** how far up his own pitch a spot is, for this side: 0 own goal, 1 theirs */
function upfield(side: Side, s: Spot) {
  return side === 'home' ? s.x / PITCH_X : 1 - s.x / PITCH_X
}

// ------------------------------------------------------------------ choosing

const LINES: Record<Position, number> = {
  GK: 0,
  CB: 1, LB: 1, RB: 1, LWB: 1, RWB: 1,
  CDM: 2, CM: 2, CAM: 2, LM: 2, RM: 2,
  ST: 3, CF: 3, LW: 3, RW: 3,
}

function named(men: Man[], name: string | null | undefined): Man | null {
  if (!name) return null
  return men.find((m) => m.name === name) ?? null
}

function sideOf(men: Man[], side: Side) {
  return men.filter((m) => m.side === side)
}

function keeperOf(men: Man[], side: Side): Man | null {
  return men.find((m) => m.side === side && m.position === 'GK') ?? null
}

/**
 * The nearest man of a side to a spot.
 *
 * NOT ALWAYS THE VERY NEAREST (chat 44). Slots are static, so whoever
 * stands closest to a patch of grass is closest EVERY time the ball goes
 * there -- and one midfielder ended up in four of six commentary lines in
 * a row. A real side has two or three men who could go for it. Given a
 * dice, this picks among the closest few, which is both truer and reads
 * like eleven players rather than one.
 */
function nearest(
  men: Man[], side: Side, to: Spot, skip: Set<string> = new Set(), rnd?: () => number,
): Man | null {
  const near = men
    .filter((m) => m.side === side && !skip.has(m.name) && m.position !== 'GK')
    .map((m) => ({ m, d: dist(m.home, to) }))
    .sort((a, b) => a.d - b.d)
  if (near.length === 0) return null
  if (!rnd) return near[0].m
  // among those within ten metres of the closest, up to three of them
  const pool = near.filter((x) => x.d <= near[0].d + 10).slice(0, 3)
  return pool[Math.floor(rnd() * pool.length)].m
}
/**
 * Who to give it to: a man further up than the carrier, nearest first, with
 * the pass length the tactic wants. A direct side looks for the longer one.
 */
function receiver(
  men: Man[], side: Side, from: Man, want: number, skip: Set<string>, rnd: () => number,
): Man | null {
  const options = men.filter(
    (m) => m.side === side && m.name !== from.name && !skip.has(m.name) && m.position !== 'GK',
  )
  if (options.length === 0) return null
  const scored = options.map((m) => {
    const d = dist(m.home, from.home)
    const forward = upfield(side, m.home) - upfield(side, from.home)
    // close to the length we want, and preferably ahead of the ball
    return { m, score: -Math.abs(d - want) + forward * 28 + rnd() * 10 }
  })
  scored.sort((a, b) => b.score - a.score)
  return scored[0].m
}

/**
 * Where a man ends up when he is played in: his own station, carried most
 * of the way to the edge of the box. A striker barely moves -- he is
 * already there -- while a midfielder arriving late travels a long way,
 * which is what makes a goal from deep look like a run rather than a pass
 * backwards.
 */
function runInto(m: Man, side: Side, rnd: () => number): Spot {
  const goal = goalOf(side)
  const edge: Spot = {
    x: goal.x + (side === 'home' ? -1 : 1) * (14 + rnd() * 8),
    y: PITCH_Y / 2 + (m.home.y - PITCH_Y / 2) * 0.7,
  }
  const t = 0.72 + rnd() * 0.2
  return {
    x: clamp(m.home.x + (edge.x - m.home.x) * t, 2, PITCH_X - 2),
    y: clamp(m.home.y + (edge.y - m.home.y) * t, 3, PITCH_Y - 3),
  }
}

/** a believable jitter, so two sequences from the same slots are not identical */
function jitter(s: Spot, by: number, rnd: () => number): Spot {
  return {
    x: clamp(s.x + (rnd() - 0.5) * by, 1, PITCH_X - 1),
    y: clamp(s.y + (rnd() - 0.5) * by, 1, PITCH_Y - 1),
  }
}

/**
 * HOW LONG A MAN TAKES TO GET THERE.
 *
 * The first version gave every closing-down and every recovery a flat
 * second or so whatever the distance, which had a centre-back covering
 * twenty-five metres in 0.8s -- thirty-one metres a second, about three
 * times the fastest human being. A sprint is 8 m/s and a recovery run
 * rather less.
 */
/**
 * Getting TO a loose ball is capped (chat 44).
 *
 * The nearest man is found by his slot, and slots are static, so he can
 * read as thirty metres away when in truth somebody is standing over it.
 * Uncapped, that made a quiet passage -- one pass, nothing else -- run
 * seven and a half seconds, which is where most of the viewing budget was
 * going. Three seconds is a man jogging across to it.
 */
const REACH_CAP = 3
const JOG = 5.5

/**
 * He STARTS closer, rather than running faster.
 *
 * Capping the time alone made a man cover thirty-five metres in three
 * seconds -- 11.8 m/s, past the speed rule and straight back into the
 * fast-forward this whole exercise is meant to avoid. What is wrong is
 * the starting point, not the clock: somebody was standing near that
 * ball, and the slot table simply does not know who.
 */
function reachFrom(home: Spot, ball: Spot): Spot {
  const far = dist(home, ball)
  const most = REACH_CAP * JOG
  if (far <= most) return home
  const t = most / far
  return { x: ball.x + (home.x - ball.x) * t, y: ball.y + (home.y - ball.y) * t }
}

function reachTime(from: Spot, to: Spot) {
  return runTime(from, to, false)
}
function runTime(from: Spot, to: Spot, sprint = true) {
  /**
   * The 0.35 is reaction and getting up to speed. Without it a six metre
   * close-down came out at 0.4 s -- fifteen metres a second over a distance
   * nobody covers at anything like top pace, because most of it is spent
   * setting off.
   */
  return 0.35 + dist(from, to) / (sprint ? 8 : 5.5)
}

/** how long a ball takes to travel, at a believable speed */
function travel(from: Spot, to: Spot, fast = false) {
  const d = dist(from, to)
  return Math.max(0.25, d / (fast ? 26 : 18))
}

// ------------------------------------------------------------------ the shot

/**
 * Where a man of his position shoots from. A striker is in the box, a
 * midfielder is on the edge, a full-back arriving is wider and further out.
 */
function shotSpot(shooter: Man, at: Spot, rnd: () => number): Spot {
  const goal = goalOf(shooter.side)
  const line = LINES[shooter.position] ?? 2
  const out = line === 3 ? 9 + rnd() * 9 : line === 2 ? 17 + rnd() * 9 : 20 + rnd() * 8
  const across = (rnd() - 0.5) * (line === 3 ? 20 : 28)
  const ideal: Spot = {
    x: clamp(goal.x + (shooter.side === 'home' ? -out : out), 2, PITCH_X - 2),
    y: clamp(PITCH_Y / 2 + across, 4, PITCH_Y - 4),
  }

  /**
   * HE SHOOTS FROM WHERE HE IS, not from where a striker ideally stands.
   *
   * Taking the ideal spot on its own produced seventy-five metre dribbles:
   * the move ended wherever it ended, and the shooter then had to travel the
   * whole length of the pitch to the textbook position before striking it.
   * A man who receives it on the edge of the box shoots from the edge of the
   * box. He is allowed to carry it a little way towards goal -- never more
   * than about twenty metres, which is a run, not an odyssey.
   */
  const CARRY_MAX = 20
  const gap = dist(at, ideal)
  if (gap <= CARRY_MAX) return ideal
  const t = CARRY_MAX / gap
  return {
    x: clamp(at.x + (ideal.x - at.x) * t, 2, PITCH_X - 2),
    y: clamp(at.y + (ideal.y - at.y) * t, 4, PITCH_Y - 4),
  }
}

// ------------------------------------------------------------------ narrating

export interface Carry {
  /** where the last sequence left the ball */
  ball: Spot
  /** who had it */
  possession: Side
  /** whether it was dead */
  dead: boolean
}

export const KICK_OFF: Carry = {
  ball: { x: PITCH_X / 2, y: PITCH_Y / 2 },
  possession: 'home',
  dead: true,
}

/**
 * THE MINUTES WORTH WATCHING (chat 44).
 *
 * These get a full move. Everything else gets a touch or two, which is
 * what buys these the room -- and there are three or four times as many
 * of the others.
 */
const BIG_MOMENT = new Set([
  'goal', 'penalty_goal', 'own_goal',
  'shot_saved', 'shot_blocked', 'shot_missed', 'penalty_missed',
])

/**
 * HOW MUCH FOOTBALL EACH MINUTE IS WORTH.
 *
 * The first attempt had two tiers, big and quiet, and it did not fit --
 * not occasionally, but in 300 matches out of 300. The engine produces
 * about 35 shots a match between the two sides, and a full move for every
 * one of them is eight minutes of football before a single quiet passage.
 *
 * A blocked shot is not the same piece of football as a goal. It is over
 * in a second: he hits it, somebody is in the way. Giving it the same
 * four-pass build-up as a goal was not generosity, it was what left no
 * room for the goal.
 */
const MOVE_LENGTH: Record<string, number> = {
  // the whole move: worked forward, the ball that opens them up, the finish
  goal: 4, penalty_goal: 3, own_goal: 3,
  // a save is the other half of a goal and deserves the same approach
  shot_saved: 3,
  // these are moments, not moves
  shot_missed: 1, shot_blocked: 0, penalty_missed: 0,
}
/** event types that end with the ball dead */
const DEAD_AFTER = new Set([
  'goal', 'own_goal', 'penalty_goal', 'penalty_missed', 'shot_missed',
  'offside', 'foul', 'yellow_card', 'red_card', 'corner', 'kickoff',
  'half_time', 'full_time', 'substitution',
])

/**
 * THE ACCOUNT OF ONE MINUTE.
 *
 * Everything the pitch draws and the commentary says comes from here, so the
 * three can no longer disagree. The outcome is an input: this says how it
 * came about, never whether it did.
 */
export function narrate(
  event: MatchEvent,
  home: Team,
  away: Team,
  men: Man[],
  from: Carry,
): Sequence {
  const rnd = dice(seedFor(event, home.name, away.name))
  const actions: Action[] = []
  const side: Side = (event.team ?? 'home') as Side
  const other: Side = side === 'home' ? 'away' : 'home'

  const push = (a: Action) => actions.push(a)
  const scorer = named(men, event.player) ?? nearest(men, side, goalOf(side)) ?? sideOf(men, side)[0]

  /**
   * HOW THE BALL GOT TO THIS SIDE. Ola: "I don't want the ball magically
   * switching teams because the next event requires a different attacking
   * team." So the sequence opens with whatever the change of hands actually
   * was -- a restart if the ball was dead, a recovery if the other side had
   * it, nothing at all if this side already did.
   */
  /**
   * THE MAN WHO FINISHES IT DOES NOT ALSO START IT.
   *
   * Without this the move could open with the very man it was built to
   * find: a winger carried the ball out of his own half, passed it
   * away, and was then played in behind two passes later -- forty
   * metres in two seconds, which no one can do, so the renderer showed
   * a through-ball into space with its runner eighteen metres adrift.
   * It was not a timing fault in the pass. It was a move that could not
   * happen.
   */
  const endsOn = new Set<string>()
  if (scorer) endsOn.add(scorer.name)
  if (event.assist) endsOn.add(event.assist)

  let ball: Spot = { ...from.ball }
  let carrier: Man

  if (from.dead) {
    // a dead ball is put back into play by somebody, from where it went dead
    /**
     * A DEAD BALL IS COLLECTED, not delivered. This used to walk the BALL
     * from where it went dead to the taker's own slot -- a sixty metre
     * carry that cost twelve seconds of a four second window, and the
     * single biggest reason the accounts would not fit. The nearest man
     * goes to it; the ball has not moved.
     */
    const taker =
      nearest(men, side, ball, endsOn, rnd) ?? nearest(men, side, ball, new Set(), rnd)
      ?? keeperOf(men, side) ?? sideOf(men, side)[0]
    push({
      kind: 'restart', side, actor: taker.name, actorPos: taker.position,
      from: reachFrom(taker.home, ball), to: ball,
      seconds: reachTime(reachFrom(taker.home, ball), ball),
    })
    carrier = taker
  } else if (from.possession !== side) {
    /**
     * A TURNOVER, SHOWN RATHER THAN ASSUMED. The nearest man of the side
     * about to attack goes and wins it where the ball actually is, and the
     * man who lost it is seen to be beaten.
     */
    const winner = nearest(men, side, ball, endsOn, rnd)
      ?? nearest(men, side, ball, new Set(), rnd) ?? sideOf(men, side)[0]
    const loser = nearest(men, other, ball)
    if (loser) {
      push({
        kind: 'press', side: other, actor: loser.name, actorPos: loser.position,
        from: loser.home, to: ball, seconds: runTime(loser.home, ball),
      })
    }
    push({
      kind: 'recover', side, actor: winner.name, actorPos: winner.position,
      target: loser?.name, targetPos: loser?.position,
      from: reachFrom(winner.home, ball), to: ball,
      seconds: reachTime(reachFrom(winner.home, ball), ball),
    })
    carrier = winner
  } else {
    const holder = nearest(men, side, ball, endsOn, rnd)
      ?? nearest(men, side, ball, new Set(), rnd) ?? sideOf(men, side)[0]
    /**
     * A MAN CARRIES THE BALL FROM WHERE IT IS, a few metres towards the
     * goal he is attacking. It used to move to wherever the carrier's SLOT
     * was, which put the ball thirty-one metres away in a second -- the
     * teleport Ola complained of, written into the account rather than the
     * renderer.
     */
    const dirX = side === 'home' ? 1 : -1
    const on: Spot = {
      x: clamp(ball.x + dirX * (4 + rnd() * 8), 2, PITCH_X - 2),
      y: clamp(ball.y + (rnd() - 0.5) * 10, 2, PITCH_Y - 2),
    }
    push({
      kind: 'carry', side, actor: holder.name, actorPos: holder.position,
      from: ball, to: on, seconds: runTime(ball, on, false),
    })
    carrier = holder
    ball = actions[actions.length - 1].to
  }

  // ---------------------------------------------------------------- build-up
  const tactic = (side === 'home' ? home.tactic : away.tactic) ?? 'balanced'
  const direct = tactic === 'counter' ? 1.5 : tactic === 'attacking' ? 1.15 : tactic === 'defensive' ? 0.8 : 1
  const wantLength = 14 * direct

  // a counter is two quick passes; a patient side works it
  /**
   * HOW MANY PASSES THE WINDOW CAN HOLD.
   *
   * The live match gives four real seconds a match minute. A five-pass move
   * with a press after each one runs to eleven seconds, and squeezing that
   * into four had the pitch playing at two and a half times life -- men at
   * twenty-seven metres a second, which is a fast-forward, not football.
   *
   * SO THE LENGTH FOLLOWS THE FOOTBALL, not the clock (chat 44, Ola's
   * condition: "I want the football to dictate the animation, not the
   * animation deadline to dictate unrealistic football").
   *
   * A goal, a shot, a save gets a move: the ball worked forward, the pass
   * that opens them up, the run, the finish. Three or four touches.
   *
   * A minute in which somebody simply carried it out of midfield gets one
   * pass and is done in a couple of seconds. There are far more of those
   * than there are shots, and they are what pays for the shots -- the
   * budget is spent where the football is.
   *
   * Nothing is ever compressed to fit. If a match has so much in it that
   * the accounts outrun the window, the renderer drops whole QUIET
   * passages rather than hurrying anything, and failing that the match
   * simply runs a little long.
   */
  const big = BIG_MOMENT.has(event.type)
  const want = MOVE_LENGTH[event.type] ?? 1
  // a counter is direct by nature: one touch fewer, never more
  let passes = Math.max(0, want - (tactic === 'counter' && want > 1 ? 1 : 0))
  /**
   * A named assist needs two passes at least: one to put the ball at the
   * assister's feet and one from him to the scorer. A counter-attack can
   * roll a single pass, which would leave the credited man uninvolved.
   */
  const assister = named(men, event.assist)
  if (assister && assister.side === side && assister.name !== scorer?.name && passes < 2) passes = 2
  const used = new Set<string>([carrier.name])

  const quiet = event.type === 'attack' || event.type === 'tackle' || event.type === 'foul'
    || event.type === 'yellow_card' || event.type === 'red_card'

  /**
   * THE CHAIN, DECIDED BEFORE A BALL IS KICKED.
   *
   * Who scored and who set him up are not the narrative's to choose -- the
   * engine has already said. So the move is built to END on them,
   * ... -> assister -> scorer, and the free passes are filled in front.
   *
   * Choosing them pass by pass did not work. The assister would often
   * receive the ball early by chance, and the rule meant to put him on the
   * second-to-last pass then skipped him for already having it: the goal
   * read "Set up by Riv-RM8" while the pitch showed Riv-RB4 sliding it
   * through. The scoreboard and the football disagreeing about the same
   * goal is the whole of what Ola is complaining about.
   */
  const chain: Man[] = []
  if (!quiet) {
    if (assister && assister.side === side && assister.name !== scorer?.name) chain.push(assister)
    if (scorer && scorer.side === side) chain.push(scorer)
  }
  if (chain.length > passes) passes = chain.length
  for (const m of chain) used.add(m.name)

  for (let i = 0; i < passes; i++) {
    const last = i === passes - 1 && !quiet
    const fromChain = i >= passes - chain.length ? chain[i - (passes - chain.length)] : null
    const next =
      (fromChain && fromChain.name !== carrier.name ? fromChain : null) ??
      receiver(men, side, carrier, wantLength, used, rnd)
    if (!next) break
    /**
     * THE MAN BEING PLAYED IN IS RUNNING, not standing in his slot.
     *
     * The final ball used to arrive at the receiver's station, and when the
     * engine's scorer was a deep midfielder that meant a fifty-three metre
     * through-ball BACKWARDS to a defensive midfielder on the halfway line,
     * who then carried it twenty metres and shot from forty. A CDM who
     * scores has arrived in the box; he has not been passed to at home.
     */
    const target = last ? runInto(next, side, rnd) : next.home
    /**
     * A CROSS IS DEFINED BY WHERE IT COMES FROM, not where it goes.
     *
     * This asked whether the TARGET was wide, and the target is the man
     * being played in -- who is usually the scorer, and the scorer is
     * usually central. So the answer was almost always no: forty-one
     * through-balls in a match and not one cross, which is a game with no
     * wide attacking play in it at all.
     *
     * A ball struck from near the touchline towards the penalty area is a
     * cross whoever is on the end of it, and a ball slid between the
     * lines from the middle is not.
     */
    const fromWide = Math.abs(ball.y - PITCH_Y / 2) > PITCH_Y * 0.26
    const intoTheMiddle = Math.abs(target.y - PITCH_Y / 2) < PITCH_Y * 0.28
    const kind: ActionKind = !last ? 'pass' : fromWide && intoTheMiddle ? 'cross' : 'through'
    const to = jitter(target, 7, rnd)
    push({
      kind, side, actor: carrier.name, actorPos: carrier.position,
      target: next.name, targetPos: next.position,
      from: ball, to, seconds: travel(ball, to, kind !== 'pass'),
    })
    // somebody closes him down as he receives it
    const closer = nearest(men, other, to, new Set())
    if (closer && rnd() < 0.3) {
      push({
        kind: 'press', side: other, actor: closer.name, actorPos: closer.position,
        from: closer.home, to: jitter(to, 6, rnd), seconds: runTime(closer.home, to),
      })
    }
    ball = to
    carrier = next
    used.add(next.name)
  }

  // ---------------------------------------------------------------- the end
  const keeper = keeperOf(men, other)
  const goal = goalOf(side)

  /**
   * A GOAL AND A SAVE GET THE RUN AT IT. A block or a wild effort does
   * not: he hits it from where he got it. Carrying every shooter twenty
   * metres first was two seconds on each of thirty-five shots a match.
   */
  const worthARun = ['goal', 'penalty_goal', 'own_goal', 'shot_saved'].includes(event.type)
  const shootFrom = (who: Man) => {
    /**
     * HE SHOOTS FROM WHERE THE BALL IS when there is no run-up.
     *
     * This returned the ideal shooting spot whether or not a dribble had
     * been pushed to get there -- so on a block or a wild effort the shot
     * began at a point the ball had never reached, and the ball jumped up
     * to twenty metres in a single frame to meet it. 94 of the relocations
     * in a match were this one line. A man who hits it first time hits it
     * from where it came to him.
     */
    if (!worthARun) return { ...ball }
    const spot = shotSpot(who, ball, rnd)
    if (dist(ball, spot) > 3) {
      // a man running with the ball does about 7 m/s, not 13
      push({
        kind: 'dribble', side, actor: who.name, actorPos: who.position,
        from: ball, to: spot, seconds: Math.max(0.4, dist(ball, spot) / 7),
      })
    }
    return spot
  }

  const strike = (who: Man, kind: 'shot' | 'header', to: Spot) => {
    const spot = shootFrom(who)
    push({
      kind, side, actor: who.name, actorPos: who.position,
      target: keeper?.name, targetPos: keeper?.position,
      from: spot, to, seconds: travel(spot, to, true),
    })
    return to
  }

  let endBall: Spot = ball
  let endSide: Side = side
  let dead = DEAD_AFTER.has(event.type)

  switch (event.type) {
    case 'goal':
    case 'penalty_goal':
    case 'own_goal': {
      const inNet: Spot = { x: goal.x, y: goal.y + (rnd() - 0.5) * 6 }
      const header = (LINES[scorer.position] ?? 2) === 3 && rnd() < 0.3
      strike(scorer, header ? 'header' : 'shot', inNet)
      if (keeper) {
        push({
          kind: 'save', side: other, actor: keeper.name, actorPos: 'GK',
          from: keeper.home, to: jitter(inNet, 4, rnd), seconds: Math.max(0.4, runTime(keeper.home, inNet)),
        })
      }
      push({
        kind: 'goal', side, actor: scorer.name, actorPos: scorer.position,
        target: event.assist ?? undefined,
        from: inNet, to: inNet, seconds: 0.6,
      })
      /**
       * THE BALL STAYS IN THE NET, and the centre spot comes to it.
       *
       * This used to carry the ball the fifty-odd metres back to the
       * middle, because setting the centre as the ending position with
       * nothing to get it there left it to jump out of the net the
       * moment the next passage started. The carry fixed the jump and
       * bought a worse picture: a ball gliding across the pitch on its
       * own for nearly four seconds, with the nearest man drifting five
       * to thirteen metres behind it.
       *
       * It was never needed. The passage after a goal always opens with
       * a `restart`, which walks a named player to the centre spot and
       * puts the ball down when he gets there -- so the kick-off was
       * already being animated, properly, by somebody. This action is
       * now only the pause that the celebration plays over: the ball
       * sits in the net, which is where a ball is after a goal, and the
       * keeper stays on his line.
       *
       * WHY `to` AND `endBall` DELIBERATELY DISAGREE, and please leave
       * them disagreeing. `to` is what the pitch DRAWS -- the net,
       * because that is where the ball visibly is. `endBall` is what
       * match-engine.ts:780 carries into the NEXT sequence as its
       * starting position, and that must stay the centre spot or the
       * narrative builds the following passage from inside the goal.
       * One is a picture, the other is a premise.
       *
       * The duration is still measured net-to-centre, unchanged, so the
       * passage lasts exactly as long as it did and no beat moves.
       */
      const centre: Spot = { x: PITCH_X / 2, y: PITCH_Y / 2 }
      push({
        kind: 'clear', side: other, actor: keeper?.name ?? scorer.name,
        actorPos: keeper?.position ?? scorer.position,
        from: inNet, to: inNet, seconds: Math.max(2, dist(inNet, centre) / 14),
      })
      endBall = centre
      endSide = other // they kick off
      dead = true
      break
    }
    case 'shot_saved': {
      const atGoal: Spot = { x: goal.x, y: goal.y + (rnd() - 0.5) * 5 }
      strike(scorer, 'shot', atGoal)
      const held = rnd() < 0.5
      const parry: Spot = held
        ? atGoal
        : jitter({ x: goal.x + (side === 'home' ? -8 : 8), y: goal.y }, 16, rnd)
      if (keeper) {
        push({
          kind: 'save', side: other, actor: keeper.name, actorPos: 'GK',
          from: keeper.home, to: parry,
          // long enough for the BALL to reach the parry spot, not just the keeper
          seconds: Math.max(runTime(keeper.home, parry), travel(atGoal, parry)),
        })
      }
      endBall = parry
      endSide = other
      dead = held
      break
    }
    case 'shot_blocked': {
      const blocker = nearest(men, other, ball) ?? keeper
      const spot = shootFrom(scorer)
      push({
        kind: 'shot', side, actor: scorer.name, actorPos: scorer.position,
        from: spot, to: jitter(goal, 8, rnd), seconds: travel(spot, goal, true),
      })
      if (blocker) {
        const off = jitter(spot, 14, rnd)
        push({
          kind: 'block', side: other, actor: blocker.name, actorPos: blocker.position,
          from: blocker.home, to: off, seconds: Math.max(0.35, runTime(blocker.home, off)),
        })
        endBall = off
      }
      endSide = other
      dead = false
      break
    }
    case 'shot_missed':
    case 'penalty_missed': {
      const wide: Spot = {
        x: clamp(goal.x + (side === 'home' ? 1 : -1), 0, PITCH_X),
        y: goal.y + (rnd() < 0.5 ? -1 : 1) * (5 + rnd() * 5),
      }
      strike(scorer, (LINES[scorer.position] ?? 2) === 3 && rnd() < 0.35 ? 'header' : 'shot', wide)
      push({
        kind: 'wide', side, actor: scorer.name, actorPos: scorer.position,
        from: wide, to: wide, seconds: 0.4,
      })
      /**
       * THE BALL GOES OUT, AND IS SHOWN GOING OUT. The goal-kick spot
       * used to be set as the ending position with nothing to get it
       * there, so the ball silently moved eight metres the moment the
       * taker reached it next time -- seventeen of these a match.
       */
      const spot: Spot = { x: side === 'home' ? PITCH_X - 5 : 5, y: PITCH_Y / 2 }
      push({
        kind: 'clear', side: other, actor: keeper?.name ?? scorer.name,
        actorPos: keeper?.position ?? scorer.position,
        from: wide, to: spot, seconds: travel(wide, spot),
      })
      endBall = spot
      endSide = other
      dead = true
      break
    }
    case 'offside': {
      push({
        kind: 'offside', side, actor: scorer.name, actorPos: scorer.position,
        from: ball, to: ball, seconds: 0.5,
      })
      endBall = ball
      endSide = other
      dead = true
      break
    }
    case 'corner': {
      const flag: Spot = {
        x: side === 'home' ? PITCH_X - 0.5 : 0.5,
        y: rnd() < 0.5 ? 0.5 : PITCH_Y - 0.5,
      }
      push({
        kind: 'clear', side: other, actor: scorer.name, actorPos: scorer.position,
        from: ball, to: flag, seconds: travel(ball, flag, true),
      })
      endBall = flag
      endSide = side
      dead = true
      break
    }
    case 'foul':
    case 'yellow_card':
    case 'red_card': {
      // the card belongs to the side that gave the foul away
      const fouler = named(men, event.player) ?? nearest(men, side, ball)
      if (fouler) {
        push({
          kind: 'foul', side: fouler.side, actor: fouler.name, actorPos: fouler.position,
          from: fouler.home, to: ball, seconds: runTime(fouler.home, ball),
        })
      }
      endBall = ball
      endSide = fouler ? (fouler.side === 'home' ? 'away' : 'home') : side
      dead = true
      break
    }
    case 'tackle': {
      const winner = named(men, event.player) ?? nearest(men, side, ball)
      if (winner) {
        push({
          kind: 'recover', side: winner.side, actor: winner.name, actorPos: winner.position,
          from: winner.home, to: ball, seconds: runTime(winner.home, ball),
        })
        endSide = winner.side
      }
      endBall = ball
      dead = false
      break
    }
    default: {
      // 'attack', kickoff, half time, substitutions: the ball stays where the
      // build-up left it, with the side that was working it
      endBall = ball
      endSide = side
      dead = DEAD_AFTER.has(event.type)
      break
    }
  }

  const lastBall = [...actions].reverse().find(
    (a) => a.target && ['pass', 'through', 'cross'].includes(a.kind),
  )
  return {
    minute: event.minute, possession: endSide, ball: endBall, dead, actions,
    runner: lastBall?.target,
  }
}

/**
 * The men of both sides, laid out. Built once per simulate() call rather than
 * per minute, because a line-up does not move between minutes -- and when it
 * does, through a substitution, the engine rebuilds it with the new Team.
 */
export function layOutBoth(home: Team, away: Team): Man[] {
  return [...layOut(home, 'home'), ...layOut(away, 'away')]
}

/**
 * STRIP THE ACCOUNT BEFORE IT IS STORED (chat 44).
 *
 * The account is the renderer's, and the renderer is not switched on. It
 * was being written to `matches.commentary` all the same -- seventy-six
 * kilobytes a match against ten without it -- and forty season 9 matches
 * had already banked ninety kilobytes each before anybody looked. Over
 * 1,520 fixtures that is a hundred and thirteen megabytes of a thing
 * nothing reads.
 *
 * The cost that matters is not the disk. /api/match returns the whole
 * commentary array on every poll, every two seconds, to every manager
 * watching -- and most of them are on a phone paying for the data.
 *
 * The LINE is kept, because the line is written from the account and is
 * the part a manager reads. Only the coordinates go. When Stage 2 is
 * switched on this stops being called and the account is stored again.
 */
export function withoutAccounts<T extends { sequence?: Sequence; filler?: boolean }>(
  events: T[],
): T[] {
  /**
   * AND FILLER NEVER REACHES THE COMMENTARY COLUMN (chat 45).
   *
   * narrateIdle writes a passage for an empty minute. It is football and
   * nothing else -- no commentary line, no statistic, no outcome -- so it
   * belongs in engine_state with the accounts and nowhere near the list
   * the ticker reads. Dropping it here means the stored commentary is
   * exactly what it has always been, and every reader of it -- the
   * ticker, the old renderer, a replay of an older match -- is untouched.
   *
   * stage2Pilot splices it back in from engine_state, for the pitch only.
   */
  return events
    .filter((e) => !e.filler)
    .map((e) => {
      if (!e.sequence) return e
      const { sequence, ...rest } = e
      void sequence
      return rest as T
    })
}

// ------------------------------------------------------- football in between

/**
 * A PASSAGE OF NOTHING IN PARTICULAR (chat 45, stage 1).
 *
 * Measured across six completed matches: 218 of 569 minutes produce no
 * event at all -- 38%, about 36 minutes a match. The renderer can only
 * animate what this module writes, so for those minutes the ball sits
 * still while the men stand around it. Ola, watching his phone: "the
 * ball remains stationary while players move around it. That doesn't
 * look like real football."
 *
 * So this writes football for a minute in which nothing happened: a side
 * keeping the ball, a few passes, a carry, sometimes losing it to a
 * press. One match minute is four real seconds, so one of these per
 * empty minute fills the clock exactly.
 *
 * WHAT IT MAY NOT DO, and these are the rules that keep the engine the
 * only thing that decides a match:
 *
 *   -- no shot, header, save, block, goal, wide, offside or foul. Those
 *      kinds are the engine's to write and nothing here emits one.
 *   -- the ball never enters either penalty area, so a passage of
 *      nothing can never look like a chance that went unrecorded.
 *   -- it ends ALIVE, so the next real event is never handed a dead ball
 *      it did not ask for.
 *   -- it takes `from` and returns `ball`, `possession` and `dead` in
 *      exactly the shape every other sequence does, so the engine's
 *      existing carry chain chains it without knowing it is different.
 *
 * Deterministic, from the minute and the two club names, like seedFor:
 * two managers watching the same match see the same football.
 *
 * NOT WIRED IN. Nothing in match-engine.ts calls this. Stage 1 is a
 * demonstration; the engine integration is a decision Ola has not made.
 */
export function narrateIdle(
  minute: number,
  home: Team,
  away: Team,
  men: Man[],
  from: Carry,
): Sequence {
  const rnd = dice(hash(`idle|${minute}|${home.name}|${away.name}`))
  const actions: Action[] = []
  let side: Side = from.possession
  let ball: Spot = { ...from.ball }

  /** out of both boxes: nothing in here may look like a chance */
  const safe = (s: Spot): Spot => ({
    x: clamp(s.x, 19, PITCH_X - 19),
    y: clamp(s.y, 3, PITCH_Y - 3),
  })

  let holder = nearest(men, side, ball, new Set(), rnd) ?? sideOf(men, side)[0]
  if (!holder) return { minute, possession: side, ball, dead: from.dead, actions }

  // a dead ball is picked up and played, so the restart the last sequence
  // promised actually happens
  if (from.dead) {
    /**
     * A RESTART IS THE TAKER WALKING TO THE BALL (chat 45).
     *
     * This had it the other way round -- `from` the spot, `to` the man
     * receiving it -- and that is the opposite of what narrate() means
     * by a restart, which is `from: reachFrom(taker, ball), to: ball`.
     * pitchPlay reads the convention narrate set and puts the ball at
     * `to`, so a kick-off written here dropped the ball at the receiver
     * and the centre spot was never shown at all. Ola, watching the
     * second half begin: "There is no clearly visible second-half
     * kick-off from the centre."
     *
     * Same convention now. The ball sits on the spot, the taker comes to
     * it, and the pass that follows plays it away from there.
     */
    const walk = reachFrom(holder.home, ball)
    actions.push({
      kind: 'restart', side, actor: holder.name, actorPos: holder.position,
      from: walk, to: ball, seconds: reachTime(walk, ball),
    })
    // the ball has not moved: it is on the spot, waiting to be played
  }

  const recent = new Set<string>()
  const touches = 3 + Math.floor(rnd() * 3)
  for (let i = 0; i < touches; i++) {
    // he drives with it now and then rather than passing every time
    if (rnd() < 0.3) {
      const ahead = (side === 'home' ? 1 : -1) * (4 + rnd() * 7)
      const to = safe(jitter({ x: ball.x + ahead, y: ball.y }, 4, rnd))
      actions.push({
        kind: 'carry', side, actor: holder.name, actorPos: holder.position,
        from: ball, to, seconds: runTime(ball, to, false),
      })
      ball = to
      continue
    }
    const next = receiver(men, side, holder, 11 + rnd() * 15, recent, rnd)
    if (!next) break
    const to = safe(reachFrom(next.home, ball))
    actions.push({
      kind: 'pass', side, actor: holder.name, actorPos: holder.position,
      target: next.name, targetPos: next.position,
      from: ball, to, seconds: travel(ball, to),
    })
    ball = to
    // he is not given it straight back
    recent.add(holder.name)
    holder = next
  }

  // and sometimes they lose it, which is what makes possession look earned
  if (rnd() < 0.4) {
    const other: Side = side === 'home' ? 'away' : 'home'
    const presser = nearest(men, other, ball, new Set(), rnd)
    if (presser) {
      actions.push({
        kind: 'press', side: other, actor: presser.name, actorPos: presser.position,
        from: presser.home, to: ball, seconds: runTime(presser.home, ball, true),
      })
      actions.push({
        kind: 'recover', side: other, actor: presser.name, actorPos: presser.position,
        from: ball, to: ball, seconds: 0.4 + rnd() * 0.5,
      })
      side = other
    }
  }

  return { minute, possession: side, ball, dead: false, actions }
}
