'use client'

/**
 * Tactix FM — the live pitch
 *
 * Lifted out of page.tsx (chat 43), which had grown to three thousand lines
 * with this buried in the middle of it. The motion itself lives in
 * lib/pitchMotion.ts, so sim/pitch.ts can measure the same functions this
 * draws with.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  W, H, MID_X, MID_Y, clampN, ballAt, traitsOf, targetsAt, follow,
  type Moment,
} from '../../../lib/pitchMotion'

export interface PitchProps {
  prev: Moment | null
  next: Moment | null
  prevAt: number
  nextAt: number
  now: number
  /** while this is in the future, everyone stands at their kickoff spots */
  restartUntil: number
  /** the goal just scored, so the net can flash */
  scored: { team: 'home' | 'away' | null; at: number } | null
  /** substitutions and tactic changes to slide across the pitch */
  ticker: { ev: Moment; at: number }[]
  /** how many defenders, midfielders and forwards each side lines up with */
  homeShape: { def: number; mid: number; fwd: number }
  awayShape: { def: number; mid: number; fwd: number }
  /** seconds left of a pause, or null when play is running */
  pausedFor: number | null
  homeColor: string
  awayColor: string
  /**
   * The sides have changed ends: true once the half-time whistle has gone
   * (chat 41). Ola and Dare both noticed the teams never swapped.
   */
  swapped: boolean
  /**
   * The boards round the pitch (chat 43). Served once per viewing by
   * /api/adverts; an empty list simply leaves the perimeter bare.
   */
  adverts?: { id: string; sponsor: string; body: string; bg: string; fg: string }[]
}

/**
 * What the moment is, in two or three words, to sit beside the ball while the
 * commentary says the same thing (chat 42). Managers said they could not tell
 * what the pitch was doing; the engine knew all along and never put it on the
 * picture.
 */
const SAYS: Record<string, string> = {
  goal: 'GOAL',
  own_goal: 'OWN GOAL',
  penalty_goal: 'PENALTY SCORED',
  penalty_missed: 'PENALTY MISSED',
  shot_saved: 'SAVED',
  shot_missed: 'OFF TARGET',
  shot_blocked: 'BLOCKED',
  corner: 'CORNER',
  offside: 'OFFSIDE',
  foul: 'FOUL',
  yellow_card: 'YELLOW CARD',
  red_card: 'RED CARD',
  tackle: 'WINS IT BACK',
  attack: 'ON THE BALL',
  substitution: 'SUBSTITUTION',
}

/**
 * THE BOARDS (chat 43).
 *
 * Room left above and below the playing area, outside the touchlines, so not
 * one coordinate of the motion changes -- the pitch is still 680 by 440 and
 * everything that moves still works in it. The viewBox simply grows.
 *
 * Three panels a side. They do not all turn over together: each runs on the
 * same interval started at a different moment, which is both how real LED
 * boards behave and the difference between a pitch that looks lived-in and
 * six signs blinking in unison.
 */
const BOARD_ROOM = 34
const BOARD_H = 23
const BOARD_GAP = 6
const PANELS = 3
const TURN_MS = 5500

/**
 * HOW THE PITCH MOVES (chat 43).
 *
 * The geometry was never the problem. The animation was. Every shirt's
 * position was worked out twice a second, when the page's clock ticked, and
 * then handed to CSS with a transition of up to a second. So no dot ever
 * arrived anywhere -- each was permanently part-way through a glide towards a
 * target that had already been replaced -- and all twenty-two began that glide
 * on the same 500ms beat with the same easing curve. That is exactly what
 * managers were describing: they drift, and they drift together.
 *
 * So motion is no longer CSS's job. Positions are a continuous function of
 * time, sampled every animation frame and written straight to each element,
 * and each man closes on his own target at his own rate. React draws the pitch
 * once and the loop moves it, so nothing re-renders at sixty frames a second.
 */
