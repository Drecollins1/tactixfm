'use client'

/**
 * Tactix FM — the club page  (/dashboard)
 *
 * The home of the game: the one screen a manager opens first. Redesigned in
 * chat 46 and approved by Ola, replacing the card-stack that stood here
 * before. Same route, same /api/dashboard, same authentication, same links;
 * no datum on it is invented.
 *
 * NOTHING THE OLD PAGE DID HAS BEEN DROPPED. The design moved; the features
 * came with it. The transfer ticker, the race note, the shape warning, the
 * best player on the market, the ground and training builders, the home/away
 * split, reminders, the team talk, the guide, account settings and sign out
 * are all still here -- several of them tucked into the folds, because the
 * first screen is meant to be a football club rather than a list of cards.
 * Building the ground and the training hub happens HERE and nowhere else:
 * there is no /club route, only /club/[id].
 *
 * SECOND PASS (chat 46). The first pass had the right information in the
 * right order and Ola said so; what it did not have was the feeling of a
 * football game. Four things were wrong and all four are fixed here.
 *
 *  1. THE TYPE ARRIVED LATE. Every page fetched Barlow from Google at
 *     runtime, inside a <style> React injects, so on a slow connection the
 *     page was read in system-ui until it came. The families are bundled in
 *     app/fonts now -- a separate change from this redesign.
 *
 *  2. NO ATMOSPHERE. There is now a stadium behind the hero and behind the
 *     match: floodlight bloom, a speckled crowd, a pitch in perspective.
 *     All of it is CSS gradients -- no photograph, nothing to download,
 *     nothing to license, and it costs one paint.
 *
 *  3. DESKTOP WAS A PHONE STRETCHED SIDEWAYS. A left rail now carries the
 *     wordmark, the crest and the same five destinations, and the bottom
 *     bar is hidden above 1024px -- by a rule in this page's own stylesheet,
 *     so components/Nav.tsx is not edited.
 *
 *  4. TOO MANY CARDS SAYING TOO LITTLE. The record and last-result tiles
 *     moved into the hero as a stat strip, and the recent-results fold
 *     became a row of result cards you can actually read at a glance.
 *     Fewer boxes, more football, nothing lost.
 *
 * LANDSCAPE (December 2026). The game is held sideways now, and this page
 * is the approved Night design: a 3 x 2 board under the club header and the
 * ticker -- where he stands, the match, the news; the season, the results,
 * the ground -- and the things he opens rather than glances at below it.
 * The section rail is components/Nav.tsx, on every page, so the page no
 * longer draws its own. Nothing the page read or did before has gone.
 *
 * THE CREST IS DRAWN, NOT DOWNLOADED. There are no crest images in the
 * database, only badge_color, so a shield is drawn from the club's own
 * colour and its initials. Nothing to fetch, nothing invented, and every
 * club gets one that is recognisably its own.
 *
 * THE "N" IN THE CORNER is Next's dev-tools badge, not ours. It is absent
 * from a production build.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { supabase } from '../../lib/supabase'
import { useManager } from '../../lib/useManager'
import TeamTalk from '../../components/TeamTalk'
import EnableAlerts from '../../components/EnableAlerts'
import TransferWindowBar from '../../components/TransferWindow'
import MatchFinances from '../../components/MatchFinances'
import WagesCard from '../../components/WagesCard'
import type { Finances } from '../api/finances/route'
import type { Tally } from '../../lib/formSplit'
import { kickoffText, clocksFor } from '../../lib/matchClock'
import { readinessNote, type Readiness } from '../../lib/readiness'
import { ReadinessPanel, readinessCss } from './ReadinessPanel'
import { useDeviceZone } from '../../lib/useDeviceZone'
import { WeatherLine, weatherLineCss } from './WeatherLine'
import { weatherFor, WEATHERS, type Weather } from '../../lib/pitchWeather'

interface Fixture {
  id: string
  round: number | null
  kickoff: string | null
  atHome: boolean
  opponent: string
  opponentColour?: string | null
  us: number | null
  them: number | null
  /** 'F' is a fixture neither club could field a side for: never a 'D' (chat 60) */
  outcome: 'W' | 'D' | 'L' | 'F' | null
}
interface Standing {
  played: number; won: number; drawn: number; lost: number
  goals_for: number; goals_against: number; points: number
}
interface NewsItem {
  id: string
  kind: 'signing' | 'result' | 'top' | 'retirement' | 'notice' | 'reunion'
  at: string | null
  text: string
  mine: boolean
}
interface Opponent {
  name: string
  formation: string
  players: { name: string; position: string; overall_rating: number }[]
}
interface Stadium {
  level: number; cap: number; capped: boolean
  nextCost: number | null; canAfford: boolean
}
interface Training {
  level: number; max: number; slots: number; used: number
  capped: boolean; nextCost: number | null; canAfford: boolean
}
/** The points at the places a season is decided on (chat 42). */
interface Race {
  clubs: number
  leaderPoints: number
  thirdPoints: number | null
  fourthPoints: number | null
  safePoints: number | null
  dropPoints: number | null
}

/** The lines of a side, in the order they stand. */
const LINES: { label: string; positions: string[] }[] = [
  { label: 'Goalkeeper', positions: ['GK'] },
  { label: 'Defence', positions: ['CB', 'LB', 'RB', 'LWB', 'RWB'] },
  { label: 'Midfield', positions: ['CDM', 'CM', 'CAM', 'LM', 'RM'] },
  { label: 'Attack', positions: ['ST', 'CF', 'LW', 'RW'] },
]

interface Dash {
  manager?: { username?: string | null; coins?: number | null; cash_balance?: number | null } | null
  club?: {
    id: string; name: string; league_tier?: string | null; badge_color?: string | null
    selected_formation?: string | null; selected_tactic?: string | null
    squad_selected_at?: string | null
  } | null
  league?: { name?: string | null } | null
  standing?: Standing | null
  position?: number | null
  squadSize?: number
  nextMatch?: Fixture | null
  liveMatch?: Fixture | null
  recent?: Fixture[]
  news?: NewsItem[]
  opponent?: Opponent | null
  stadium?: Stadium | null
  training?: Training | null
  offersWaiting?: number
  friendliesWaiting?: number
  unreadNotifications?: number
  race?: Race | null
  /** the shape the ELEVEN makes, which is what the engine reads (chat 42) */
  playingShape?: string | null
  readiness?: Readiness | null
  target?: { name: string; rating: number; price: number; star: boolean } | null
  form?: {
    atHome: boolean
    mine: Tally | null
    theirs: Tally | null
    mineNote: string | null
    theirsNote: string | null
  } | null
}

/**
 * The kick-off line is built by lib/matchClock.ts now (chat 88). It prints
 * the same Lagos time this formatter did, labels it WAT, and adds the
 * manager's own clock beside it when his device reads differently -- which
 * for a British manager it does, from 25 October until 28 March.
 *
 * DAY stays: it dates a result that has already been played, where there is
 * no kick-off to be late for and no time on screen to mislabel.
 */
const DAY = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos', day: 'numeric', month: 'short',
})
/** Coins: the currency everything in the game is actually bought with. */
const coins = (n: number) => n.toLocaleString('en-GB')
/** Cash: naira. A separate balance, and not the one that buys players. */
const money = (n: number) => '₦' + n.toLocaleString('en-GB')

/** Up to three letters, so a shield reads at 44px on a phone. */
function initialsOf(name: string): string {
  const words = name.replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean)
  const skip = new Set(['fc', 'f', 'c', 'the', 'united', 'city'])
  const strong = words.filter((w) => !skip.has(w.toLowerCase()))
  const use = strong.length ? strong : words
  if (use.length === 1) return use[0].slice(0, 3).toUpperCase()
  return use.slice(0, 3).map((w) => w[0]).join('').toUpperCase()
}

