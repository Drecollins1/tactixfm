'use client'

/**
 * Tactix FM — the pitch, on its own (development only)
 *
 * The live pitch can only be reached by signing in and waiting for a match to
 * kick off, which makes it the one part of the game that was repeatedly
 * rebuilt without anybody looking at it first. This feeds the real component a
 * made-up run of moments so it can be watched at any time.
 *
 * IT USED TO STAY REACHABLE IN PRODUCTION, unlisted, so the new look could be
 * judged on the phone it has to work on. It no longer does: the gate lives in
 * ./page.tsx now, the same one /dev/weather and /dev/readiness use, so this is
 * development and authorised previews only. The weather toggle below is a
 * review control and has no business on the live site.
 *
 * It reads nothing and writes nothing -- the moments below are made up and the
 * boards are the house ones.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import Pitch from '../../match/[id]/Pitch'
import PitchStage from '../../match/[id]/PitchStage'
import type { Moment } from '../../../lib/pitchMotion'
import { WEATHERS, WEATHER_ICON, WEATHER_LABEL, type Weather } from '../../../lib/pitchWeather'
import BoardLinks from '../../match/[id]/BoardLinks'
import type { Advert, SlotId } from '../../../lib/pitchAds'
import {
  HOUSE, samplePlaylists, soldPlaylists, TOLZ, tolzPlaylists,
} from '../../../lib/devSampleAds'

const GAP = 4000

/**
 * THE THREE ARRANGEMENTS THE BUTTON CYCLES, and `?booking=` names.
 *
 * 'live' is the board as it actually stands -- Tolz Kitchen alone on
 * city-left, house messages around it -- which is the one to judge the frame
 * light on, because it is the only one with a real advertiser's artwork and
 * the only one that shows a lit board next to an unlit one.
 *
 * 'samples' is twelve invented advertisers, three to a face, for judging
 * rotation. Its artwork is drawn here as data URIs, so unlike the live
 * booking it leaves the canvas readable and the glow can be measured.
 *
 * 'sold' is that, with the far and near hoardings sold too: the two boards
 * whose inside is the playing surface. See lib/devSampleAds.ts.
 *
 * None of the three touches a production record.
 */
const BOOKINGS = [
  { id: 'live', label: 'Live booking (Tolz Kitchen)', of: tolzPlaylists },
  { id: 'samples', label: 'Twelve samples', of: samplePlaylists },
  { id: 'sold', label: 'Every face sold', of: soldPlaylists },
] as const

type Booking = (typeof BOOKINGS)[number]['id']

/** the query string does not change under us, so there is nothing to subscribe to */
const NEVER_CHANGES = () => () => {}

/**
 * `?art=inline` -- THE REAL ARTWORK, RE-SERVED FROM THIS PAGE.
 *
 * The advertiser's picture comes from Supabase storage, which is another
 * origin, and an image from another origin TAINTS the canvas: `getImageData`
 * and `toDataURL` both throw `SecurityError` from that moment on. So the one
 * board worth judging a light on was the one board that could not be
 * measured or captured, and the glow was measured on invented artwork
 * instead.
 *
 * The bucket answers `access-control-allow-origin: *`, so this fetches the
 * SAME BYTES by hand and hands the canvas a data URI of them. Same picture,
 * same pixels, same JPEG -- and the canvas stays readable.
 *
 * Nothing is written anywhere: the advertiser's record and the uploaded file
 * are read, once, by a development page that is 404 on the live site.
 */
function useInlineArt(on: boolean, src: string | null | undefined) {
  const [uri, setUri] = useState<string | null>(null)
  useEffect(() => {
    if (!on || !src) return
    let dead = false
    fetch(src, { cache: 'force-cache' })
      .then((r) => r.blob())
      .then((b) => new Promise<string>((done, bad) => {
        const fr = new FileReader()
        fr.onload = () => done(String(fr.result))
        fr.onerror = () => bad(fr.error)
        fr.readAsDataURL(b)
      }))
      .then((u) => { if (!dead) setUri(u) })
      .catch(() => { if (!dead) setUri(null) })
    return () => { dead = true }
  }, [on, src])
  return uri
}

/**
 * The same arrangement with the Tolz board's artwork swapped for the inlined
 * copy of itself. Every other face is untouched, and with `?art=inline` off
 * this hands back exactly what it was given.
 */
function withInlineArt(
  lists: Partial<Record<SlotId, Advert[]>>, uri: string | null, on: boolean,
): Partial<Record<SlotId, Advert[]>> {
  if (!on) return lists
  /*
    NOTHING CROSS-ORIGIN MAY EVER BE DRAWN, not even once. A canvas is
    tainted by the first such picture painted into it and stays tainted for
    good, so while the bytes are still being fetched the board shows its
    words rather than the artwork from the bucket. Two hundred milliseconds
    of text, and a canvas that can be read for the rest of the session.
  */
  const swap = (a: Advert): Advert => (
    a.image === TOLZ.image ? { ...a, image: uri ?? undefined } : a
  )
  const out: Partial<Record<SlotId, Advert[]>> = {}
  for (const [slot, ads] of Object.entries(lists)) {
    out[slot as SlotId] = (ads ?? []).map(swap)
  }
  return out
}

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