export default function Pitch({
  prev, next, prevAt, nextAt, now, restartUntil, scored, ticker, pausedFor,
  homeShape, awayShape, homeColor, awayColor, swapped, adverts = [],
}: PitchProps) {
  // nothing is happening at kickoff, half time or full time, and while play is
  // paused nothing moves at all, so the pitch itself shows the stoppage
  const stopped =
    prev !== null && ['kickoff', 'half_time', 'full_time'].includes(prev.type)
  const frozen = pausedFor !== null || stopped

  const homeTraits = useMemo(
    () => traitsOf(homeShape, true),
    [homeShape.def, homeShape.mid, homeShape.fwd],
  )
  const awayTraits = useMemo(
    () => traitsOf(awayShape, false),
    [awayShape.def, awayShape.mid, awayShape.fwd],
  )

  /**
   * Which advert a board is showing comes from the clock, and the server's
   * clock is not the browser's -- so the two rendered different text and React
   * threw a hydration mismatch. Until the page is running in the browser every
   * board shows the first of its list, which both sides agree on.
   */
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  const homeDots = useRef<(SVGGElement | null)[]>([])
  const awayDots = useRef<(SVGGElement | null)[]>([])
  const homeRings = useRef<(SVGCircleElement | null)[]>([])
  const awayRings = useRef<(SVGCircleElement | null)[]>([])
  const ballDot = useRef<SVGGElement | null>(null)
  const label = useRef<SVGGElement | null>(null)

  /** where every man actually is this frame, as against where he is headed */
  const standing = useRef<{
    home: { x: number; y: number }[]
    away: { x: number; y: number }[]
  }>({ home: [], away: [] })

  /**
   * The loop reads the latest props from here rather than taking them as
   * dependencies, so it starts once and runs for the life of the pitch. Were it
   * to restart on every new event, every dot would be re-seeded mid-stride.
   */
  const live = useRef({
    prev, next, prevAt, nextAt, restartUntil, frozen, homeTraits, awayTraits, swapped,
    // the page's clock is corrected against the server's, so the pitch must use
    // the same correction or it runs ahead of the commentary
    offset: now - Date.now(),
  })
  live.current = {
    prev, next, prevAt, nextAt, restartUntil, frozen, homeTraits, awayTraits, swapped,
    offset: now - Date.now(),
  }

  useEffect(() => {
    let raf = 0
    let last = performance.now()

    const step = (ts: number) => {
      // a tab left in the background hands back one enormous frame; capping it
      // means the dots resume from where they stood rather than teleporting
      const dt = clampN((ts - last) / 1000, 0, 0.05)
      last = ts
      const L = live.current
      const ball = ballAt(
        L.prev, L.next, L.prevAt, L.nextAt, Date.now() + L.offset, L.restartUntil, L.frozen,
      )
      const held = ball.restart || L.frozen

      if (ballDot.current) {
        // the ball needs no smoothing: its path is already continuous in time
        ballDot.current.style.transform = `translate(${ball.x}px, ${ball.y}px)`
      }

      for (const home of [true, false] as const) {
        const traits = home ? L.homeTraits : L.awayTraits
        const want = targetsAt(traits, ball, held, home)
        const have = home ? standing.current.home : standing.current.away
        const els = home ? homeDots.current : awayDots.current

        // a substitution can change the shape mid-match, and with it how many
        // men stand on a line: start those where they belong rather than slide
        if (have.length !== want.length) {
          have.length = 0
          for (const w of want) have.push({ ...w })
        }

        follow(have, want, traits, dt)
        for (let i = 0; i < want.length; i++) {
          const el = els[i]
          if (el) el.style.transform = `translate(${have[i].x}px, ${have[i].y}px)`
        }
      }

      /**
       * THE MAN ON THE BALL (chat 42). The commentary names someone every
       * moment and the pitch named nobody, so the words and the picture were
       * two separate things. Measured against where he actually is rather than
       * where he is headed, so the ring sits on a dot and not beside it.
       */
      const side = held || !L.prev?.team ? null : L.prev.team
      let onBall = -1
      if (side && ball.holding) {
        const have = side === 'home' ? standing.current.home : standing.current.away
        let best = Infinity
        have.forEach((p, i) => {
          const d = (p.x - ball.x) ** 2 + (p.y - ball.y) ** 2
          if (d < best) {
            best = d
            onBall = i
          }
        })
      }
      for (const home of [true, false] as const) {
        const rings = home ? homeRings.current : awayRings.current
        const on = side === (home ? 'home' : 'away')
        for (let i = 0; i < rings.length; i++) {
          const r = rings[i]
          if (r) r.style.opacity = on && i === onBall ? '0.85' : '0'
        }
      }

      if (label.current) {
        const show = ball.holding && !held && L.prev?.player && SAYS[L.prev.type]
        label.current.style.opacity = show ? '1' : '0'
        label.current.setAttribute(
          'transform',
          `translate(${clampN(L.swapped ? W - ball.x : ball.x, 92, W - 92)}, ${clampN(ball.y - 30, 20, H - 24)})`,
        )
      }

      raf = requestAnimationFrame(step)
    }

    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [])

  /**
   * Drawn once. No CSS transition on anything that moves -- the loop above is
   * the only thing allowed to place a dot, and a transition would be a second
   * animation fighting it for the same property.
   */
  function team(home: boolean) {
    const traits = home ? homeTraits : awayTraits
    return traits.map((_, i) => (
      <g
        key={`${home ? 'h' : 'a'}${i}`}
        ref={(el) => {
          if (home) homeDots.current[i] = el
          else awayDots.current[i] = el
        }}
      >
        <circle
          ref={(el) => {
            if (home) homeRings.current[i] = el
            else awayRings.current[i] = el
          }}
          r="17"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="2.5"
          opacity="0"
        />
        <circle r="11" fill={home ? homeColor : awayColor} stroke="#0B1712" strokeWidth="2.5" />
      </g>
    ))
  }

  /**
   * Drawn outside the mirrored group on purpose: when the sides change ends at
   * half time the pitch flips, and a flipped advertising board is worse than
   * no advertising board.
   */
  const boards = adverts.length === 0 ? null : (
    <g>
      {([-1, 1] as const).map((side) =>
        Array.from({ length: PANELS }, (_, p) => {
          const span = (W - BOARD_GAP * (PANELS + 1)) / PANELS
          const x = BOARD_GAP + p * (span + BOARD_GAP)
          const y = side === -1 ? -BOARD_ROOM + 5 : H + BOARD_ROOM - BOARD_H - 5
          /**
           * All six panels turn over together, each one seat further along the
           * list, so no two ever show the same board. Running them on separate
           * phases instead -- which is what this did first -- let neighbouring
           * panels land on the same advert whenever their phases crossed.
           *
           * A real stadium's boards change in unison too; the staggered look
           * comes from the sweep across them, which is the fade delay below.
           */
          const seat = p + (side === 1 ? PANELS : 0)
          const slot = (mounted ? Math.floor(now / TURN_MS) : 0) + seat
          const ad = adverts[((slot % adverts.length) + adverts.length) % adverts.length]
          /**
           * Long copy shrinks to fit. The estimate assumes the condensed face
           * has loaded, and if it has not the fallback is far wider -- so the
           * panel is clipped as well. Belt and braces, because a board running
           * over its neighbour is the sort of thing a paying sponsor notices.
           */
          const size = Math.min(13, (span - 18) / (ad.body.length * 0.56))
          const clip = `ce-board-${side === 1 ? 'b' : 't'}${p}`
          return (
            <g key={`${side}${p}`}>
              <clipPath id={clip}>
                <rect x={x} y={y} width={span} height={BOARD_H} rx={2} />
              </clipPath>
              <rect x={x} y={y} width={span} height={BOARD_H} rx={2} fill={ad.bg} />
              <rect
                x={x}
                y={y}
                width={span}
                height={BOARD_H}
                rx={2}
                fill="none"
                stroke="rgba(0,0,0,0.35)"
              />
              <text
                key={ad.id}
                clipPath={`url(#${clip})`}
                className="ce-ad"
                style={{ animationDelay: `${seat * 70}ms` }}
                x={x + span / 2}
                y={y + BOARD_H / 2 + size * 0.36}
                fill={ad.fg}
                fontSize={size}
                fontFamily="'Barlow Semi Condensed', system-ui, sans-serif"
                fontWeight="700"
                letterSpacing="0.06em"
                textAnchor="middle"
              >
                {ad.body}
              </text>
            </g>
          )
        }),
      )}
    </g>
  )

  return (
    <svg
      className="ce-pitch"
      viewBox={`0 ${-BOARD_ROOM} ${W} ${H + BOARD_ROOM * 2}`}
      role="img"
      aria-label="The match, drawn from the live commentary"
    >
      <style>{`@keyframes ce-ad-in { from { opacity: 0 } to { opacity: 1 } }
        .ce-ad { animation: ce-ad-in 420ms ease-out backwards }`}</style>
      {boards}
      <rect x="0" y="0" width={W} height={H} fill="#2E7D3A" />
      {Array.from({ length: 8 }, (_, i) => (
        <rect key={i} x={i * (W / 8)} y="0" width={W / 16} height={H} fill="#2A7335" />
      ))}
      <g fill="none" stroke="rgba(255,255,255,0.75)" strokeWidth="2">
        <rect x="6" y="6" width={W - 12} height={H - 12} />
        <line x1={MID_X} y1="6" x2={MID_X} y2={H - 6} />
        <circle cx={MID_X} cy={MID_Y} r="55" />
        <rect x="6" y={MID_Y - 110} width="100" height="220" />
        <rect x={W - 106} y={MID_Y - 110} width="100" height="220" />
        <rect x="6" y={MID_Y - 45} width="36" height="90" />
        <rect x={W - 42} y={MID_Y - 45} width="36" height="90" />
        <rect x="0" y={MID_Y - 30} width="6" height="60" />
        <rect x={W - 6} y={MID_Y - 30} width="6" height="60" />
      </g>
      {/*
        EVERYTHING THAT MOVES, mirrored in the second half so the sides change
        ends as they do in football (chat 41). The pitch itself is symmetrical,
        so only players, ball and the goal flash need turning round; the ticker
        and the stoppage card stay as they are so their text reads normally.
      */}
      <g transform={swapped ? `translate(${W} 0) scale(-1 1)` : undefined}>
      {/* the net flashes where the goal went in */}
      {scored && Date.now() < scored.at + 3000 && (
        <g className="ce-net">
          <rect
            x={scored.team === 'home' ? W - 42 : 6}
            y={MID_Y - 45}
            width="36"
            height="90"
            fill="#7CF2A8"
            opacity="0.55"
          />
          <circle
            cx={scored.team === 'home' ? W - 24 : 24}
            cy={MID_Y}
            r="30"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="3"
            className="ce-ripple"
          />
        </g>
      )}

      {/* Arrows showing which way each side attacks were tried here and taken
          out again (chat 42, Ola). The shape of the play says it. */}

      {team(true)}
      {team(false)}
      <g ref={ballDot}>
        <circle r="7" fill="#FFFFFF" stroke="#0B1712" strokeWidth="2" />
      </g>
      </g>

      {/*
        WHAT JUST HAPPENED, ON THE PITCH (chat 42). Shown only while the ball
        is still sitting on the moment the commentary is reading out, so the
        words and the picture are the same event. Outside the mirrored group
        on purpose -- inside it the text would come out backwards at half
        time -- so the ball's position is flipped by hand instead.
      */}
      <g ref={label} style={{ opacity: 0 }}>
        <rect x={-88} y={-15} width={176} height={26} rx={13} fill="#0B1712" opacity="0.82" />
        <text
          x={0}
          y={3}
          fill="#EDE7D9"
          fontSize="14"
          fontFamily="'Barlow Semi Condensed', system-ui, sans-serif"
          fontWeight="600"
          textAnchor="middle"
        >
          {prev?.player && SAYS[prev.type] ? `${prev.player} · ${SAYS[prev.type]}` : ''}
        </text>
      </g>

      {/* the stoppage, shown on the pitch itself */}
      {pausedFor !== null && (
        <g>
          <rect x="0" y="0" width={W} height={H} fill="#0B1712" opacity="0.55" />
          <rect x={W / 2 - 165} y={MID_Y - 34} width="330" height="68" rx="4" fill="#0B1712" opacity="0.95" />
          <rect x={W / 2 - 165} y={MID_Y - 34} width="330" height="68" rx="4" fill="none" stroke="#E9A13B" strokeWidth="2" />
          <text
            x={W / 2}
            y={MID_Y - 6}
            fill="#E9A13B"
            fontSize="26"
            fontFamily="'Barlow Semi Condensed', system-ui, sans-serif"
            fontWeight="700"
            textAnchor="middle"
          >
            STOPPAGE
          </text>
          <text
            x={W / 2}
            y={MID_Y + 22}
            fill="#EDE7D9"
            fontSize="18"
            fontFamily="'Barlow Semi Condensed', system-ui, sans-serif"
            textAnchor="middle"
          >
            {`Play resumes in ${pausedFor}s`}
          </text>
        </g>
      )}

      {/* changes slide in on the side of the club making them */}
      {ticker.map((x, i) => {
        const left = x.ev.team === 'home'
        const y = H - 34 - i * 44
        return (
          <g key={`${x.at}-${i}`} className={left ? 'ce-tick from-left' : 'ce-tick from-right'}>
            <rect
              x={left ? 8 : W / 2 - 8}
              y={y - 20}
              width={W / 2}
              height="34"
              rx="3"
              fill="#0B1712"
              opacity="0.88"
            />
            <rect
              x={left ? 8 : W / 2 - 8}
              y={y - 20}
              width="5"
              height="34"
              fill={left ? homeColor : awayColor}
            />
            <text
              x={left ? 24 : W / 2 + 8}
              y={y}
              fill="#EDE7D9"
              fontSize="17"
              fontFamily="'Barlow Semi Condensed', system-ui, sans-serif"
              fontWeight="700"
            >
              {(x.ev.type === 'substitution' ? '\u21C5 ' : '\u2699 ') + x.ev.commentary}
            </text>
          </g>
        )
      })}
    </svg>
  )
}