/**
 * A shield in the club's own colour: gold rim, a lit top half, a chevron
 * across the waist and a star above the letters. Deterministic -- the same
 * club always gets the same crest -- and still only badge_color + initials,
 * so nothing about the club is invented.
 */
function Crest({ name, colour, size = 56 }: { name: string; colour?: string | null; size?: number }) {
  const base = colour && /^#[0-9a-fA-F]{6}$/.test(colour) ? colour : '#1F7A4D'
  const id = `c${base.slice(1)}${size}`
  const letters = initialsOf(name)
  return (
    <svg width={size} height={size * 1.16} viewBox="0 0 56 65" aria-hidden className="tx-crest">
      <defs>
        <linearGradient id={`${id}f`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={base} stopOpacity="1" />
          <stop offset="0.55" stopColor={base} stopOpacity="0.9" />
          <stop offset="1" stopColor="#000" stopOpacity="0.62" />
        </linearGradient>
        <linearGradient id={`${id}s`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FBE6AE" />
          <stop offset="0.45" stopColor="#E9B44C" />
          <stop offset="1" stopColor="#8A5E19" />
        </linearGradient>
        <clipPath id={`${id}c`}>
          <path d="M28 2 53 9.5V32c0 14-10.5 24.5-25 30.5C13.5 56.5 3 46 3 32V9.5L28 2Z" />
        </clipPath>
      </defs>
      <path
        d="M28 2 53 9.5V32c0 14-10.5 24.5-25 30.5C13.5 56.5 3 46 3 32V9.5L28 2Z"
        fill={`url(#${id}f)`}
      />
      <g clipPath={`url(#${id}c)`}>
        {/* a lit top half and a chevron across the waist */}
        <path d="M-4 -4h64v26H-4Z" fill="#fff" opacity="0.10" />
        <path d="M-4 30 28 44 60 30v7L28 51-4 37Z" fill="#000" opacity="0.22" />
        <path d="M28 2 49 11.4V32c0 12-9 21.2-21 26.6V2Z" fill="#000" opacity="0.13" />
      </g>
      <path
        d="M28 2 53 9.5V32c0 14-10.5 24.5-25 30.5C13.5 56.5 3 46 3 32V9.5L28 2Z"
        fill="none" stroke={`url(#${id}s)`} strokeWidth="2.6" strokeLinejoin="round"
      />
      <path d="m28 12 1.5 3.1 3.4.5-2.5 2.4.6 3.4-3-1.6-3 1.6.6-3.4-2.5-2.4 3.4-.5L28 12Z"
        fill="#F3D79A" opacity="0.95" />
      <text
        x="28" y="42" textAnchor="middle" fontSize={letters.length > 2 ? 17 : 21}
        fontWeight="700" fill="#fff" letterSpacing="0.4"
        style={{ fontFamily: 'inherit' }}
      >
        {letters}
      </text>
    </svg>
  )
}

/**
 * The floodlit ground behind the match card, as the mock-up draws it: a
 * pitch in perspective, a stand across the middle, a lamp in each top
 * corner. One inline drawing, nothing to download.
 */
function MatchSky() {
  return (
    <svg className="db-sky" aria-hidden="true" viewBox="0 0 420 230" preserveAspectRatio="xMidYMid slice">
      <defs>
        <radialGradient id="db-flood">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity=".55" />
          <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="420" height="230" fill="#141327" />
      <path d="M60 230 L150 120 H270 L360 230 Z" fill="#1D6A44" />
      <path d="M150 120 H270 M105 175 H315 M210 120 V230" stroke="#FFFFFF" strokeOpacity=".35" fill="none" />
      <circle cx="40" cy="30" r="60" fill="url(#db-flood)" />
      <circle cx="380" cy="30" r="60" fill="url(#db-flood)" />
      <rect x="0" y="90" width="420" height="30" fill="#25243B" opacity=".8" />
    </svg>
  )
}

function Pills({ recent }: { recent: Fixture[] }) {
  /**
   * Form reads left to right, oldest to newest, as it does on every
   * scoreboard and league table there has ever been. The server sends the
   * five NEWEST, newest first, so the five are taken before the order is
   * turned round -- reversing first would show the five OLDEST, which is a
   * worse bug than the one being fixed (Ola, chat 60).
   */
  const five = recent.filter((r) => r.outcome).slice(0, 5).reverse()
  if (!five.length) return <span className="txg-dim txg-small">No matches played</span>
  return (
    <span className="db-pills" aria-label={`Form, oldest first: ${five.map((r) => r.outcome).join(' ')}`}>
      {five.map((r) => (
        <b key={r.id} className={`txg-res ${r.outcome}`} title={`${r.us}-${r.them} v ${r.opponent}`}>
          {r.outcome}
        </b>
      ))}
    </span>
  )
}

function Fold({
  title, note, open, children,
}: { title: string; note?: string; open?: boolean; children: React.ReactNode }) {
  return (
    <details className="db-fold" open={open}>
      <summary>
        <span>{title}</span>
        {note ? <em>{note}</em> : null}
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
      </summary>
      <div className="db-foldbody">{children}</div>
    </details>
  )
}

export default function DashboardPage() {
  const { loading: authLoading, signedIn, signOut } = useManager({
    requireAuth: true,
    requireSetup: true,
    requireSquad: true,
  })
  const [data, setData] = useState<Dash | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  /**
   * THE FIRST THING A NEW MANAGER READS (chat 59). Setup sends him here with
   * ?welcome=1 once, and this is the only place that looks for it.
   *
   * Read in an effect from window.location rather than with
   * useSearchParams, which would need a Suspense boundary around the whole
   * dashboard to keep the route static. Set after mount, so the server and
   * the client render the same thing and nothing flickers.
   */
  const [welcome, setWelcome] = useState(false)
  useEffect(() => {
    try {
      setWelcome(new URLSearchParams(window.location.search).get('welcome') === '1')
    } catch {
      // a browser that will not give us the query string simply shows no line
    }
  }, [])
  const [now, setNow] = useState(() => Date.now())
  /** the two folds that stand open on a desktop, because there is room */
  const [wide, setWide] = useState(false)
  const [building, setBuilding] = useState(false)
  /** a team talk is open and not yet given, so the match card can point at it */
  const [talkWaiting, setTalkWaiting] = useState(false)
  const [buildError, setBuildError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data: session } = await supabase.auth.getSession()
    const token = session.session?.access_token
    if (!token) return
    try {
      const res = await fetch('/api/dashboard', { headers: { Authorization: `Bearer ${token}` } })
      const body = await res.json()
      if (!body.ok) { setError(body.error ?? 'Could not load your club.'); return }
      setData(body as Dash)
      setError(null)
    } catch {
      setError('Could not reach the server. Check your connection.')
    } finally {
      setLoading(false)
    }
  }, [])

  /**
   * THE WAGE FIGURES, AND THE STATEMENT THAT HAS NOT BEEN SEEN (113).
   *
   * A second request rather than more of /api/dashboard: the wage screens
   * read eight database functions and two tables that nothing else on this
   * page wants, and a dashboard that is already the slowest request in the
   * game should not wait on them. If it fails, the page is exactly as it was
   * -- finances are information, never a reason the club will not load.
   *
   * The pop-up opens by itself, which is approved, and only once: `shown`
   * remembers the batch it has already offered, so the sixty-second poll
   * does not reopen a dialog the manager has just closed.
   */
  const [fin, setFin] = useState<Finances | null>(null)
  const [seenFin, setSeenFin] = useState<string[]>([])
  const loadFin = useCallback(async () => {
    const { data: session } = await supabase.auth.getSession()
    const token = session.session?.access_token
    if (!token) return
    try {
      const res = await fetch('/api/finances', {
        headers: { Authorization: `Bearer ${token}` },
      })
      const body = await res.json()
      if (body.ok) setFin(body as Finances)
    } catch { /* finances never stop the club page loading */ }
  }, [])

  /**
   * CLOSING IT MARKS IT SEEN, AND THE SERVER IS ASKED WHETHER IT AGREED.
   *
   * The first version added the ids to `seenFin` and fired the request
   * without reading the reply, so a dismissal that failed -- a dropped
   * connection, an expired token, a 400 -- left the statement hidden for the
   * rest of the session and waiting again tomorrow. Now: one retry, and if
   * the row still has not been marked the ids come back OUT of `seenFin`, so
   * the next poll offers them again. A statement that could not be recorded
   * as read is a statement the manager has not read.
   */
  const [finNote, setFinNote] = useState<string | null>(null)
  const dismiss = useCallback(async (ids: string[]) => {
    setSeenFin((s) => [...s, ...ids])
    setFinNote(null)
    const { data: session } = await supabase.auth.getSession()
    const token = session.session?.access_token
    if (!token) { setSeenFin((s) => s.filter((x) => !ids.includes(x))); return }

    const send = async () => {
      const res = await fetch('/api/finances', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'dismiss', ids }),
      })
      const body = await res.json().catch(() => ({}))
      return Boolean(res.ok && body?.ok)
    }

    let done = false
    try { done = await send() } catch { done = false }
    if (!done) { try { done = await send() } catch { done = false } }

    if (!done) {
      setSeenFin((s) => s.filter((x) => !ids.includes(x)))
      setFinNote('Could not record that you had seen your match finances. '
        + 'They will be shown again.')
    }
    loadFin()
  }, [loadFin])

  const pending = useMemo(
    () => (fin?.pending ?? []).filter((s) => !seenFin.includes(s.id)),
    [fin, seenFin],
  )

  /**
   * A LATER BATCH IS A NEW DIALOG. MatchFinances freezes its batch when it
   * mounts, which is what stops a statement settling mid-read from being
   * marked seen -- but it also means the component must be REMOUNTED for the
   * next batch to be offered, or a match that settles while the manager
   * stays on the dashboard would never appear. Keying it on the first
   * pending id does exactly that and nothing else.
   */
  const pendingKey = pending.length > 0 ? pending[0].id : 'none'

  /** a statement the manager reopened himself, from Recent match finances */
  const [history, setHistory] = useState<string | null>(null)
  const historical = useMemo(
    () => (fin?.recent ?? []).find((s) => s.id === history) ?? null,
    [fin, history],
  )

  useEffect(() => { if (!authLoading && signedIn) load() }, [authLoading, signedIn, load])
  useEffect(() => { if (!authLoading && signedIn) loadFin() }, [authLoading, signedIn, loadFin])
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000)
    /* 113: the finances refresh with everything else. Without this a
       match that settled while the manager stayed on the dashboard would
       never open its statement -- he would have to leave and come back. */
    const p = setInterval(() => { load(); loadFin() }, 60000)
    return () => { clearInterval(t); clearInterval(p) }
  }, [load, loadFin])
  useEffect(() => {
    const mq = window.matchMedia('(min-width:1024px)')
    const sync = () => setWide(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  /** Build the ground or the training hub. Unchanged from the old page. */
  const build = useCallback(async (what: 'stadium' | 'training') => {
    if (building) return
    setBuilding(true)
    setBuildError(null)
    try {
      const { data: session } = await supabase.auth.getSession()
      const token = session.session?.access_token
      if (!token) {
        setBuildError('Your session has expired. Sign in again.')
        return
      }
      const res = await fetch(`/api/${what}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      })
      const body = await res.json()
      if (!body.ok) {
        setBuildError(
          body.error ??
            (what === 'stadium'
              ? 'Could not build your ground.'
              : 'Could not build your training hub.'),
        )
        return
      }
      await load()
    } catch {
      setBuildError('Could not reach the server. Try again.')
    } finally {
      setBuilding(false)
    }
  }, [building, load])

  const club = data?.club ?? null
  const live = data?.liveMatch ?? null
  const next = data?.nextMatch ?? null
  const recent = useMemo(() => data?.recent ?? [], [data])
  const played = useMemo(() => recent.filter((r) => r.outcome), [recent])

  /** his own club first, then the league's, because that is what he looks for */
  const news = useMemo(() => {
    const all = data?.news ?? []
    return [...all].sort((a, b) => Number(b.mine) - Number(a.mine))
  }, [data])

  /** the manager's own clock, once the page is alive; null on the server (chat 88) */
  const zone = useDeviceZone()

  /** minutes until kick-off, so the pre-match things open themselves */
  const toKickoff = next?.kickoff ? (new Date(next.kickoff).getTime() - now) / 60000 : null
  const nearly = live !== null || (toKickoff !== null && toKickoff <= 120 && toKickoff > -5)

  /**
   * THE WEATHER OVER THE NEXT FIXTURE, SAID BEFORE HE GETS THERE.
   *
   * THE SAME CALL THE PITCH MAKES, with the same three arguments: the
   * fixture's own id, its round and its kickoff. `weatherFor` is a pure
   * function of those (lib/pitchWeather.ts), and all three come straight
   * off the match row -- /api/dashboard's `describe()` passes them through
   * untouched, and /match/[id] reads them from the same row. So this label
   * cannot disagree with the sky drawn when the match is played or replayed.
   * There is no second forecast here and nothing is stored.
   *
   * The kickoff is the third argument because the four conditions only
   * apply from a fixed instant onwards; a fixture older than that keeps the
   * two it was played in. See EXPANDED_FROM in lib/pitchWeather.ts.
   *
   * It is display only. Nothing reads it back, and the weather itself is
   * already display only -- no player is quicker in the sun.
   *
   * `?weather=sunny|cloudy|rain|harmattan` overrides the label for review,
   * IN DEVELOPMENT ONLY, exactly as the same parameter overrides the sky on
   * /match/[id] and exactly as ?sampleads=1 is gated there.
   * `process.env.NODE_ENV` is replaced by a literal at build time, so in a
   * production build the block below reads `if (false)` and the bundler drops
   * it: on the live site the parameter does nothing, because the code that
   * reads it is not in the chunk. Checked by grepping the build output.
   *
   * It exists so all four labels can be looked at side by side without
   * waiting for four fixtures that happen to hash to one each. It changes
   * what this one browser puts on this one card and nothing else -- it is
   * never sent anywhere and cannot alter what the fixture's weather IS.
   */
  const weather: Weather | null = (() => {
    if (!next) return null
    if (process.env.NODE_ENV !== 'production') {
      if (typeof window !== 'undefined') {
        const want = new URLSearchParams(window.location.search).get('weather')
        if ((WEATHERS as readonly string[]).includes(want ?? '')) return want as Weather
      }
    }
    return weatherFor(next.id, next.round, next.kickoff)
  })()

  const countdown = (() => {
    if (!next?.kickoff) return null
    const mins = Math.round((new Date(next.kickoff).getTime() - now) / 60000)
    if (mins <= 0) return 'Kicking off'
    if (mins < 60) return `${mins} min`
    const h = Math.floor(mins / 60)
    if (h < 24) return `${h}h ${mins % 60}m`
    return `${Math.round(h / 24)} days`
  })()

  if (authLoading || loading) {
    return (
      <main className="txg db"><style>{css}</style>
        <div className="db-loading" aria-busy="true" aria-label="Loading your club">
          <div className="db-skel db-skel-head" />
          <div className="db-skel db-skel-tick" />
          <div className="db-grid">
            {[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="db-skel" />)}
          </div>
        </div>
      </main>
    )
  }
  if (error) {
    return (
      <main className="txg db"><style>{css}</style>
        <div className="db-alone txg-card">
          <h2 className="db-h2">Something is wrong</h2>
          <p className="txg-dim">{error}</p>
          <button className="txg-btn hi" onClick={() => { setLoading(true); void load() }}>Try again</button>
        </div>
      </main>
    )
  }
  if (!club) {
    return (
      <main className="txg db"><style>{css}</style>
        <div className="db-alone txg-card">
          <h2 className="db-h2">No club yet</h2>
          <p className="txg-dim">Claim a club and it will appear here.</p>
          <Link className="txg-btn hi" href="/setup">Choose a club</Link>
        </div>
      </main>
    )
  }

  const tier = club.league_tier ?? ''
  const leagueName = data?.league?.name ?? (tier ? `${tier} League` : 'League')
  const st = data?.standing ?? null
  const race = raceNote(data?.position ?? null, st?.points ?? 0, data?.race, tier)
  const ground = data?.stadium ?? null
  const hub = data?.training ?? null
  /** the shape the eleven actually makes, against the one he picked */
  const shape = data?.playingShape ?? club.selected_formation ?? '4-4-2'
  const shapeDiffers = Boolean(
    data?.playingShape &&
      club.selected_formation &&
      data.playingShape !== club.selected_formation,
  )
  const manager = data?.manager?.username ?? 'you'
  const ready = readinessNote(data?.readiness ?? null, zone)
  const unread = data?.unreadNotifications ?? 0

  /** the one thing to do, and it follows the match rather than the clock */
  const action = live
    ? { href: `/match/${live.id}`, label: 'Watch Live', live: true }
    : next
      ? { href: '/squad', label: 'Set Tactics', live: false }
      : played[0]
        ? { href: `/match/${played[0].id}`, label: 'View Result', live: false }
        : { href: '/fixtures', label: 'See Fixtures', live: false }

  const match = live ?? next
  /** the two readings of this one kick-off; localTime is null in Nigeria,
   *  and null until the device has been read (chat 91) */
  const clocks = match?.kickoff ? clocksFor(match.kickoff, zone) : null
  /** a preview, not the inbox: the head link is how you see the rest */
  const shown = news.slice(0, 3)
  /** the live score, home side first, the way a scoreboard reads */
  const liveScore = live && live.us !== null && live.them !== null
    ? (live.atHome ? `${live.us}–${live.them}` : `${live.them}–${live.us}`)
    : null
  const homeName = match ? (match.atHome ? club.name : match.opponent) : ''
  const awayName = match ? (match.atHome ? match.opponent : club.name) : ''

  return (
    <main className="txg db">
      <style>{css}</style>

      {/* 113: THE STATEMENT, BY ITSELF, ONCE. A dialog over everything,
          because it is about the match he has just played, and it is a
          statement rather than a decision, so it closes with one x. */}
      {pending.length > 0 && (
        <MatchFinances key={pendingKey} statements={pending} onClose={dismiss} />
      )}
      {pending.length === 0 && historical && (
        <MatchFinances key={`hist-${historical.id}`} historical
          statements={[historical]} onClose={() => setHistory(null)} />
      )}

      {/* ------------------------------------------------------ who I am */}
      <header className="txg-head db-head">
        <div className="db-who">
          <span className="db-crest"><Crest name={club.name} colour={club.badge_color} size={44} /></span>
          <div className="db-whotext">
            <h1 className="txg-title db-club">{club.name}</h1>
            <p className="txg-sub">{leagueName} · Manager {manager}</p>
          </div>
        </div>

        {/* WHAT HE HAS TO SPEND (chat 46, Ola: coins and cash were not
            both visible). Two balances, told apart on purpose: coins buy
            players and build the ground, cash is naira and is a separate
            thing, not live yet. Both read from the manager record. */}
        <div className="txg-headside">
          <span className="txg-pill" aria-label={`${coins(data?.manager?.coins ?? 0)} coins`}>
            <span className="txg-coin" aria-hidden="true" />
            {coins(data?.manager?.coins ?? 0)}
          </span>
          <span className="txg-pill" aria-label={`Cash ${money(data?.manager?.cash_balance ?? 0)}, coming soon`}>
            {money(data?.manager?.cash_balance ?? 0)}
            <i className="db-soon">soon</i>
          </span>
          {live ? (
            <Link className="db-livechip" href={`/match/${live.id}`}>
              <span className="db-livetext">
                <b><i className="db-livedot" aria-hidden="true" />Live now</b>
                <span>v {live.opponent}{liveScore ? ` · ${liveScore}` : ''}</span>
              </span>
              <span className="txg-btn cta db-watch">Watch</span>
            </Link>
          ) : null}
        </div>
      </header>

      {/* The transfer window and the league's news, scrolling (chat 42). */}
      <div className="db-ticker"><TransferWindowBar news={data?.news ?? []} /></div>

      {finNote ? <p className="db-note warn" role="alert">{finNote}</p> : null}

      {/* A SQUAD ARRIVES WITH THE CLUB (chat 59). The one case left is a
          club that was being played when he named it: his own squad lands
          when the whistle goes, and this says so. */}
      {club.squad_selected_at === null ? (
        <p className="db-note">
          Your club is in the middle of a match. Your squad will be ready
          as soon as it finishes.
        </p>
      ) : welcome ? (
        <p className="db-note">
          Your squad is ready. Visit <Link href="/squad">Squad</Link> to
          review your players and choose your team.
        </p>
      ) : null}

      {shapeDiffers ? (
        <p className="db-note warn">
          You picked <b>{club.selected_formation}</b> but your eleven makes{' '}
          <b>{data?.playingShape}</b>, and that is what your side plays.{' '}
          <Link href="/squad">Fix the eleven</Link>
        </p>
      ) : null}

      {/* Who leaves at the rollover, when, and how long he has to replace
          them. Silent when there is nothing to say. */}
      {ready ? <div className="db-readiness"><ReadinessPanel note={ready} /></div> : null}

      {/* ------------------------------------------------------ the board
          Six cards, three across and two down, as the mock-up draws them:
          where he stands, the match, the news; the season, the results,
          the ground. Every figure is the one the page already showed. */}
      <div className="db-grid">

        {/* -------------------------------------------- league position */}
        <section className="txg-card db-pos" aria-label="League position">
          <p className="txg-lab">{leagueName}</p>
          <div className="db-posrow">
            <b className="db-ord">
              {data?.position ? (
                <>{data.position}<span>{ordinal(data.position).replace(String(data.position), '')}</span></>
              ) : '—'}
            </b>
            <div className="db-pts">
              <div>{st ? st.points : 0} pts</div>
              <span>{st ? `${st.played} played` : 'No games yet'}</span>
            </div>
          </div>
          {race && (st?.played ?? 0) > 0 ? (
            <p className="db-race">
              <b>{race.headline}</b>{' '}
              {race.detail ? <span>{race.detail}</span> : null}
            </p>
          ) : null}
          <div className="db-posfoot">
            <Pills recent={recent} />
            <Link href="/table" className="db-more">Table</Link>
          </div>
        </section>

        {/* ------------------------------------------------- next match */}
        <section className={`txg-card db-match${live ? ' islive' : ''}`} aria-label={live ? 'Live match' : 'Next match'}>
          <MatchSky />
          <div className="db-matchin">
            <p className="txg-lab db-matchlab">
              {live ? (
                <><i className="db-livedot" aria-hidden="true" />Live now{match?.round ? ` · Round ${match.round}` : ''}</>
              ) : match ? (
                <>
                  Next match
                  {/* THE NIGERIAN TIME, alone on this line (chat 91): a null
                      zone asks matchClock for the canonical half by itself. */}
                  {match.kickoff ? ` · ${kickoffText(match.kickoff, null, { withDay: true })}` : ''}
                  {` · ${match.atHome ? 'Home' : 'Away'}`}
                </>
              ) : 'Next match'}
            </p>
            {/* HIS OWN CLOCK, WHEN IT READS DIFFERENTLY (chat 91), with the
                date only when the conversion moves it. */}
            {!live && clocks?.localTime ? (
              <p className="db-yourtime">
                {clocks.localDay ? `${clocks.localDay}, ` : ''}
                {clocks.localTime} your time
              </p>
            ) : null}

            {match ? (
              <>
                <div className="db-versus">
                  <div className="db-side">
                    <Crest name={homeName}
                      colour={match.atHome ? club.badge_color : match.opponentColour} size={40} />
                    <b>{homeName}</b>
                  </div>
                  <div className="db-mid">
                    {liveScore
                      ? <b className="db-score">{liveScore}</b>
                      : <b className="db-vs">v</b>}
                    {!live && countdown ? <em className="db-count">{countdown}</em> : null}
                  </div>
                  <div className="db-side">
                    <Crest name={awayName}
                      colour={match.atHome ? match.opponentColour : club.badge_color} size={40} />
                    <b>{awayName}</b>
                  </div>
                </div>

                {/* The sky over the NEXT fixture, never under a live score:
                    during a live match `next` is the one after it. */}
                {!live && weather ? <WeatherLine weather={weather} /> : null}

                <div className="db-actions">
                  <Link
                    className={`txg-btn cta${action.live ? ' db-pulse' : ''}`}
                    href={action.href}
                  >
                    {action.label}
                  </Link>
                  <Link className="txg-btn" href="/fixtures">Fixtures</Link>
                  {nearly && talkWaiting ? <a className="txg-btn quiet db-talkjump" href="#talk">Team talk</a> : null}
                </div>
              </>
            ) : (
              <p className="db-empty">No match scheduled. The next round will appear here.</p>
            )}
          </div>
        </section>

        {/* ----------------------------------------------- club updates */}
        <section className="txg-card db-news" aria-label="Club updates">
          <div className="db-cardhead">
            <p className="txg-lab">Club updates</p>
            {/* ONE WAY IN, NOT TWO (Ola, 9 November): the inbox is the real
                place for the rest, so the head link is the only link. */}
            <Link href="/inbox" className="db-more">Inbox{unread ? ` (${unread})` : ''}</Link>
          </div>
          {shown.length ? (
            <ul className="db-newslist">
              {shown.map((n) => (
                <li key={n.id} className={n.mine ? 'mine' : undefined}>
                  <i className={`db-dot k-${n.kind}`} aria-hidden="true" />
                  <span>{n.text}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="db-empty">Nothing yet. Signings, results and retirements show up here.</p>
          )}
        </section>

        {/* ------------------------------------------------ this season
            Ola, 9 November: "Group league position, points, record, form
            and goals into a coherent season summary". Goals are two
            figures, never a scoreline (10 November). */}
        <section className="txg-card db-season" aria-label="This season">
          <div className="db-cardhead">
            <p className="txg-lab">This season</p>
            {st ? <span className="txg-dim txg-small">{st.played} played</span> : null}
          </div>
          <div className="db-tiles">
            <div><span>Record</span><b>{st ? `${st.won}–${st.drawn}–${st.lost}` : '—'}</b></div>
            <div><span>Scored</span><b>{st ? st.goals_for : '—'}</b></div>
            <div><span>Conceded</span><b>{st ? st.goals_against : '—'}</b></div>
          </div>
          {/* THE SHAPE THE ELEVEN MAKES, not the one in the picker (chat 42),
              and the three ways to change the side, kept together (Ola, 13
              November) so the row only ever wraps between the two groups. */}
          <div className="db-setup">
            <span className="db-sum">
              <span>{shape}</span><i /><span>{club.selected_tactic ?? 'balanced'}</span><i /><span>{data?.squadSize ?? 0} players</span>
            </span>
            <span className="db-acts">
              <Link href="/squad">Change tactics</Link>
              <Link href="/training">Training</Link>
              <Link href="/academy">Academy</Link>
            </span>
          </div>
        </section>

        {/* --------------------------------------------- recent results */}
        <section className="txg-card db-results" aria-label="Recent results">
          <div className="db-cardhead">
            <p className="txg-lab">Recent results</p>
            <Link href="/fixtures" className="db-more">All fixtures</Link>
          </div>
          {played.length ? (
            <ul className="db-reslist txg-scroll">
              {played.slice(0, 6).map((r) => (
                <li key={r.id}>
                  <Link href={`/match/${r.id}`}
                    title={r.kickoff ? DAY.format(new Date(r.kickoff)) : undefined}>
                    <b className={`txg-res ${r.outcome}`}>{r.outcome}</b>
                    <span className="db-resvs">
                      {r.opponent} <em>{r.atHome ? 'H' : 'A'}</em>
                    </span>
                    <u>{r.us}–{r.them}</u>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className="db-empty">No results yet.</p>}
        </section>

        {/* ------------------------------------------------- facilities
            Building happens here and nowhere else: the game has no /club
            route, only /club/[id]. Same guards, same endpoints. */}
        <section className="txg-card db-fac" aria-label="Ground and training">
          <div className="db-factile">
            <div className="db-cardhead"><p className="txg-lab">Stadium</p></div>
            <b className="db-level">{ground ? `Level ${ground.level}` : '—'}</b>
            <span className="db-facsub">
              {ground
                ? ground.capped
                  ? `Holds ${ground.cap.toLocaleString('en-GB')} · as big as this division allows`
                  : `Holds ${ground.cap.toLocaleString('en-GB')}`
                : 'Not built'}
            </span>
            {ground && !ground.capped && ground.nextCost !== null ? (
              <button className="txg-btn hi db-build" onClick={() => void build('stadium')}
                disabled={building || !ground.canAfford}
                title={`Build ground level ${ground.level + 1} for ${coins(ground.nextCost)} coins`}>
                {building ? 'Building' : <>Build · {coins(ground.nextCost)}</>}
              </button>
            ) : (
              <span className="db-built">{ground?.capped ? 'Win promotion to build further' : ''}</span>
            )}
          </div>
          <div className="db-factile">
            <div className="db-cardhead">
              <p className="txg-lab">Training</p>
              <Link className="db-more" href="/training">Open</Link>
            </div>
            <b className="db-level">{hub ? `Level ${hub.level}` : '—'}</b>
            <span className="db-facsub">{hub ? `${hub.used} of ${hub.slots} on focus` : 'Not built'}</span>
            {hub && !hub.capped && hub.nextCost !== null ? (
              <button className="txg-btn hi db-build" onClick={() => void build('training')}
                disabled={building || !hub.canAfford}
                title={`Build training level ${hub.level + 1} for ${coins(hub.nextCost)} coins`}>
                {building ? 'Building' : <>Build · {coins(hub.nextCost)}</>}
              </button>
            ) : (
              <span className="db-built">{hub?.capped ? 'Fully built' : ''}</span>
            )}
          </div>
          {buildError ? <p className="db-builderror" role="alert">{buildError}</p> : null}
        </section>
      </div>

      {/* ------------------------------------------------- below the board
          The things a manager opens rather than glances at, in two columns
          on a wide screen: the talk and the opponent beside the money. */}
      <div className="db-below">
        <div className="db-col">
          {/* The talk only exists inside the hour or so before kick-off. */}
          {nearly ? <div id="talk" className="db-talk"><TeamTalk onGiven={() => void load()} onWaiting={setTalkWaiting} /></div> : null}

          {data?.opponent ? (
            <Fold title="Their likely side" note={data.opponent.formation}>
              <Them them={data.opponent} form={data.form} mine={club.name} />
            </Fold>
          ) : null}

          {/* REMINDERS (chat 42/43). Nothing when there is nothing to offer. */}
          <EnableAlerts
            nextMatch={
              next
                ? { opponent: next.opponent, atHome: next.atHome, kickoff: next.kickoff }
                : null
            }
          />
        </div>

        <div className="db-col">
          {/* WAGES (113), with the other two things a manager spends on. */}
          {fin?.club && (
            <Fold title="Wages" open={wide}
              note={fin.bill > 0 ? `${coins(fin.bill)} a match` : undefined}>
              <WagesCard
                charging={fin.charging}
                coins={fin.coins}
                bill={fin.bill}
                squadCount={fin.squadCount}
                ownBill={fin.ownBill}
                thresholdBill={fin.thresholdBill}
                debt={fin.debt}
                protectedNow={fin.protectedNow}
                entryBlock={fin.entryBlock}
                borrowed={fin.borrowed}
                recent={fin.recent}
                onOpen={(id) => setHistory(id)}
              />
            </Fold>
          )}

          <Fold title="Money and transfers" open={wide}
            note={data?.offersWaiting ? `${data.offersWaiting} offer${data.offersWaiting === 1 ? '' : 's'}` : undefined}>
            {/* Dimmed when the coins are not there (chat 40). */}
            {data?.target ? (
              <Link
                href="/market"
                className={`db-target${(data.manager?.coins ?? 0) < data.target.price ? ' outofreach' : ''}`}
              >
                <span className="txg-lab">
                  {data.target.star ? 'Star available' : 'Best available'}
                </span>
                <b>{data.target.name} · {data.target.rating}</b>
                <span className="txg-dim txg-small">
                  {data.target.star ? 'from ' : ''}{coins(data.target.price)} coins
                  {(data.manager?.coins ?? 0) < data.target.price
                    ? ` · ${coins(data.target.price - (data.manager?.coins ?? 0))} more`
                    : ''}
                </span>
              </Link>
            ) : null}
            <div className="db-two">
              <Link href="/market" className="txg-btn">Transfer market</Link>
              <Link href="/offers" className="txg-btn">
                Offers{data?.offersWaiting ? ` (${data.offersWaiting})` : ''}
              </Link>
            </div>
          </Fold>
        </div>
      </div>

      <footer className="db-foot">
        <Link href="/guide">How Tactix FM works &rarr;</Link>
        <Link href="/account">Account settings</Link>
        <button type="button" onClick={signOut}>Sign out</button>
      </footer>
    </main>
  )
}

/**
 * WHERE HE STANDS AND WHAT IT IS WORTH (chat 42). Carried over from the old
 * club page unchanged: at most two gaps, chosen for where he actually is.
 * No promotion out of Elite and no relegation out of Bronze, same as the
 * rollover.
 */
function raceNote(
  position: number | null,
  points: number,
  race: Race | null | undefined,
  tier: string | null,
): { headline: string; detail: string } | null {
  if (!position || !race) return null

  const t = (tier ?? '').toLowerCase()
  const canGoUp = t !== 'elite'
  const canGoDown = t !== 'bronze'
  const inUp = canGoUp && position <= 3
  const inDown = canGoDown && position >= 18

  const headline = inUp
    ? 'In the promotion places.'
    : inDown
      ? 'In the relegation places.'
      : canGoUp
        ? 'The top three go up.'
        : 'Top Division'

  const pts = (n: number) => `${n} point${n === 1 ? '' : 's'}`

  const bits: string[] = []
  if (inDown) {
    if (race.safePoints !== null) bits.push(`${pts(race.safePoints - points)} from safety`)
  } else {
    if (inUp) {
      if (position > 1) bits.push(`${pts(race.leaderPoints - points)} behind 1st`)
      if (race.fourthPoints !== null) bits.push(`${pts(points - race.fourthPoints)} clear of 4th`)
    } else {
      if (canGoUp && race.thirdPoints !== null) {
        bits.push(`${pts(race.thirdPoints - points)} off the top three`)
      }
      if (canGoDown && race.dropPoints !== null) {
        bits.push(`${pts(points - race.dropPoints)} clear of relegation`)
      }
    }
  }

  return { headline, detail: bits.join(' · ') }
}

/**
 * The side they are likely to put out (chat 41, from Dare), by the lines they
 * stand in, with how each club has done where this match is being played
 * (chat 43, Ola: "i dont even know that i have not won any away match this
 * season"). Both carried over from the old club page.
 */
function Them({
  them, form, mine,
}: {
  them: Opponent
  form: Dash['form']
  mine: string
}) {
  return (
    <>
      <p className="tx-dim tx-small">
        {them.name} play {them.formation}. They can see your side too.
      </p>
      {LINES.map((line) => {
        const men = them.players.filter((p) => line.positions.includes(p.position))
        if (men.length === 0) return null
        return (
          <div key={line.label} className="tx-line">
            <p className="tx-linelabel">{line.label}</p>
            <ul className="tx-xi">
              {men.map((p) => (
                <li key={`${p.name}-${p.position}`}>
                  <span className="tx-pos">{p.position}</span>
                  <span className="tx-pname">{p.name}</span>
                  <b>{p.overall_rating}</b>
                </li>
              ))}
            </ul>
          </div>
        )
      })}

      {form?.mine && form.theirs ? (
        <div className="tx-split">
          <p className="tx-linelabel">
            {form.atHome ? 'At home this season' : 'Away this season'}
          </p>
          <table>
            <thead>
              <tr><th /><th>P</th><th>W</th><th>D</th><th>L</th><th>GF</th><th>GA</th></tr>
            </thead>
            <tbody>
              {[
                { who: mine, r: form.mine, me: true },
                { who: them.name, r: form.theirs, me: false },
              ].map(({ who, r, me }) => (
                <tr key={who} className={me ? 'me' : undefined}>
                  <td className="tx-splitwho">{who}</td>
                  <td>{r.played}</td><td>{r.won}</td><td>{r.drawn}</td>
                  <td>{r.lost}</td><td>{r.scored}</td><td>{r.conceded}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {form.mineNote || form.theirsNote ? (
            <p className="tx-dim tx-small">
              {form.mineNote ? <span>You: {form.mineNote}. </span> : null}
              {form.theirsNote ? <span>{them.name}: {form.theirsNote}.</span> : null}
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  )
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return n + (s[(v - 20) % 10] ?? s[v] ?? s[0])
}

const css = `
/* ==========================================================================
   The club page, Night, landscape (December 2026). Drawn at 1280 x 640 and
   scaled by the root font size in app/tx.css, so every size is in rem.
   ========================================================================== */
main.db { display: flex; flex-direction: column; gap: .75rem; }
main.db .txg-head { margin-bottom: 0; }

/* -------------------------------------------------------------- the head */
.db-who { display: flex; align-items: center; gap: .875rem; min-width: 0; }
.db-crest { flex: none; display: flex; }
.db-crest svg, .db-side svg { width: 2.75rem; height: auto; display: block; }
.db-whotext { min-width: 0; }
.db-club { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.db-soon {
  font: 700 .625rem/1 var(--tx-cond); font-style: normal; letter-spacing: .06em;
  text-transform: uppercase; color: var(--tx-muted);
  padding: .2rem .3rem; border-radius: .25rem; background: var(--tx-sunk);
}
.db-livechip {
  display: flex; align-items: center; gap: .75rem; min-height: 3rem;
  padding: 0 .375rem 0 1rem; border-radius: .75rem;
  background: var(--tx-panel); border: 1px solid var(--tx-rule);
  color: var(--tx-text) !important; text-decoration: none;
}
.db-livetext { display: flex; flex-direction: column; gap: .2rem; }
.db-livetext b {
  display: flex; align-items: center; gap: .35rem;
  font: 700 .6875rem/1 var(--tx-cond); letter-spacing: .1em; text-transform: uppercase;
  color: var(--tx-accent);
}
.db-livetext span { font: 600 .875rem/1 var(--tx-body); }
.db-watch { min-height: 2.25rem; }
.db-livedot {
  width: .5rem; height: .5rem; border-radius: 50%; background: #F43F5E; display: inline-block;
  box-shadow: 0 0 0 0 rgba(244, 63, 94, .6); animation: db-beat 1.6s ease-out infinite;
}
@keyframes db-beat { to { box-shadow: 0 0 0 .5rem rgba(244, 63, 94, 0); } }

/* ------------------------------------------------- notes above the board */
.db-ticker .ce-window { margin: 0; }
.db-note {
  margin: 0; padding: .6rem .9rem; border-radius: .75rem; font-size: .875rem; line-height: 1.4;
  background: var(--tx-panel); border: 1px solid var(--tx-rule);
  border-left: 3px solid var(--tx-accent); color: var(--tx-text);
}
.db-note.warn { border-left-color: var(--tx-low); }
.db-note b { font-weight: 600; }

/* ------------------------------------------------------------ the board */
.db-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.05fr) minmax(0, 1.25fr) minmax(0, .95fr);
  /* two rows that share what is left of the screen under the head and the
     ticker, as the mock-up does; a list longer than its card scrolls
     inside it, so the board always ends where the screen does */
  grid-auto-rows: max(11.5rem, calc((100dvh - 9.9rem) / 2));
  gap: .75rem;
}
.db-grid > .txg-card { display: flex; flex-direction: column; gap: .7rem; overflow: hidden; }
.db-cardhead { display: flex; justify-content: space-between; align-items: center; gap: .5rem; min-height: 1.25rem; }
.db-more { font-size: .875rem; font-weight: 600; text-decoration: none; white-space: nowrap; }
.db-more:hover { text-decoration: underline; }
.db-empty { margin: 0; color: var(--tx-muted); font-size: .875rem; }
.db-h2 { margin: 0 0 .4rem; font: 700 1.25rem/1.1 var(--tx-cond); }

/* league position */
.db-posrow { display: flex; align-items: flex-end; gap: 1rem; }
.db-ord { font: 700 4.5rem/.85 var(--tx-cond); letter-spacing: -.01em; }
.db-ord span { font-size: 2rem; }
.db-pts { padding-bottom: .25rem; }
.db-pts div { font: 600 1.375rem/1 var(--tx-body); }
.db-pts span { display: block; margin-top: .25rem; font-size: .875rem; color: var(--tx-muted); }
.db-race { margin: 0; font-size: .9375rem; line-height: 1.4; }
.db-race b { font-weight: 600; }
.db-race span { color: var(--tx-muted); }
.db-posfoot { display: flex; align-items: center; gap: .5rem; margin-top: auto; }
.db-posfoot .db-more { margin-left: auto; }
.db-pills { display: flex; gap: .375rem; }

/* the match */
.db-match { position: relative; padding: 0 !important; }
.db-match.islive { border-color: rgba(214, 36, 110, .6); }
.db-sky { position: absolute; inset: 0; width: 100%; height: 100%; }
.db-matchin {
  position: relative; display: flex; flex-direction: column; gap: .55rem;
  height: 100%; padding: 1rem 1.125rem;
}
.db-matchlab { color: var(--tx-text) !important; display: flex; align-items: center; gap: .4rem; flex-wrap: wrap; line-height: 1.2 !important; }
.db-yourtime { margin: -.25rem 0 0; font-size: .8125rem; color: var(--tx-muted); }
.db-versus {
  display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center; gap: .75rem; margin-top: auto;
}
.db-side { display: flex; flex-direction: column; align-items: center; gap: .35rem; text-align: center; min-width: 0; }
.db-side svg { width: 2.5rem; }
.db-side b {
  max-width: 100%; font: 700 1.25rem/1.05 var(--tx-cond);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  text-shadow: 0 1px 6px rgba(0, 0, 0, .6);
}
.db-mid { display: flex; flex-direction: column; align-items: center; gap: .35rem; }
.db-vs {
  font: 700 1.125rem/1 var(--tx-cond); padding: .5rem .75rem; border-radius: .5rem;
  background: var(--tx-chip); color: var(--tx-chip-ink);
}
.db-score {
  font: 700 1.75rem/1 var(--tx-cond); padding: .35rem .75rem; border-radius: .5rem;
  background: var(--tx-chip); color: var(--tx-chip-ink); font-variant-numeric: tabular-nums;
}
.db-count {
  font: 700 .75rem/1 var(--tx-cond); font-style: normal; letter-spacing: .06em; text-transform: uppercase;
  padding: .3rem .5rem; border-radius: 999px; background: rgba(13, 11, 30, .75); color: var(--tx-text);
}
.db-match .tx-weather { text-shadow: 0 1px 4px rgba(0, 0, 0, .7); }
.db-actions { display: flex; gap: .5rem; margin-top: auto; flex-wrap: wrap; }
.db-actions .txg-btn { min-height: 2.5rem; }
.db-talkjump { margin-left: auto; }
.db-pulse { animation: db-pulse 2s ease-in-out infinite; }
@keyframes db-pulse {
  0%, 100% { box-shadow: 0 0 0 0 rgba(214, 36, 110, .55); }
  50% { box-shadow: 0 0 0 .4rem rgba(214, 36, 110, 0); }
}

/* club updates */
.db-newslist { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .5rem; min-height: 0; overflow: auto; }
.db-newslist li {
  display: flex; gap: .625rem; align-items: center; padding: .55rem .625rem;
  border-radius: .625rem; background: var(--tx-panel2); font-size: .875rem; line-height: 1.3;
}
.db-newslist li span { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.db-newslist li.mine span { color: var(--tx-text); font-weight: 600; }
.db-newslist li:not(.mine) span { color: #D4D2E6; }
.db-dot { width: .5rem; height: .5rem; border-radius: 50%; flex: none; background: var(--tx-muted); }
.db-dot.k-signing { background: var(--tx-accent); }
.db-dot.k-result { background: var(--tx-good); }
.db-dot.k-top { background: var(--tx-coin); }
.db-dot.k-retirement { background: var(--tx-low); }
.db-dot.k-notice { background: #F0ABFC; }
.db-dot.k-reunion { background: #5EEAD4; }

/* this season */
.db-tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .5rem; }
.db-tiles > div { padding: .75rem; border-radius: .625rem; background: var(--tx-panel2); min-width: 0; }
.db-tiles span { display: block; font-size: .8125rem; color: var(--tx-muted); }
.db-tiles b { font: 600 1.375rem/1.2 var(--tx-body); font-variant-numeric: tabular-nums; white-space: nowrap; }
.db-setup {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: .4rem .75rem; margin-top: auto; padding: .55rem .75rem; border-radius: .625rem;
  background: var(--tx-sunk); font-size: .875rem;
}
.db-sum { display: flex; align-items: center; gap: .5rem; font-weight: 600; text-transform: capitalize; }
.db-sum i { width: 3px; height: 3px; border-radius: 50%; background: var(--tx-muted); }
.db-acts { display: flex; gap: .875rem; }
.db-acts a { font-weight: 600; text-decoration: none; }
.db-acts a:hover { text-decoration: underline; }

/* recent results */
.db-reslist {
  list-style: none; margin: 0; padding: 0 0 1.25rem; display: flex; flex-direction: column; gap: .5rem; flex: 1;
  /* the list scrolls inside its card: the last row fades into the edge so
     it reads as "more below" rather than as something cut off */
  -webkit-mask-image: linear-gradient(#000 calc(100% - 1.25rem), transparent);
  mask-image: linear-gradient(#000 calc(100% - 1.25rem), transparent);
}
.db-reslist a {
  display: grid; grid-template-columns: 1.625rem minmax(0, 1fr) auto; gap: .75rem; align-items: center;
  padding: .5rem .625rem; border-radius: .625rem; background: var(--tx-panel2);
  color: var(--tx-text) !important; text-decoration: none;
}
.db-reslist a:hover { background: var(--tx-on); }
.db-resvs { font-size: .9375rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.db-resvs em { font-style: normal; font-size: .8125rem; color: var(--tx-muted); }
.db-reslist u { text-decoration: none; font: 600 1rem var(--tx-body); font-variant-numeric: tabular-nums; }

/* facilities */
.db-fac { display: grid !important; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .625rem !important; padding: .875rem !important; align-content: stretch; }
.db-factile {
  display: flex; flex-direction: column; gap: .375rem; min-width: 0;
  padding: .75rem; border-radius: .75rem; background: var(--tx-panel2);
}
.db-level { font: 700 1.5rem/1 var(--tx-cond); }
.db-facsub { font-size: .8125rem; color: var(--tx-muted); line-height: 1.3; }
.db-build { margin-top: auto; min-height: 2.375rem !important; font-size: .875rem !important; padding: 0 .75rem !important; }
.db-built { margin-top: auto; font-size: .75rem; color: var(--tx-muted); }
.db-builderror { grid-column: 1 / -1; margin: 0; font-size: .8125rem; color: var(--tx-low); }

/* --------------------------------------------------------- below the board */
.db-below { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .75rem; align-items: start; }
.db-col { display: flex; flex-direction: column; gap: .75rem; min-width: 0; }
.db-col:empty { display: none; }
.db-talk { scroll-margin-top: 1rem; }

.db-fold { background: var(--tx-panel); border: 1px solid var(--tx-rule); border-radius: 1rem; }
.db-fold > summary {
  display: flex; align-items: center; gap: .625rem; min-height: 3rem; padding: 0 1.125rem;
  cursor: pointer; list-style: none; font: 700 1rem var(--tx-cond);
}
.db-fold > summary::-webkit-details-marker { display: none; }
.db-fold > summary span { flex: 1; }
.db-fold > summary em { font-style: normal; font-weight: 600; font-size: .875rem; color: var(--tx-accent); }
.db-fold > summary svg { width: 1.125rem; height: 1.125rem; color: var(--tx-muted); transition: transform .18s ease; }
.db-fold[open] > summary svg { transform: rotate(180deg); }
.db-foldbody { display: flex; flex-direction: column; gap: .75rem; padding: 0 1.125rem 1rem; }
@media (prefers-reduced-motion: reduce) {
  .db-fold > summary svg { transition: none; }
  .db-pulse, .db-livedot { animation: none; }
}

.db-target {
  display: flex; flex-direction: column; gap: .3rem; padding: .75rem .875rem; border-radius: .75rem;
  background: var(--tx-panel2); color: var(--tx-text) !important; text-decoration: none;
}
.db-target b { font: 700 1.125rem var(--tx-cond); }
.db-target.outofreach { opacity: .6; }
.db-two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .5rem; }

/* their likely side */
.tx-dim { color: var(--tx-muted); }
.tx-small { font-size: .875rem; margin: 0; }
.tx-line { display: flex; flex-direction: column; gap: .3rem; }
.tx-linelabel { margin: 0; font: 700 .75rem/1 var(--tx-cond); letter-spacing: .08em; text-transform: uppercase; color: var(--tx-muted); }
.tx-xi { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr)); gap: .3rem; }
.tx-xi li { display: flex; align-items: center; gap: .5rem; padding: .35rem .55rem; border-radius: .5rem; background: var(--tx-panel2); font-size: .875rem; }
.tx-pos { font: 700 .6875rem/1 var(--tx-cond); color: var(--tx-accent); min-width: 2rem; }
.tx-pname { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tx-xi b { font-variant-numeric: tabular-nums; }
.tx-split { display: flex; flex-direction: column; gap: .4rem; }
.tx-split table { width: 100%; border-collapse: collapse; font-size: .875rem; font-variant-numeric: tabular-nums; }
.tx-split th { font: 700 .6875rem var(--tx-cond); color: var(--tx-muted); text-align: center; padding: .25rem; }
.tx-split td { text-align: center; padding: .35rem .25rem; border-top: 1px solid var(--tx-rule); }
.tx-split td.tx-splitwho { text-align: left; max-width: 10rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tx-split tr.me td { color: var(--tx-accent); font-weight: 600; }

/* ------------------------------------------------------------- the foot */
.db-foot {
  display: flex; flex-wrap: wrap; align-items: center; gap: .5rem 1.5rem;
  padding: .5rem .25rem 0; font-size: .875rem;
}
.db-foot a { text-decoration: none; font-weight: 600; }
.db-foot button {
  margin-left: auto; min-height: 2.5rem; padding: 0 1rem; border-radius: .625rem;
  border: 1px solid var(--tx-rule); background: transparent; color: var(--tx-muted);
  font: 600 .875rem var(--tx-body); cursor: pointer;
}
.db-foot button:hover { color: var(--tx-text); background: var(--tx-panel); }

/* ----------------------------------------------------- loading and alone */
.db-loading { display: flex; flex-direction: column; gap: .75rem; }
.db-skel { border-radius: 1rem; background: linear-gradient(90deg, var(--tx-panel) 0%, var(--tx-panel2) 50%, var(--tx-panel) 100%); background-size: 200% 100%; animation: db-shim 1.4s linear infinite; }
.db-skel-head { height: 3.25rem; }
.db-skel-tick { height: 2.125rem; border-radius: .625rem; }
@keyframes db-shim { to { background-position: -200% 0; } }
@media (prefers-reduced-motion: reduce) { .db-skel { animation: none; } }
.db-alone { max-width: 28rem; margin: 3rem auto; display: flex; flex-direction: column; gap: .75rem; align-items: flex-start; }

/* A phone held sideways is short: each piece of news gets one line, so all
   three fit the card without scrolling. */
@media (max-height: 480px) {
  .db-newslist li span { -webkit-line-clamp: 1; }
}

/* A desktop window narrower than a phone held sideways: one column, so the
   cards stay readable. Phones themselves never get here -- they are held
   sideways, and upright they see the turn-your-phone cover instead. */
@media (max-width: 720px) {
  .db-grid, .db-below { grid-template-columns: minmax(0, 1fr); }
  .db-grid { grid-auto-rows: auto; }
  main.db .txg-head { flex-wrap: wrap; }
}

${weatherLineCss}
${readinessCss}
`
