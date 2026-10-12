'use client'

/**
 * Tactix FM — watch a whole match, safely  (/replay)
 *
 * STAGE 2's viewing room. Ola needs to watch a complete match before the
 * new renderer goes anywhere near a real one, and he set the conditions:
 * the preview must not change a fixture, a result, a player's legs, a
 * club's coins, another manager's anything, or set any scheduled job
 * running.
 *
 * HOW THAT IS GUARANTEED, and it is by construction rather than by
 * configuration:
 *
 *   THIS PAGE NEVER TOUCHES THE DATABASE. Not read, not write. The match
 *   is played here, in the browser, by the real engine -- match-engine.ts
 *   imports nothing but its own types, attributes, commentary and
 *   narrative, and reaches for no Supabase client and no environment
 *   variable. The two sides are generated from a seed. There is no row
 *   anywhere for this match, so there is nothing for it to corrupt.
 *
 *   AND IT CANNOT BE SWITCHED ON IN PRODUCTION. PitchStage plays the
 *   account only when it is passed playAccount, and this is the only
 *   caller in the app that passes it. The live match page does not, so no
 *   setting on any deployment can turn it on there.
 *
 * WHAT IT IS NOT. The live match page is 2,400 lines of dugout, pauses,
 * substitutions and team talk. This is not that page. It is the same
 * PitchStage, the same narrative, the same timing model, with a scoreboard,
 * a clock, a feed and a goal banner around it -- enough to judge the
 * football by, which is what it is for. Said plainly so nobody mistakes
 * one for the other.
 *
 * THE CLOCK RUNS OFF THE FOOTBALL (Option A, Ola's choice). Every account
 * plays at life speed and the match minute follows the account being
 * played, rather than the account being squeezed into four seconds. A
 * match therefore takes about ten minutes. Nothing is ever hurried.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import PitchStage from '../match/[id]/PitchStage'
import { simulateMatch, FORMATIONS, DEFAULT_FORMATION } from '../../lib/engine/match-engine'
import type { MatchEvent, Player, Position, Tactic, Team } from '../../lib/engine/types'

/** mulberry32: the same match every time, so a fault can be looked at twice */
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

const FIRST = ['K.', 'O.', 'C.', 'A.', 'S.', 'T.', 'Y.', 'I.', 'R.', 'M.', 'E.', 'V.']
const LAST = ['Okafor', 'Chukwu', 'Diallo', 'Mensah', 'Afolabi', 'Dlamini', 'Owusu', 'Keita',
  'Adeyemi', 'Mokoena', 'Eze', 'Musa', 'Taiwo', 'Ndlovu', 'Toure', 'Asante']

function squad(prefix: string, rating: number, formation: string, rnd: () => number): Player[] {
  const shape = (FORMATIONS[formation] ?? FORMATIONS[DEFAULT_FORMATION]).shape
  const slots: Position[] = ['GK']
  const def: Position[] = ['LB', 'CB', 'CB', 'RB', 'CB']
  const mid: Position[] = ['LM', 'CM', 'CDM', 'CM', 'RM', 'CAM']
  const fwd: Position[] = ['ST', 'ST', 'LW', 'RW']
  for (let i = 0; i < shape.def; i++) slots.push(def[i % def.length])
  for (let i = 0; i < shape.mid; i++) slots.push(mid[i % mid.length])
  for (let i = 0; i < shape.fwd; i++) slots.push(fwd[i % fwd.length])
  return slots.map((pos, i) => ({
    name: `${FIRST[Math.floor(rnd() * FIRST.length)]} ${LAST[(i * 3 + Math.floor(rnd() * 5)) % LAST.length]}`,
    position: pos,
    rating: Math.max(40, Math.min(95, Math.round(rating + (rnd() - 0.5) * 12))),
    freshness: 100,
    prefix,
  } as Player))
}

/** one account, and when it starts and ends in the replay */
interface Beat {
  ev: MatchEvent
  from: number
  to: number
  /** the instant the ball crosses the line, for a goal */
  goalAt: number | null
}

