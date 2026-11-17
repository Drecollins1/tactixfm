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
 *   account only when it is passed playAccount, and only two callers pass
 *   it: this page, and /look-around, the public preview -- both of them
 *   playing invented football with no row behind it. The live match page
 *   does not, so no setting on any deployment can turn it on there.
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
import { STAGE_W, STAGE_H } from '../../lib/pitchView'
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

/**
 * THE RECORDING SHEET: the whole broadcast on one canvas.
 *
 * Bands down the page, in logical pixels. The pitch sits in the middle
 * at its own size so it is never rescaled, and the scoreboard, the
 * clock, the full-time line and the feed are painted around it from the
 * same frame -- which is the point. One canvas, one clock, so the score
 * on screen can be checked against the ball crossing the line.
 */
const SHEET_PAD = 18
const BOARD_H = 56
const CLOCK_H = 28
const BANNER_H = 38
const FEED_LINE = 27
const FEED_N = 6
const SHEET_W = STAGE_W + SHEET_PAD * 2
const SHEET_H =
  SHEET_PAD + BOARD_H + CLOCK_H + STAGE_H + BANNER_H + FEED_N * FEED_LINE + SHEET_PAD

const INK = {
  back: '#0B1712', raised: '#132019', rule: '#26372D',
  cream: '#EDE7D9', muted: '#869A8D', lamp: '#E9A13B',
  away: '#2F6DF6', goal: '#1E8E4E',
}
const SANS = 'system-ui, -apple-system, Segoe UI, sans-serif'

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
      // the harness plays what production plays: background football is on
      // for every match now, so a replay without it would be testing a build
      // nobody is running
      result = simulateMatch(home, away, { backgroundFootball: true })
    } finally {
      Math.random = original
    }

    /**
     * ?pace=live — EVERY MINUTE GETS FOUR SECONDS (chat 45).
     *
     * The replay lays accounts end to end at their natural length, which
     * is the honest way to watch football but is not what a manager sees.
     * Live, the clock is fixed: one match minute is four real seconds
     * whatever football is in it, so each passage is squeezed into the gap
     * before the next moment arrives. Measured on seed 7, that is 840
     * seconds of football in a 394 second match -- the replay runs 2.13x
     * long, and the squeeze is uneven: background passages a median 1.37x,
     * the engine's own a median 2.30x and sometimes twenty.
     *
     * Uniform 2x gets the duration right and the pacing wrong. This gets
     * both, by giving each passage the window the live page would give it,
     * so PitchStage compresses exactly as it does in a real match.
     *
     * A dev switch on a dev page, like ?clock=wall beside it. The default
     * is unchanged.
     */
    const live = typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('pace') === 'live'
    const SECONDS_PER_MINUTE = 4

    // the minutes that actually reach the pitch, so a gap containing a
    // whistle is absorbed by the passage before it, as it is live
    const played = result.events.filter(
      (e) => e.sequence && e.sequence.actions.length > 0,
    )

    // lay the accounts end to end, each at its own honest length
    const beats: Beat[] = []
    let t = 0
    for (let pi = 0; pi < played.length; pi++) {
      const ev = played[pi]
      if (!ev.sequence || ev.sequence.actions.length === 0) continue
      const natural = ev.sequence.actions.reduce((s, a) => s + a.seconds, 0)
      const after = played[pi + 1]
      // two moments in the same minute arrive together and share it, as the
      // live queue shares them; they do not get four seconds each
      const len = live
        ? Math.max(1, (after ? after.minute - ev.minute : 1) * SECONDS_PER_MINUTE)
        : natural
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
        if (a.kind === 'goal') {
          // scaled by the same squeeze the passage gets, or the score moves
          // at the wrong moment in live pacing
          goalAt = t + (natural > 0 ? (run / natural) * len : run)
          break
        }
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
    /**
     * ?clock=wall — THE HARNESS THAT CAN SEE THE LIVE BUG (chat 45).
     *
     * By default this page accumulates rAF deltas, so when the browser
     * stops giving frames the clock stops too and the pitch is never
     * behind. That is exactly why /replay has been clean all day while
     * Ola's phone was not: a LIVE match takes its clock from the wall,
     * which keeps running while the tab is hidden, and the renderer is
     * then asked for every second it missed at once.
     *
     * In wall mode the clock is Date.now(), like the live page. Hide
     * the tab, come back, and the bug is here too. Opt-in, so nothing
     * about the default page changes.
     */
    const wall = typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('clock') === 'wall'
    // captured when play/pause/speed changes, which is exactly when the
    // baseline should move; it deliberately does not follow every frame
    const from = { at: Date.now(), elapsed }
    const tick = (now: number) => {
      if (wall) {
        const e = from.elapsed + ((Date.now() - from.at) / 1000) * speed
        setElapsed(Math.min(match.length, e))
      } else {
        const dt = Math.min(0.25, (now - last.current) / 1000) * speed
        last.current = now
        setElapsed((e) => Math.min(match.length, e + dt))
      }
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

  /**
   * BACKGROUND FOOTBALL SAYS NOTHING (chat 45).
   *
   * narrateIdle fills the minutes the engine left empty. Those passages
   * carry no commentary at all, so listing them would put forty blank
   * lines through the feed. The pitch plays them; the feed ignores them.
   */
  const feed = shown.filter((b) => !b.ev.filler).slice(-6).reverse()

  const clock = (s: number) =>
    `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

  /**
   * RECORD IT (chat 44). Ola asked for a watchable recording and I cannot
   * sign in to make one, so the page makes its own: MediaRecorder on the
   * pitch canvas, saved straight to his downloads. Preview page only.
   */
  const [taping, setTaping] = useState<'' | 'pitch' | 'all'>('')
  const tape = useRef<MediaRecorder | null>(null)

  /**
   * WHAT THE FRAME SAYS, for the painter to read.
   *
   * The recorder runs on requestAnimationFrame, outside React, so it
   * cannot close over state without reading a stale copy of it. This ref
   * is rewritten on every render and is the only thing the painter looks
   * at, which keeps the painted scoreboard and the painted pitch on the
   * same frame as each other.
   */
  const frame = useRef({
    home: '', away: '', hg: 0, ag: 0,
    minute: 0, clock: '0:00', total: '0:00',
    ended: false, goal: null as string | null,
    feed: [] as { minute: number; text: string; side: string | null }[],
  })

  /** one frame of the broadcast: board, clock, pitch, full time, feed */
  const paint = useCallback((sheet: HTMLCanvasElement, scale: number) => {
    const ctx = sheet.getContext('2d')
    const pitch = document.querySelector('canvas.ce-pitch') as HTMLCanvasElement | null
    if (!ctx) return
    const f = frame.current
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    ctx.fillStyle = INK.back
    ctx.fillRect(0, 0, SHEET_W, SHEET_H)
    ctx.textBaseline = 'middle'

    let y = SHEET_PAD

    // the scoreboard
    ctx.fillStyle = INK.cream
    ctx.font = `600 19px ${SANS}`
    ctx.textAlign = 'left'
    ctx.fillText(f.home, SHEET_PAD, y + BOARD_H / 2)
    ctx.textAlign = 'right'
    ctx.fillText(f.away, SHEET_W - SHEET_PAD, y + BOARD_H / 2)
    ctx.textAlign = 'center'
    ctx.font = `700 30px ${SANS}`
    ctx.fillText(`${f.hg} – ${f.ag}`, SHEET_W / 2, y + BOARD_H / 2)
    y += BOARD_H

    // the clock: the match minute, and how far into the playback we are
    ctx.font = `700 17px ${SANS}`
    ctx.fillStyle = INK.lamp
    ctx.textAlign = 'left'
    ctx.fillText(`${f.minute}’`, SHEET_PAD, y + CLOCK_H / 2)
    ctx.font = `400 14px ${SANS}`
    ctx.fillStyle = INK.muted
    ctx.textAlign = 'right'
    ctx.fillText(`${f.clock} of ${f.total}`, SHEET_W - SHEET_PAD, y + CLOCK_H / 2)
    y += CLOCK_H

    // the football, at its own size, never rescaled
    if (pitch) ctx.drawImage(pitch, SHEET_PAD, y, STAGE_W, STAGE_H)
    y += STAGE_H

    // full time, or the goal just scored
    const band = y + 4
    if (f.ended) {
      ctx.fillStyle = INK.raised
      ctx.fillRect(SHEET_PAD, band, STAGE_W, BANNER_H - 8)
      ctx.strokeStyle = INK.rule
      ctx.lineWidth = 1
      ctx.strokeRect(SHEET_PAD + 0.5, band + 0.5, STAGE_W - 1, BANNER_H - 9)
      ctx.fillStyle = INK.cream
      ctx.font = `600 15px ${SANS}`
      ctx.textAlign = 'center'
      ctx.fillText(
        `Full time · ${f.home} ${f.hg}–${f.ag} ${f.away}`,
        SHEET_W / 2, band + (BANNER_H - 8) / 2)
    } else if (f.goal) {
      // quiet, like the page's own line: the pitch above is doing the shouting
      ctx.fillStyle = INK.raised
      ctx.fillRect(SHEET_PAD, band, STAGE_W, BANNER_H - 8)
      ctx.fillStyle = INK.goal
      ctx.fillRect(SHEET_PAD, band, 3, BANNER_H - 8)
      ctx.fillStyle = INK.cream
      ctx.font = `500 14px ${SANS}`
      ctx.textAlign = 'center'
      ctx.fillText(f.goal, SHEET_W / 2, band + (BANNER_H - 8) / 2)
    }
    y += BANNER_H

    // the commentary, newest first, exactly as the page lists it
    ctx.textAlign = 'left'
    for (let i = 0; i < FEED_N; i++) {
      const line = f.feed[i]
      if (!line) break
      const top = y + i * FEED_LINE
      ctx.fillStyle = INK.raised
      ctx.fillRect(SHEET_PAD, top, STAGE_W, FEED_LINE - 4)
      ctx.fillStyle = line.side === 'away' ? INK.away : INK.lamp
      ctx.fillRect(SHEET_PAD, top, 3, FEED_LINE - 4)
      ctx.font = `400 12px ${SANS}`
      ctx.fillStyle = INK.muted
      ctx.fillText(`${line.minute}’`, SHEET_PAD + 14, top + (FEED_LINE - 4) / 2)
      ctx.fillStyle = INK.cream
      let text = line.text
      while (ctx.measureText(text).width > STAGE_W - 66 && text.length > 8) {
        text = text.slice(0, -2)
      }
      ctx.fillText(text, SHEET_PAD + 48, top + (FEED_LINE - 4) / 2)
    }
  }, [])

  /** save whatever was taped, under a name that says what is in it */
  const saveAs = (chunks: BlobPart[], name: string) => {
    const url = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' }))
    const a = document.createElement('a')
    a.href = url
    a.download = name
    a.click()
    URL.revokeObjectURL(url)
  }

  /**
   * RECORD EVERYTHING — drawn by the page, not grabbed off the screen.
   *
   * This used to call getDisplayMedia, and every one of that call's
   * failure modes is silent: no picker outside a secure context, a
   * cancelled picker, a rejected promise swallowed by `void`. Nothing
   * appeared, nothing said why, and both files Ola came back with were
   * 1230x757 and 1106x681 -- which are 820x505, the pitch canvas, at his
   * device pixel ratio. The screen was never the source.
   *
   * So the page composites its own frame instead and records that. No
   * permission, no picker, no second source to pick the wrong one of,
   * and the output size is ours: 856 x 820 logical, doubled.
   */
  const recordAll = useCallback(() => {
    if (tape.current) { tape.current.stop(); return }
    if (!document.querySelector('canvas.ce-pitch')) return
    const scale = 2
    const sheet = document.createElement('canvas')
    sheet.width = SHEET_W * scale
    sheet.height = SHEET_H * scale
    let live = true
    const draw = () => {
      if (!live) return
      paint(sheet, scale)
      requestAnimationFrame(draw)
    }
    draw()
    const chunks: BlobPart[] = []
    const rec = new MediaRecorder(sheet.captureStream(30), { mimeType: 'video/webm' })
    rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data) }
    rec.onstop = () => {
      live = false
      tape.current = null
      setTaping('')
      saveAs(chunks, 'tactix-stage2-everything.webm')
    }
    rec.start()
    tape.current = rec
    setTaping('all')
    setElapsed(0)
    setRunning(true)
  }, [paint])

  /** the pitch on its own, for looking closely at the football */
  const record = useCallback(() => {
    if (tape.current) { tape.current.stop(); return }
    const canvas = document.querySelector('canvas.ce-pitch') as HTMLCanvasElement | null
    if (!canvas) return
    const chunks: BlobPart[] = []
    const rec = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm' })
    rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data) }
    rec.onstop = () => {
      tape.current = null
      setTaping('')
      saveAs(chunks, 'tactix-stage2-pitch.webm')
    }
    rec.start()
    tape.current = rec
    setTaping('pitch')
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

  // the painter's only source, rewritten every render
  frame.current = {
    home: match.home.name,
    away: match.away.name,
    hg: goalsFor('home'),
    ag: goalsFor('away'),
    minute,
    clock: clock(elapsed),
    total: clock(match.length),
    ended,
    goal: banner
      ? `GOAL!  ${banner.player} · ` +
        `${banner.team === 'home' ? match.home.name : match.away.name}`
      : null,
    feed: feed.map((b) => ({
      minute: b.ev.minute, text: b.ev.commentary, side: b.ev.team ?? null,
    })),
  }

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
          /**
           * The same celebration the live match gets. `at` is in playback
           * milliseconds because that is the clock PitchStage is given
           * here, so it keeps its place at 1x and at 4x -- and it is
           * goalAt, the instant the ball crosses the line, which is the
           * same instant the scoreboard above changes.
           */
          scored={
            justScored
              ? {
                  team: justScored.ev.team,
                  at: (justScored.goalAt as number) * 1000,
                  who: justScored.ev.player,
                  club: justScored.ev.team === 'home' ? match.home.name : match.away.name,
                }
              : null
          }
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

        {/* the pitch carries the celebration; this is the spoken one */}
        {!ended && banner && (
          <p
            className="ce-goal"
            key={`${banner.minute}-${banner.player}`}
            role="status"
            aria-live="assertive"
          >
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
          {/* only the one that is running says so, so neither can be mistaken
              for the other halfway through a nine-minute match */}
          <button
            className={taping === 'pitch' ? 'on' : undefined}
            disabled={taping === 'all'}
            onClick={record}
          >
            {taping === 'pitch' ? 'Stop and save pitch' : 'Record pitch'}
          </button>
          <button
            className={taping === 'all' ? 'on' : undefined}
            disabled={taping === 'pitch'}
            onClick={recordAll}
          >
            {taping === 'all' ? 'Stop and save everything' : 'Record everything'}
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
/* the pitch shouts; this one only speaks, so a screen reader has
   something to read and the celebration is not doubled (chat 45) */
.ce-goal {
  margin:0.6rem 0 0; padding:0.35rem 0.7rem; border-radius:0.5rem;
  background:var(--raised); border-left:3px solid #1E8E4E;
  color:var(--cream); font-size:0.85rem;
}
.ce-fulltime {
  margin:0.6rem 0 0; padding:0.5rem 0.8rem; border-radius:0.5rem;
  background:var(--raised); border:1px solid var(--rule); color:var(--cream);
  font-family:'Barlow Semi Condensed',system-ui,sans-serif; font-weight:700; font-size:1rem;
}
.ce-goal b { font-family:'Barlow Semi Condensed',system-ui,sans-serif; font-size:0.95rem; }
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