export default function DevPitch() {
  const [weather, setWeather] = useState<Weather>('sunny')
  const [linked, setLinked] = useState(true)
  /** which of BOOKINGS is on the faces */
  /*
    `?booking=samples` and `?booking=sold` open straight onto the invented
    advertisers, without the real artwork ever being fetched. That matters for
    measuring: a cross-origin image taints the canvas and `getImageData`
    throws, so the only way to put a ruler on the glow is a page that never
    loaded one.

    NOT READ IN THE INITIAL STATE. This page is prerendered, and the server
    has no query string -- a lazy initialiser that reads one renders a
    different button than the HTML it is hydrating into, which React reports
    as a hydration mismatch and which this did. `useSyncExternalStore` is the
    way to say "the server does not know this": it renders the server's answer
    first and the browser's immediately after, without either a mismatch or a
    setState in an effect.
  */
  const query = useSyncExternalStore(
    NEVER_CHANGES,
    () => window.location.search,
    () => '',
  )
  const fromUrl = new URLSearchParams(query).get('booking')
  /** null until the button is used; then the button wins over the URL */
  const [picked, setPicked] = useState<Booking | null>(null)
  const booking: Booking = picked
    ?? (BOOKINGS.some((b) => b.id === fromUrl) ? (fromUrl as Booking) : 'live')
  /*
    THE ARRANGEMENT BEING JUDGED, slot by slot, from lib/devSampleAds.ts --
    the same module the match page's `?sampleads=1` reads, so what is judged
    here and what is judged on the real screen are the same adverts.

    None of this reaches production. `playlists` is a development-only prop
    and lib/pitchAds.ts still ships with no destinations and no artwork in it.
  */
  const inlineArt = new URLSearchParams(query).get('art') === 'inline'
  const inline = useInlineArt(inlineArt, TOLZ.image)
  const playlists: Partial<Record<SlotId, Advert[]>> | undefined =
    !linked ? undefined
      : withInlineArt(BOOKINGS.find((b) => b.id === booking)!.of(), inline, inlineArt)
  const boards = HOUSE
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
          fixture's own id and cannot be switched;
          `?weather=sunny|cloudy|rain|harmattan` on the match page overrides it
          for review in the same way.
        */}
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', margin: '0 0 0.6rem', flexWrap: 'wrap' }}>
          <span style={{ color: '#869A8D', fontSize: 12 }}>Weather</span>
          {WEATHERS.map((w) => (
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
              {WEATHER_ICON[w]} {WEATHER_LABEL[w]}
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
            {linked ? 'Sample advertisers on' : 'Sample advertisers off'}
          </button>
          {/* which booking is on the faces -- see lib/devSampleAds.ts */}
          <button
            onClick={() => {
              const at = BOOKINGS.findIndex((b) => b.id === booking)
              setPicked(BOOKINGS[(at + 1) % BOOKINGS.length].id)
            }}
            disabled={!linked}
            style={{
              background: booking === 'live' ? '#E9A13B' : '#132019',
              color: booking === 'live' ? '#0B1712' : '#869A8D',
              border: '1px solid #26372D', borderRadius: 3,
              fontSize: 12, padding: '4px 10px', fontFamily: 'system-ui',
              cursor: linked ? 'pointer' : 'default', opacity: linked ? 1 : 0.45,
            }}
          >
            {BOOKINGS.find((b) => b.id === booking)!.label}
          </button>
        </div>
        <p style={{ color: '#869A8D', fontSize: 13, margin: '0 0 0.5rem' }}>
          SIM — 480px wide, which is exactly what the match page gives the pitch
          on a 540px phone. Judge the scenery at this size.
        </p>
        <p style={{ color: '#869A8D', fontSize: 12, margin: '0 0 0.5rem', lineHeight: 1.5 }}>
          Six advertising faces, every one of them carrying something: three
          sample advertisers on each side hoarding, three more on the tower and
          three on the raised screen, 15 seconds each. The clock is real elapsed
          time — so they do not speed up on a 2× or 4× replay and they stop
          while this tab is in the background. The far board turns between two;
          the near board holds one and stays still. Tap any of them to open the
          advert that is showing. For the same thing on the real match screen,
          add <code>?sampleads=1</code> to a match URL.
        </p>
        <div className="ce-stage" style={{ position: 'relative', width: 480, maxWidth: '100%' }}>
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
          adPlaylists={playlists}
          weather={weather}
          sceneSeed="dev-preview"
        />
        <BoardLinks adverts={boards} playlists={playlists} />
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
          adPlaylists={playlists}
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
          adPlaylists={playlists}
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