export default function ReplayPage() {
  const [seed, setSeed] = useState(7)
  const [running, setRunning] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [speed, setSpeed] = useState(1)

  /**
   * THE MATCH, PLAYED ONCE AND THEN ONLY WATCHED. The engine runs to full
   * time the moment the page loads: the result exists before a single
   * frame is drawn, which is exactly how the live game works and is what
   * makes this a replay rather than a second simulation.
   */
  const match = useMemo(() => {
    const rnd = dice(seed)
    const home: Team = {
      name: 'Northside United', formation: '4-4-2', tactic: 'attacking' as Tactic,
      stadium: 4, players: squad('H', 74, '4-4-2', rnd),
    }
    const away: Team = {
      name: 'Rivertown Athletic', formation: '4-5-1', tactic: 'counter' as Tactic,
      stadium: 1, players: squad('A', 71, '4-5-1', rnd),
    }
    const original = Math.random
    Math.random = rnd
    let result
    try {
      result = simulateMatch(home, away)
    } finally {
      Math.random = original
    }

    // lay the accounts end to end, each at its own honest length
    const beats: Beat[] = []
    let t = 0
    for (const ev of result.events) {
      if (!ev.sequence || ev.sequence.actions.length === 0) continue
      const len = ev.sequence.actions.reduce((s, a) => s + a.seconds, 0)
      /**
       * WHEN THE BALL CROSSES THE LINE, which is not the end of the
       * passage: a goal is followed by the walk back to the centre
       * circle. The score must move at the finish, not four seconds
       * later when the restart is ready.
       */
      let goalAt: number | null = null
      let run = 0
      for (const a of ev.sequence.actions) {
        run += a.seconds
        if (a.kind === 'goal') { goalAt = t + run; break }
      }
      beats.push({ ev, from: t, to: t + len, goalAt })
      t += len
    }
    return { home, away, result, beats, length: t }
  }, [seed])

  // ---- the clock ---------------------------------------------------------
  const raf = useRef<number | null>(null)
  const last = useRef<number>(0)

  useEffect(() => {
    if (!running) return
    last.current = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(0.25, (now - last.current) / 1000) * speed
      last.current = now
      setElapsed((e) => Math.min(match.length, e + dt))
      raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
    return () => {
      if (raf.current !== null) cancelAnimationFrame(raf.current)
    }
  }, [running, speed, match.length])

  useEffect(() => {
    setElapsed(0)
    setRunning(false)
  }, [seed])

  // which account is on screen
  const at = match.beats.findIndex((b) => elapsed >= b.from && elapsed < b.to)
  const index = at === -1 ? (elapsed >= match.length ? match.beats.length - 1 : 0) : at
  const beat = match.beats[index]
  const previous = index > 0 ? match.beats[index - 1] : null

  /**
   * THE SCOREBOARD COUNTS WHAT HAS BEEN SHOWN, not what the engine knows.
   *
   * Ola's condition: a goal must be visibly completed before the score
   * changes. So the score is derived from the accounts already PLAYED --
   * and a goal only counts once its own account has finished, because the
   * ball crosses the line in the last second of it.
   */
  const shown = match.beats.filter((b) => elapsed >= b.to)
  const goalsFor = (side: 'home' | 'away') =>
    match.beats.filter(
      (b) => b.ev.team === side &&
        ['goal', 'penalty_goal', 'own_goal'].includes(b.ev.type) &&
        elapsed >= (b.goalAt ?? b.to),
    ).length

  // monotonic: the minute never goes backwards
  const minuteRef = useRef(0)
  const rawMinute = beat?.ev.minute ?? 0
  if (rawMinute > minuteRef.current) minuteRef.current = rawMinute
  if (elapsed === 0) minuteRef.current = 0
  const minute = minuteRef.current

  /** playback is over: a settled picture, not a frozen caption */
  const ended = elapsed >= match.length - 0.01

  const feed = shown.slice(-6).reverse()

  const clock = (s: number) =>
    `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

  /**
   * RECORD IT (chat 44). Ola asked for a watchable recording and I cannot
   * sign in to make one, so the page makes its own: MediaRecorder on the
   * pitch canvas, saved straight to his downloads. Preview page only.
   */
  const [taping, setTaping] = useState(false)
  const tape = useRef<MediaRecorder | null>(null)

  /**
   * RECORD THE WHOLE SCREEN, not just the canvas.
   *
   * The canvas recorder catches the pitch and nothing else, so the
   * scoreboard, the clock and the commentary have never been checked
   * against the football. getDisplayMedia records whatever Ola picks --
   * this tab -- so all four end up in one file with one clock.
   */
  const recordScreen = useCallback(async () => {
    if (tape.current) { tape.current.stop(); tape.current = null; setTaping(false); return }
    const media = navigator.mediaDevices as unknown as {
      getDisplayMedia?: (c: unknown) => Promise<MediaStream>
    }
    if (!media.getDisplayMedia) return
    const stream = await media.getDisplayMedia({ video: { frameRate: 30 }, audio: false })
    const chunks: BlobPart[] = []
    const rec = new MediaRecorder(stream, { mimeType: 'video/webm' })
    rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data) }
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop())
      const url = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' }))
      const a = document.createElement('a')
      a.href = url
      a.download = 'tactix-stage2-full.webm'
      a.click()
      URL.revokeObjectURL(url)
    }
    rec.start()
    tape.current = rec
    setTaping(true)
    setElapsed(0)
    setRunning(true)
  }, [])

  const record = useCallback(() => {
    if (tape.current) {
      tape.current.stop()
      tape.current = null
      setTaping(false)
      return
    }
    const canvas = document.querySelector('canvas') as HTMLCanvasElement | null
    if (!canvas) return
    const chunks: BlobPart[] = []
    const rec = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm' })
    rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data) }
    rec.onstop = () => {
      const url = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' }))
      const a = document.createElement('a')
      a.href = url
      a.download = 'tactix-stage2-match.webm'
      a.click()
      URL.revokeObjectURL(url)
    }
    rec.start()
    tape.current = rec
    setTaping(true)
    setElapsed(0)
    setRunning(true)
  }, [])

  const restart = useCallback(() => {
    setElapsed(0)
    setRunning(true)
  }, [])

  const lineup = (t: Team) =>
    t.players.map((p) => ({ name: p.name, position: (p.plays ?? p.position) as string }))

  // the goal just shown, for the banner
  const justScored = match.beats
    .filter((b) => ['goal', 'penalty_goal', 'own_goal'].includes(b.ev.type) && b.goalAt !== null)
    .filter((b) => elapsed >= (b.goalAt as number) && elapsed - (b.goalAt as number) < 4)
    .pop()
  const banner = justScored ? justScored.ev : null

  return (
    <main className="ce-page">
      <style>{css}</style>
      <div className="ce-frame">
        <p className="ce-flag">
          Stage 2 preview &middot; nothing here touches the database &middot; this match is
          played in your browser from seed {seed}
        </p>

        <header className="ce-board">
          <span className="ce-team">{match.home.name}</span>
          <strong className="ce-score">
            {goalsFor('home')} &ndash; {goalsFor('away')}
          </strong>
          <span className="ce-team right">{match.away.name}</span>
        </header>
        <p className="ce-clock">
          <b>{minute}&rsquo;</b>
          <span>
            {clock(elapsed)} of {clock(match.length)}
          </span>
        </p>

        <PitchStage
          prev={previous?.ev ?? null}
          next={beat?.ev ?? null}
          prevAt={(beat?.from ?? 0) * 1000}
          nextAt={(beat?.to ?? 1) * 1000}
          now={elapsed * 1000}
          restartUntil={0}
          scored={null}
          ticker={[]}
          pausedFor={null}
          homeShape={(FORMATIONS[match.home.formation ?? '4-4-2'] ?? FORMATIONS[DEFAULT_FORMATION]).shape}
          awayShape={(FORMATIONS[match.away.formation ?? '4-5-1'] ?? FORMATIONS[DEFAULT_FORMATION]).shape}
          homeColor="#E9A13B"
          awayColor="#2F6DF6"
          swapped={false}
          mode="sim"
          playAccount
          ended={ended}
          homeTactic={match.home.tactic}
          awayTactic={match.away.tactic}
          homeLineup={lineup(match.home)}
          awayLineup={lineup(match.away)}
        />

        {ended && (
          <p className="ce-fulltime">
            Full time &middot; {match.home.name} {goalsFor('home')}&ndash;{goalsFor('away')}{' '}
            {match.away.name}
          </p>
        )}

        {!ended && banner && (
          <p className="ce-goal" key={`${banner.minute}-${banner.player}`}>
            <b>GOAL!</b> {banner.player} &middot;{' '}
            {banner.team === 'home' ? match.home.name : match.away.name}
          </p>
        )}

        <div className="ce-controls">
          <button onClick={() => setRunning((r) => !r)}>{running ? 'Pause' : 'Play'}</button>
          <button onClick={restart}>Restart</button>
          {[1, 2, 4].map((x) => (
            <button key={x} className={speed === x ? 'on' : undefined} onClick={() => setSpeed(x)}>
              {x}&times;
            </button>
          ))}
          <button onClick={() => setSeed((s) => s + 1)}>Another match</button>
          <button className={taping ? 'on' : undefined} onClick={record}>
            {taping ? 'Stop and save' : 'Record pitch'}
          </button>
          <button className={taping ? 'on' : undefined} onClick={() => void recordScreen()}>
            {taping ? 'Stop and save' : 'Record everything'}
          </button>
        </div>

        <ul className="ce-feed">
          {feed.map((b, i) => (
            <li key={`${b.ev.minute}-${i}`} className={b.ev.team ?? undefined}>
              <span className="ce-min">{b.ev.minute}&rsquo;</span>
              <span>{b.ev.commentary}</span>
            </li>
          ))}
        </ul>

        <p className="ce-foot">
          Final score when it finishes: this match ends{' '}
          {match.result.homeScore}&ndash;{match.result.awayScore}. The engine decided that
          before a frame was drawn; the pitch is showing how it happened.
        </p>
      </div>
    </main>
  )
}

const css = `
.ce-page {
  --pitch:#0B1712; --raised:#132019; --rule:#26372D; --cream:#EDE7D9;
  --muted:#869A8D; --lamp:#E9A13B;
  min-height:100dvh; background:var(--pitch); color:var(--cream);
  font-family:'Inter',system-ui,sans-serif; padding:1rem 1rem 4rem;
}
.ce-frame { max-width: 46rem; margin: 0 auto; }
.ce-flag {
  margin:0 0 0.75rem; font-size:0.78rem; color:var(--muted);
  border:1px dashed var(--rule); border-radius:0.5rem; padding:0.4rem 0.6rem;
}
.ce-board { display:flex; align-items:center; justify-content:space-between; gap:0.75rem; }
.ce-team {
  font-family:'Barlow Semi Condensed',system-ui,sans-serif; font-weight:700;
  font-size:1.1rem; flex:1;
}
.ce-team.right { text-align:right; }
.ce-score {
  font-family:'Barlow Semi Condensed',system-ui,sans-serif; font-weight:700;
  font-size:2.2rem; letter-spacing:0.03em;
}
.ce-clock { display:flex; justify-content:space-between; margin:0.1rem 0 0.75rem; font-size:0.85rem; color:var(--muted); }
.ce-clock b { color:var(--lamp); font-size:1rem; }
.ce-goal {
  margin:0.6rem 0 0; padding:0.5rem 0.8rem; border-radius:0.5rem;
  background:#1E8E4E; color:#fff; font-size:0.95rem;
}
.ce-fulltime {
  margin:0.6rem 0 0; padding:0.5rem 0.8rem; border-radius:0.5rem;
  background:var(--raised); border:1px solid var(--rule); color:var(--cream);
  font-family:'Barlow Semi Condensed',system-ui,sans-serif; font-weight:700; font-size:1rem;
}
.ce-goal b { font-family:'Barlow Semi Condensed',system-ui,sans-serif; font-size:1.2rem; }
.ce-controls { display:flex; gap:0.4rem; flex-wrap:wrap; margin:0.9rem 0; }
.ce-controls button {
  background:transparent; color:var(--cream); border:1px solid var(--rule);
  border-radius:999px; padding:0.35rem 0.9rem; cursor:pointer;
  font-family:'Barlow Semi Condensed',system-ui,sans-serif; font-weight:600; font-size:0.9rem;
}
.ce-controls button.on { background:var(--lamp); color:#14100A; border-color:var(--lamp); }
.ce-feed { list-style:none; margin:0; padding:0; display:grid; gap:0.35rem; }
.ce-feed li {
  display:flex; gap:0.6rem; font-size:0.9rem; line-height:1.35;
  border-left:3px solid var(--rule); padding:0.3rem 0 0.3rem 0.6rem;
}
.ce-feed li.home { border-left-color:var(--lamp); }
.ce-feed li.away { border-left-color:#2F6DF6; }
.ce-min { color:var(--muted); min-width:2.2rem; }
.ce-foot { margin-top:1.5rem; font-size:0.8rem; color:var(--muted); line-height:1.5; }
`
