'use client'

/**
 * Tactix FM — the pitch, on its own (development only)
 *
 * The live pitch can only be reached by signing in and waiting for a match to
 * kick off, which makes it the one part of the game that was repeatedly
 * rebuilt without anybody looking at it first. This feeds the real component a
 * made-up run of moments so it can be watched at any time.
 *
 * It stays reachable in production, unlisted, so the new look can be judged on
 * the phone it has to work on before the live match screen is touched. It
 * reads nothing and writes nothing -- the moments below are made up and the
 * boards are the house ones.
 */

import { useEffect, useRef, useState } from 'react'
import Pitch from '../../match/[id]/Pitch'
import PitchStage from '../../match/[id]/PitchStage'
import type { Moment } from '../../../lib/pitchMotion'
import type { Weather } from '../../../lib/pitchWeather'
import BoardLinks from '../../match/[id]/BoardLinks'

const GAP = 4000

const RUN: Moment[] = [
  { minute: 0, type: 'kickoff', team: null, player: null, commentary: 'Under way.' },
  { minute: 1, type: 'attack', team: 'home', player: 'K. Okonkwo', commentary: '' },
  { minute: 2, type: 'tackle', team: 'away', player: 'S. Dlamini', commentary: '' },
  { minute: 3, type: 'attack', team: 'away', player: 'R. Toure', commentary: '' },
  { minute: 4, type: 'shot_saved', team: 'away', player: 'R. Toure', commentary: '' },
  { minute: 5, type: 'corner', team: 'away', player: 'M. Eze', commentary: '' },
  { minute: 6, type: 'shot_missed', team: 'away', player: 'O. Asante', commentary: '' },
  { minute: 7, type: 'attack', team: 'home', player: 'I. Taiwo', commentary: '' },
  { minute: 8, type: 'foul', team: 'away', player: 'B. Ibrahim', commentary: '' },
  { minute: 9, type: 'yellow_card', team: 'away', player: 'B. Ibrahim', commentary: '' },
  { minute: 10, type: 'attack', team: 'home', player: 'K. Musa', commentary: '' },
  { minute: 11, type: 'goal', team: 'home', player: 'K. Musa', commentary: '' },
  { minute: 12, type: 'attack', team: 'away', player: 'C. Mokoena', commentary: '' },
  { minute: 13, type: 'offside', team: 'away', player: 'N. Afolabi', commentary: '' },
  { minute: 14, type: 'attack', team: 'home', player: 'U. Adeyemi', commentary: '' },
  { minute: 15, type: 'shot_blocked', team: 'home', player: 'U. Adeyemi', commentary: '' },
  { minute: 45, type: 'half_time', team: null, player: null, commentary: 'Half time.' },
]

/** the house boards 047 seeds, so the dev pitch shows what a real one will */
const BOARDS = [
  { id: '1', sponsor: 'Tactix FM', body: 'TACTIX FM · MANAGE YOUR CLUB', bg: '#0B1712', fg: '#E9A13B' },
  { id: '2', sponsor: 'Tactix FM', body: 'BRING A FRIEND · TACTIX FM', bg: '#0B1712', fg: '#EDE7D9' },
  { id: '3', sponsor: 'Tactix FM', body: 'THE WINDOW IS OPEN · MAKE AN OFFER', bg: '#132019', fg: '#7CF2A8' },
  { id: '4', sponsor: 'Tactix FM', body: 'TEAM TALKS WIN POINTS', bg: '#132019', fg: '#EDE7D9' },
  { id: '5', sponsor: 'Tactix FM', body: 'ADVERTISE HERE', bg: '#E9A13B', fg: '#0B1712' },
  { id: '6', sponsor: 'Tactix FM', body: 'TRAIN HARD · PLAY SUNDAY', bg: '#0B1712', fg: '#5FB3F2' },
]

