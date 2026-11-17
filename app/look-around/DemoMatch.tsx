'use client'

/**
 * Tactix FM — the match a visitor walks in on  (/look-around, Live Match)
 *
 * THE FIRST THING ANYBODY SEES, so it is already kicking off. No empty
 * state, no "press start to begin": the preview opens on football.
 *
 * THE FOOTBALL IS REAL. simulateMatch is the engine that plays every match
 * in the game, run here in the visitor's browser on a fixed seed, and
 * PitchStage is the canvas the live match draws on -- the same men, the same
 * passages, the same commentary. Nothing is scripted and nothing is fetched:
 * the engine imports no Supabase client and no environment variable, so a
 * match played here cannot touch a row anywhere. That is the same guarantee
 * /replay has relied on since Stage 2.
 *
 * WHAT A VISITOR CAN TRY, and what it honestly does:
 *
 *   the tactic         Attacking, Balanced, Defensive, Counter -- the four a
 *                      manager picks from, read by the engine exactly as in
 *                      a real match
 *   an instruction     the list comes from lib/instructions, so a midfielder
 *                      is offered Press them and a forward Get in behind,
 *                      by the same rule the live panel uses
 *
 * In a real match those take effect from the next minute, while the match
 * keeps running. Here there is no server to send them to, so the match is
 * simply played again from kick-off with the new orders in it -- which is
 * said on screen, because a preview that quietly behaves differently from
 * the game is worse than no preview.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import PitchStage from '../match/[id]/PitchStage'
import { simulateMatch, FORMATIONS, DEFAULT_FORMATION } from '../../lib/engine/match-engine'
import { allowedFor, LABEL, type Instruction } from '../../lib/instructions'
import type { MatchEvent, Player, Tactic, Team } from '../../lib/engine/types'
import { CLUB, OPPONENT, XI, RIVAL_SIDE, engineSide } from './demo'

/** mulberry32, as everywhere else in the game: the same match every time */
function dice(seed: number) {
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
 * PLAY IT, ON A FIXED SEED.
 *
 * The engine draws its randomness from Math.random, so a seeded match means
 * lending it one -- which is what every sim/ harness and /replay does. It
 * happens out here, in a plain function, because swapping a global is not
 * something a React component body may do: the swap is put back in a finally,
 * so a throw inside the engine cannot leave the page with a loaded die.
 */
function play(mine: Team, theirs: Team, seed: number) {
  const rnd = dice(seed)
  const original = Math.random
  Math.random = rnd
  try {
    return simulateMatch(mine, theirs, { backgroundFootball: true })
  } finally {
    Math.random = original
  }
}

/** one passage of football, and when it is on screen */
interface Beat {
  ev: MatchEvent
  from: number
  to: number
  /** the instant the ball crosses the line, for a goal */
  goalAt: number | null
}

/** the live clock: one match minute is four real seconds */
const SECONDS_PER_MINUTE = 4
const SEED = 20261117

const TACTICS: Tactic[] = ['attacking', 'balanced', 'defensive', 'counter']
const SAY: Record<string, string> = {
  attacking: 'Attacking',
  balanced: 'Balanced',
  defensive: 'Defensive',
  counter: 'Counter',
}

const lineup = (t: Team) =>
  t.players.map((p) => ({ name: p.name, position: (p.plays ?? p.position) as string }))

export default function DemoMatch({ formation }: { formation: string }) {
  const [tactic, setTactic] = useState<Tactic>('attacking')
  const [told, setTold] = useState<Record<string, Instruction>>({})
  const [running, setRunning] = useState(true)
  const [elapsed, setElapsed] = useState(0)
  const [speed, setSpeed] = useState(1)

  /**
   * THE MATCH, PLAYED ONCE AND THEN WATCHED. The engine runs to full time
   * before a frame is drawn -- which is how the live game works too: the
   * result exists, and the screen is catching up with it.
   */
  const match = useMemo(() => {
    const mine = engineSide(
      XI.map((m) => ({
        name: m.name,
        position: m.position,
        rating: m.rating,
        plays: m.plays,
        profile: m.profile,
      })),
      CLUB,
      formation,
      tactic,
      3,
    )
    // what each man has been told, matched by name: these are the same
    // eleven the Squad area arranges
    mine.players = mine.players.map((p, i) => {
      const id = XI[i]?.id
      const want = id ? told[id] : undefined
      return want ? ({ ...p, instruction: want } as Player) : p
    })
    const theirs = RIVAL_SIDE('balanced')

    const result = play(mine, theirs, SEED)

    // only the minutes that reach the pitch; a gap with a whistle in it is
    // absorbed by the passage before it, as it is live
    const played = result.events.filter((e) => e.sequence && e.sequence.actions.length > 0)
    const beats: Beat[] = []
    let t = 0
    for (let i = 0; i < played.length; i++) {
      const ev = played[i]
      if (!ev.sequence || ev.sequence.actions.length === 0) continue
      const natural = ev.sequence.actions.reduce((s, a) => s + a.seconds, 0)
      const after = played[i + 1]
      const len = Math.max(1, (after ? after.minute - ev.minute : 1) * SECONDS_PER_MINUTE)
      let goalAt: number | null = null
      let run = 0
      for (const a of ev.sequence.actions) {
        run += a.seconds
        if (a.kind === 'goal') {
          goalAt = t + (natural > 0 ? (run / natural) * len : run)
          break
        }
      }
      beats.push({ ev, from: t, to: t + len, goalAt })
      t += len
    }
    return { mine, theirs, result, beats, length: t }
  }, [tactic, told, formation])

  /**
   * A NEW SET OF ORDERS IS A NEW MATCH: back to kick-off, still playing.
   *
   * Adjusted during render against the orders last watched, rather than in an
   * effect -- an effect would paint one frame of the old match at the new
   * minute first, which looks like a glitch and is one.
   */
  const orders = `${tactic}|${formation}|${Object.entries(told).sort().join()}`
  const [watching, setWatching] = useState(orders)
  if (watching !== orders) {
    setWatching(orders)
    setElapsed(0)
    setRunning(true)
  }

  // ---- the clock ---------------------------------------------------------

  const raf = useRef<number | null>(null)
  const last = useRef(0)
  useEffect(() => {
    if (!running) return
    last.current = performance.now()
    const tick = (now: number) => {
      // rAF deltas, not the wall clock, so a hidden tab pauses rather than
      // asking the renderer for the minute it missed all at once
      const dt = Math.min(0.25, (now - last.current) / 1000) * speed
      last.current = now
      setElapsed((e) => Math.min(match.length, e + dt))
      raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
    return () => { if (raf.current !== null) cancelAnimationFrame(raf.current) }
  }, [running, speed, match.length])

  // ---- what is on screen -------------------------------------------------

  const at = match.beats.findIndex((b) => elapsed >= b.from && elapsed < b.to)
  const index = at === -1 ? (elapsed >= match.length ? match.beats.length - 1 : 0) : at
  const beat = match.beats[index]
  const previous = index > 0 ? match.beats[index - 1] : null

  /** the score counts what has been SHOWN: a goal lands when the ball does */
  const goalsFor = (side: 'home' | 'away') =>
    match.beats.filter(
      (b) => b.ev.team === side
        && ['goal', 'penalty_goal', 'own_goal'].includes(b.ev.type)
        && elapsed >= (b.goalAt ?? b.to),
    ).length

  /**
   * THE CLOCK NEVER GOES BACKWARDS. Read from the passages already started
   * rather than from a ref: two moments can share a minute and a passage can
   * be shorter than the one before it, and a clock that ticks 38, 39, 38 is
   * the kind of thing a visitor notices and does not mention.
   */
  const minute = match.beats.reduce(
    (m, b) => (elapsed >= b.from && b.ev.minute > m ? b.ev.minute : m), 0,
  )

  const ended = elapsed >= match.length - 0.01
  const justScored = match.beats
    .filter((b) => b.goalAt !== null && elapsed >= b.goalAt && elapsed < b.goalAt + 6)
    .pop() ?? null

  /** background football says nothing, so the feed ignores it */
  const feed = match.beats
    .filter((b) => elapsed >= b.to && !b.ev.filler && b.ev.commentary)
    .slice(-5)
    .reverse()

  const shape = (f: string | undefined) =>
    (FORMATIONS[f ?? DEFAULT_FORMATION] ?? FORMATIONS[DEFAULT_FORMATION]).shape

  // ---- the orders a visitor can give ------------------------------------

  const tellable = XI
    .map((m) => ({ man: m, can: allowedFor((m.plays ?? m.position) as string) }))
    .filter((x) => x.can.length > 0)

  return (
    <section className="lk-area">
      <h2>Live Match</h2>
      <p className="lk-say">
        <b>{CLUB}</b> are at home to <b>{OPPONENT}</b>, and it has kicked off.
        A match runs about six minutes: one minute of football every four
        seconds, and you manage it while it happens.
      </p>

      <div className="lk-board">
        <span className="lk-side">{CLUB}</span>
        <strong className="lk-score">{goalsFor('home')} &ndash; {goalsFor('away')}</strong>
        <span className="lk-side right">{OPPONENT}</span>
      </div>
      <p className="lk-clock">
        <b>{ended ? 'Full time' : `${minute}'`}</b>
        <span>{ended ? 'the match is over' : 'live'}</span>
      </p>

      <PitchStage
        prev={previous?.ev ?? null}
        next={beat?.ev ?? null}
        prevAt={(beat?.from ?? 0) * 1000}
        nextAt={(beat?.to ?? 1) * 1000}
        now={elapsed * 1000}
        restartUntil={0}
        scored={
          justScored
            ? {
                team: justScored.ev.team,
                at: (justScored.goalAt as number) * 1000,
                who: justScored.ev.player,
                club: justScored.ev.team === 'home' ? CLUB : OPPONENT,
              }
            : null
        }
        ticker={[]}
        pausedFor={null}
        homeShape={shape(match.mine.formation)}
        awayShape={shape(match.theirs.formation)}
        homeColor="#E9A13B"
        awayColor="#2F6DF6"
        swapped={false}
        mode="sim"
        playAccount
        ended={ended}
        homeTactic={match.mine.tactic}
        awayTactic={match.theirs.tactic}
        homeLineup={lineup(match.mine)}
        awayLineup={lineup(match.theirs)}
      />

      <div className="lk-controls">
        <button type="button" onClick={() => setRunning((r) => !r)}>
          {ended ? 'Finished' : running ? 'Pause' : 'Play'}
        </button>
        <button type="button" onClick={() => { setElapsed(0); setRunning(true) }}>
          Watch again
        </button>
        {[1, 2, 4].map((x) => (
          <button
            key={x}
            type="button"
            className={speed === x ? 'on' : undefined}
            onClick={() => setSpeed(x)}
          >
            {x}&times;
          </button>
        ))}
      </div>

      <div className="lk-card">
        <h3>Commentary</h3>
        {feed.length === 0 ? (
          <p className="lk-note">The first ball is being played. Give it a moment.</p>
        ) : (
          <ul className="lk-feed">
            {feed.map((b, i) => (
              <li key={`${b.ev.minute}-${i}`}>
                <b>{b.ev.minute}&rsquo;</b>
                <span>{b.ev.commentary}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="lk-card">
        <h3>How they play</h3>
        <div className="lk-pills">
          {TACTICS.map((t) => (
            <button
              key={t}
              type="button"
              className={tactic === t ? 'on' : undefined}
              onClick={() => setTactic(t)}
            >
              {SAY[t]}
            </button>
          ))}
        </div>

        <h3 style={{ marginTop: '0.9rem' }}>Tell a player something</h3>
        <ul className="lk-tell">
          {tellable.map(({ man, can }) => (
            <li key={man.id}>
              <span className="who">
                {man.name}
                <i>{man.plays ?? man.position}</i>
              </span>
              <select
                value={told[man.id] ?? ''}
                aria-label={`What ${man.name} is told to do`}
                onChange={(e) => {
                  const want = e.target.value
                  setTold((was) => {
                    const next = { ...was }
                    if (!want) delete next[man.id]
                    else next[man.id] = want as Instruction
                    return next
                  })
                }}
              >
                <option value="">No instruction</option>
                {can.map((i) => (
                  <option key={i} value={i}>{LABEL[i]}</option>
                ))}
              </select>
            </li>
          ))}
        </ul>

        <p className="lk-demo-said">
          <b>Demo:</b> in your own match a tactic or an instruction takes
          effect from the next minute, while the match keeps running. Here
          there is nothing to send it to, so the match is played again from
          kick-off with your orders in it — by the same engine, so the
          football really does change.
        </p>
      </div>
    </section>
  )
}