/**
 * A sample advertiser, so the clickable layer can actually be reviewed.
 *
 * It lives HERE and only here. lib/pitchAds.ts ships with no destinations in
 * it, because putting a real advertiser on the live boards is a production
 * advertising change and is not part of this work. This one exists so the
 * link, the focus ring, the new tab and the screen-reader label can be seen
 * working before any of that is decided.
 */
const SAMPLE_LINKED = {
  id: 'sample',
  sponsor: 'Example Sponsor',
  body: 'EXAMPLE SPONSOR · TAP ME',
  bg: '#14263A',
  fg: '#9FD4FF',
  href: 'https://example.com',
}

export default function DevPitch() {
  const [weather, setWeather] = useState<Weather>('sunny')
  const [linked, setLinked] = useState(true)
  const boards = linked ? [SAMPLE_LINKED, ...BOARDS] : BOARDS
  const [i, setI] = useState(0)
  const [now, setNow] = useState(Date.now())
  const startedAt = useRef(Date.now())

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000 / 30)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    const t = setInterval(() => {
      setI((n) => (n + 1) % (RUN.length - 1))
      startedAt.current = Date.now()
    }, GAP)
    return () => clearInterval(t)
  }, [])

  const prev = RUN[i]
  const next = RUN[i + 1] ?? null

  const jump = (n: number) => {
    setI(n)
    startedAt.current = Date.now()
  }

  return (
    <main style={{ background: '#0B1712', minHeight: '100dvh', padding: '1.5rem' }}>
      {/* the same face the match page loads, or the boards are measured against
          a fallback that is far wider and this proves nothing */}
      <style>{`        .ce-pitch { width: 100%; display: block; border-radius: 6px; }`}</style>
      <div style={{ maxWidth: '46rem', margin: '0 auto' }}>
        <p style={{ color: '#869A8D', fontFamily: 'system-ui', fontSize: 13, marginBottom: '0.75rem' }}>
          {`${prev.minute}' ${prev.type}${next ? `  →  ${next.minute}' ${next.type}` : ''}`}
        </p>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: '0.6rem' }}>
          {RUN.map((m, n) => (
            <button
              key={n}
              onClick={() => jump(n)}
              style={{
                background: n === i ? '#E9A13B' : '#132019',
                color: n === i ? '#0B1712' : '#869A8D',
                border: '1px solid #26372D',
                borderRadius: 3,
                fontSize: 11,
                padding: '3px 7px',
                fontFamily: 'system-ui',
                cursor: 'pointer',
              }}
            >
              {m.type}
            </button>
          ))}
        </div>
        {/*
          THE WEATHER PREVIEW. Presentation only: it changes what is drawn and
          nothing else, which is why it can sit here as a plain toggle with no
          consequences. On a real fixture the condition comes from the
          fixture's own id and cannot be switched; `?weather=sunny|rain` on the
          match page overrides it for review in the same way.
        */}
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', margin: '0 0 0.6rem', flexWrap: 'wrap' }}>
          <span style={{ color: '#869A8D', fontSize: 12 }}>Weather</span>
          {(['sunny', 'rain'] as const).map((w) => (
            <button
              key={w}
              onClick={() => setWeather(w)}
              aria-pressed={weather === w}
              style={{
                background: weather === w ? '#E9A13B' : '#132019',
                color: weather === w ? '#0B1712' : '#869A8D',
                border: '1px solid #26372D', borderRadius: 3,
                fontSize: 12, padding: '4px 10px', fontFamily: 'system-ui', cursor: 'pointer',
              }}
            >
              {w === 'sunny' ? 'Sunny' : 'Rainy'}
            </button>
          ))}
          <button
            onClick={() => setLinked((v) => !v)}
            aria-pressed={linked}
            style={{
              background: linked ? '#E9A13B' : '#132019',
              color: linked ? '#0B1712' : '#869A8D',
              border: '1px solid #26372D', borderRadius: 3,
              fontSize: 12, padding: '4px 10px', fontFamily: 'system-ui', cursor: 'pointer',
              marginLeft: 8,
            }}
          >
            {linked ? 'Sample advertiser on' : 'Sample advertiser off'}
          </button>
        </div>
        <p style={{ color: '#869A8D', fontSize: 13, margin: '0 0 0.5rem' }}>
          SIM — blue v white, the kits from Ola’s recording. Attacking v defensive.
        </p>
        <div className="ce-stage" style={{ position: 'relative' }}>
        <PitchStage
          mode="sim"
          homeTactic="attacking"
          awayTactic="defensive"
          scored={null}
          ticker={[]}
          prev={prev}
          next={next}
          prevAt={startedAt.current}
          nextAt={startedAt.current + GAP}
          now={now}
          restartUntil={0}
          pausedFor={null}
          homeShape={{ def: 4, mid: 4, fwd: 2 }}
          awayShape={{ def: 4, mid: 3, fwd: 3 }}
          homeColor="#0000ff"
          awayColor="#FFFFFF"
          swapped={false}
          adverts={boards}
          weather={weather}
          sceneSeed="dev-preview"
        />
        <BoardLinks adverts={boards} />
        </div>
        <p style={{ color: '#869A8D', fontSize: 13, margin: '1.5rem 0 0.5rem' }}>
          HIGHLIGHT — the last few seconds before each moment, then a cut
        </p>
        <PitchStage
          mode="highlight"
          scored={null}
          ticker={[]}
          prev={prev}
          next={next}
          prevAt={startedAt.current}
          nextAt={startedAt.current + GAP}
          now={now}
          restartUntil={0}
          pausedFor={null}
          homeShape={{ def: 4, mid: 4, fwd: 2 }}
          awayShape={{ def: 4, mid: 3, fwd: 3 }}
          homeColor="#E9A13B"
          awayColor="#5FB3F2"
          swapped={false}
          adverts={boards}
          weather={weather}
          sceneSeed="dev-preview"
        />
        <p style={{ color: '#869A8D', fontSize: 13, margin: '1.5rem 0 0.5rem' }}>
          SLIDE — what ships today: the whole minute interpolated
        </p>
        <PitchStage
          scored={
            ['goal', 'own_goal', 'penalty_goal'].includes(prev.type)
              ? { team: prev.team, at: startedAt.current }
              : null
          }
          ticker={
            prev.type === 'yellow_card'
              ? [
                  {
                    ev: {
                      minute: prev.minute, type: 'substitution', team: 'home',
                      player: null, commentary: 'K. Musa on for I. Taiwo',
                    },
                    at: startedAt.current,
                  },
                  {
                    ev: {
                      minute: prev.minute, type: 'tactic', team: 'away',
                      player: null, commentary: 'Now sitting deep',
                    },
                    at: startedAt.current + 400,
                  },
                ]
              : []
          }
          prev={prev}
          next={next}
          prevAt={startedAt.current}
          nextAt={startedAt.current + GAP}
          now={now}
          restartUntil={0}
          pausedFor={null}
          homeShape={{ def: 4, mid: 4, fwd: 2 }}
          awayShape={{ def: 4, mid: 3, fwd: 3 }}
          homeColor="#E9A13B"
          awayColor="#5FB3F2"
          swapped={false}
          adverts={boards}
          weather={weather}
          sceneSeed="dev-preview"
        />
        <p style={{ color: '#869A8D', fontFamily: 'system-ui', fontSize: 13, margin: '1.25rem 0 0.5rem' }}>
          the flat pitch, for comparison
        </p>
        <Pitch
          prev={prev}
          next={next}
          prevAt={startedAt.current}
          nextAt={startedAt.current + GAP}
          now={now}
          restartUntil={0}
          scored={null}
          ticker={[]}
          pausedFor={null}
          homeShape={{ def: 4, mid: 4, fwd: 2 }}
          awayShape={{ def: 4, mid: 3, fwd: 3 }}
          homeColor="#E9A13B"
          awayColor="#5FB3F2"
          swapped={false}
          adverts={boards}
        />
      </div>
    </main>
  )
}
