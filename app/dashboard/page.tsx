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

/** The five destinations the game already has. The rail does not invent a sixth. */
const RAIL = [
  { href: '/dashboard', label: 'Club', icon: 'M12 3 4 6.5v5c0 4.4 3.2 8.2 8 9.5 4.8-1.3 8-5.1 8-9.5v-5L12 3Z' },
  { href: '/squad', label: 'Squad', icon: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm0 2c-3.3 0-6 1.8-6 4v3h12v-3c0-2.2-2.7-4-6-4Zm8.5-2a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm.5 2c-.8 0-1.6.1-2.3.4 1.1.9 1.8 2.1 1.8 3.6v3h5v-3c0-2.2-2.4-4-4.5-4Z' },
  { href: '/fixtures', label: 'Fixtures', icon: 'M7 3v2m10-2v2M4 8h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm3 7h3v3H8v-3Z' },
  { href: '/table', label: 'Table', icon: 'M4 20V10h4v10H4Zm6 0V4h4v16h-4Zm6 0v-7h4v7h-4Z' },
  { href: '/market', label: 'Market', icon: 'M4 5h2l2.2 9.2a2 2 0 0 0 2 1.5h6.9a2 2 0 0 0 1.9-1.4L21 8H7m2 12.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm8 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z' },
]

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

/** Floodlit night: bloom, crowd speckle, a pitch in perspective. All CSS. */
function Stadium({ turf = true }: { turf?: boolean }) {
  return (
    <div className="tx-sky" aria-hidden>
      <span className="tx-stand" />
      <span className="tx-lamp l" />
      <span className="tx-lamp r" />
      {turf ? <span className="tx-turf" /> : null}
    </div>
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
  if (!five.length) return <span className="tx-dim">No matches played</span>
  return (
    <span className="tx-pills">
      {five.map((r) => (
        <b key={r.id} className={`tx-pill ${r.outcome}`} title={`${r.us}-${r.them} v ${r.opponent}`}>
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
    <details className="tx-fold" open={open}>
      <summary>
        <span>{title}</span>
        {note ? <em>{note}</em> : null}
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden><path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
      </summary>
      <div className="tx-foldbody">{children}</div>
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
      <main className={'tx'}><style>{css}</style>
        <div className="tx-page"><div className="tx-wrap tx-loading">
          <div className="tx-skel tx-skel-hero" />
          <div className="tx-skel tx-skel-card" />
          <div className="tx-skel tx-skel-row" />
        </div></div>
      </main>
    )
  }
  if (error) {
    return (
      <main className={'tx'}><style>{css}</style>
        <div className="tx-page"><div className="tx-wrap">
          <div className="tx-card tx-pad">
            <h2 className="tx-h2">Something is wrong</h2>
            <p className="tx-dim">{error}</p>
            <button className="tx-btn" onClick={() => { setLoading(true); void load() }}>Try again</button>
          </div>
        </div></div>
      </main>
    )
  }
  if (!club) {
    return (
      <main className={'tx'}><style>{css}</style>
        <div className="tx-page"><div className="tx-wrap">
          <div className="tx-card tx-pad">
            <h2 className="tx-h2">No club yet</h2>
            <p className="tx-dim">Claim a club and it will appear here.</p>
            <Link className="tx-btn" href="/setup">Choose a club</Link>
          </div>
        </div></div>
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
  const shown = news.slice(0, 2)

  return (
    <main className={'tx'}>
      <style>{css}</style>
      <div className="tx-page">

        {/* ------------------------------------------- the rail, desktop only */}
        <aside className="tx-rail" aria-label="Sections">
          <div className="tx-mark">
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
              <circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
              <path d="m12 6.6 3.6 2.6-1.4 4.3H9.8L8.4 9.2 12 6.6Z" fill="currentColor" />
            </svg>
            <b>TACTIX<i>FM</i></b>
          </div>
          <div className="tx-railclub">
            <Crest name={club.name} colour={club.badge_color} size={46} />
            <div>
              <strong>{club.name}</strong>
              <span>Manager {manager}</span>
            </div>
          </div>
          <nav className="tx-raillinks">
            {RAIL.map((l) => (
              <Link key={l.href} href={l.href} className={l.href === '/dashboard' ? 'on' : ''}>
                <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden>
                  <path d={l.icon} fill="none" stroke="currentColor" strokeWidth="1.7"
                    strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                {l.label}
              </Link>
            ))}
          </nav>
          <Link href="/inbox" className="tx-railinbox">
            Inbox{data?.unreadNotifications ? <b>{data.unreadNotifications}</b> : null}
          </Link>
        </aside>

        <div className="tx-wrap">

          {/* The transfer window and the league's news, scrolling (chat 42).
              Unchanged, now in a component of its own. */}
          <div className="tx-ticker"><TransferWindowBar news={data?.news ?? []} /></div>

          {/* 113: THE STATEMENT, BY ITSELF, ONCE. It is above everything
              because it is about the match he has just played, and it is a
              statement rather than a decision, so it closes with one x. */}
          {pending.length > 0 && (
            <MatchFinances key={pendingKey} statements={pending} onClose={dismiss} />
          )}
          {pending.length === 0 && historical && (
            <MatchFinances key={`hist-${historical.id}`} historical
              statements={[historical]} onClose={() => setHistory(null)} />
          )}
          {finNote && <p className="tx-finnote">{finNote}</p>}

          {/* -------------------------------------------------- who I am */}
          <header className="tx-hero">
            <Stadium />
            <div className="tx-identity">
              <div className="tx-crestwrap"><Crest name={club.name} colour={club.badge_color} size={72} /></div>
              <div className="tx-whoami">
                {/* WHERE HE STANDS, AT A GLANCE (Ola, 10 November: "Restore
                    it to the club header, but make it bolder and more
                    visible than in the original design... not a small
                    caption above the club name").

                    It was 12px uppercase before the redesign and a figure in
                    a grid after it; neither is a thing you see on opening
                    the game. The position is now the second-largest number
                    on the screen with the league beside it, and it is still
                    said exactly once -- the season card below has given it
                    up. */}
                <p className="tx-standing">
                  <b>{data?.position ? ordinal(data.position) : '—'}</b>
                  <span>{leagueName}</span>
                </p>
                <h1 className="tx-club">{club.name}</h1>
                <p className="tx-manager">
                  <span className="tx-avatar">{initialsOf(manager).slice(0, 2)}</span>
                  Manager <b>{manager}</b>
                </p>
              </div>

              {/* WHAT HE HAS TO SPEND (chat 46, Ola: coins and cash were not
                  both visible). Two balances, told apart on purpose: coins
                  buy players and build the ground, cash is naira and is a
                  separate thing. Nothing here is worked out -- both are read
                  from the manager record exactly as the rest of the game
                  reads them. */}
              <div className="tx-purse">
                <div className="tx-bal coin">
                  <span>Coins</span>
                  <b>{coins(data?.manager?.coins ?? 0)}</b>
                </div>
                <div className="tx-bal cash">
                  <span>Cash <i>soon</i></span>
                  <b>{money(data?.manager?.cash_balance ?? 0)}</b>
                </div>
              </div>
            </div>
          </header>

          {/* HOW THE SEASON IS GOING, UNDER THE BADGE (Ola, 10 November:
              "Restore the compact Record/Form strip directly beneath the
              club header, above the next match. Use the original
              arrangement as the reference").

              This is the original pair of tiles, unchanged: the record with
              its three groups spaced apart, and the five form pills beside
              it in the wider column they need at 375px. Goals and points
              are NOT here -- they stay in the season card, so nothing is
              said twice. */}
          <div className="tx-recordform">
            <div className="tx-tile">
              <span>Record</span>
              {st
                ? <b>{st.won}<i>W</i> {st.drawn}<i>D</i> {st.lost}<i>L</i></b>
                : <b className="tx-dim">&mdash;</b>}
            </div>
            <div className="tx-tile tx-tileform">
              <span>Form</span>
              {recent.length
                ? <Pills recent={recent} />
                : <em className="tx-dim tx-small">No matches played</em>}
            </div>
          </div>

          {/* A SQUAD ARRIVES WITH THE CLUB (chat 59), so there is nothing
              for a manager to pick and nowhere to send him. The one case
              left is a club that was being played when he named it:
              replace_squad will not delete men who are on the pitch, so his
              own squad lands when the whistle goes, a minute or two later.
              Until then he has the side that is playing, and this says so
              rather than leaving him wondering. */}
          {club.squad_selected_at === null ? (
            <p className="tx-callout">
              Your club is in the middle of a match. Your squad will be ready
              as soon as it finishes.
            </p>
          ) : welcome ? (
            <p className="tx-callout">
              Your squad is ready. Visit <Link href="/squad">Squad</Link> to
              review your players and choose your team.
            </p>
          ) : null}

          {/* ------------------------------------------- the season, in one card
              Ola, 9 November, of the recording: "Group league position,
              points, record, form and goals into a coherent season summary
              instead of scattering them across separate cards."

              They were in FOUR places and in two different directions of
              reading: Record and Form sat above the match, Goals and League
              points below it, the title race below those, and the shape and
              squad size below that again -- so a manager answering "how is my
              season going" scrolled past his next fixture to finish the
              sentence. Every figure below is the one that was already being
              shown, read from the same `st`, `race` and `data`; nothing here
              is newly calculated and nothing has been dropped.

              Position moved OUT of the club header rather than being repeated
              here: it was the only figure that appeared twice. */}
          <section className="tx-season">
            <div className="tx-seasontop">
              <span className="tx-statlabel">This season</span>
              {st ? <em>{st.played} played</em> : null}
            </div>

            {race && (st?.played ?? 0) > 0 ? (
              <p className="tx-seasonrace">
                <b>{race.headline}</b>
                {race.detail ? <span>{race.detail}</span> : null}
              </p>
            ) : null}

            {/* GOALS AS TWO FIGURES, NOT A SCORELINE (Ola, 10 November:
                "Remove the combined Goals 6-7 display... do not present
                season totals as though they are a match score").

                19-14 beside a fixture card reads as a result, and that is
                exactly what it is not. This is the original dashboard own
                arrangement, restored from it: the two goal figures each
                labelled and divided by a rule, with the league points
                beside them. */}
            <div className="tx-tiles tx-tiles-b">
              <div className="tx-tile tx-goals">
                <span>Goals</span>
                {st ? (
                  <div className="tx-goalpair">
                    <div><em>{st.goals_for}</em><u>Scored</u></div>
                    <div><em>{st.goals_against}</em><u>Conceded</u></div>
                  </div>
                ) : <b className="tx-dim">&mdash;</b>}
              </div>
              <div className="tx-tile tx-t-points">
                <span>League points</span>
                <b>{st ? st.points : 0}</b>
              </div>
            </div>

            {/* THE SHAPE THE ELEVEN MAKES, not the one in the picker (chat 42).
                The engine reads the men on the pitch. Training sits beside the
                squad, not with the transfers: it is about the men you have
                (Ola, 28 October). */}
            <div className="tx-setup">
              <span className="tx-sum">
                <span>{shape}</span>
                <i />
                <span>{club.selected_tactic ?? 'balanced'}</span>
                <i />
                <span>{data?.squadSize ?? 0} players</span>
              </span>
              {/* THE THREE ACTIONS ARE ONE GROUP (Ola, 13 November, with a
                  screenshot: "Change" had been left stranded on a line of its
                  own under the card). They were three loose anchors in the
                  same flex row as the summary, held right by a margin on the
                  first of them -- which worked while there were two of them
                  and broke the moment the academy made it three. Grouping
                  them means the row can only wrap in one place: between the
                  summary and all three, never through the middle of them. */}
              <span className="tx-acts">
                <Link href="/squad">Change tactics</Link>
                <Link href="/training">Training</Link>
                <Link href="/academy">Academy</Link>
              </span>
            </div>
          </section>

          {shapeDiffers ? (
            <p className="tx-warn">
              You picked <b>{club.selected_formation}</b> but your eleven makes{' '}
              <b>{data?.playingShape}</b>, and that is what your side plays.{' '}
              <Link href="/squad">Fix the eleven</Link>
            </p>
          ) : null}

          {/* --------------------------------------------- squad readiness
              Who leaves at the rollover, when, and how long he has to
              replace them. Silent when there is nothing to say. */}
          <ReadinessPanel note={ready} />

          {/* ------------------------------------------- match preparation
              Ola, 9 November: "Bring the next match, Team talk and opponent
              information into one organised section."

              They were three things in three places with other things in
              between: the match card here, the team talk and the opponent
              inside tx-column further down, and -- when the kick-off was not
              close -- the opponent again at the very bottom of the page, in
              tx-rest. One container, one order, and the opponent is rendered
              in exactly one place whatever the clock says. */}
          <section className="tx-prep">

          <section className={`tx-card tx-match${live ? ' islive' : ''}`}>
            <Stadium turf={false} />
            <div className="tx-matchhead">
              <span>{live ? <><i className="tx-livedot" />Live now</> : 'Next match'}</span>
              <em>
                {match?.round ? `Round ${match.round}` : null}
                {match?.round && match?.kickoff ? ' · ' : null}
                {/*
                  THE NIGERIAN TIME STAYS ON THIS LINE, ALONE (chat 91).

                  Passing a null zone is how matchClock is asked for the
                  canonical half by itself -- the same call the server makes
                  on the first paint -- so there is no second format string
                  here to drift from the one every other screen uses.

                  Both clocks on one line came to 2 lines at 360px and took
                  "Next match" down with them, stacked as NEXT / MATCH, and
                  the head grew 37px to 51. The manager's own clock is now
                  the line below.
                */}
                {!live && match?.kickoff ? kickoffText(match.kickoff, null, { withDay: true }) : null}
                {live ? 'In play' : null}
              </em>
            </div>

            {/*
              HIS OWN CLOCK, WHEN IT READS DIFFERENTLY (chat 91, Ola's
              option 2). Nothing for a manager in Nigeria, nothing before
              the device has been read, and nothing once the match is in
              play -- there is no kick-off left to be late for.

              The date comes with it only when the conversion moves it: a
              12:00 WAT kick-off is already tomorrow in Auckland, and
              "00:00 your time" without the day is a trap.
            */}
            {!live && clocks?.localTime ? (
              <p className="tx-yourtime">
                {clocks.localDay ? `${clocks.localDay}, ` : ''}
                {clocks.localTime} your time
              </p>
            ) : null}

            {match ? (
              <>
                <div className="tx-versus">
                  <span className="tx-ring" aria-hidden />
                  <div className="tx-side">
                    <Crest name={match.atHome ? club.name : match.opponent}
                      colour={match.atHome ? club.badge_color : match.opponentColour} size={58} />
                    <span>{match.atHome ? club.name : match.opponent}</span>
                  </div>
                  <div className="tx-mid">
                    {live && match.us !== null
                      ? <b className="tx-score">{match.atHome ? match.us : match.them}–{match.atHome ? match.them : match.us}</b>
                      : <b className="tx-vs"><span>VS</span></b>}
                    {!live && countdown ? <em className="tx-count">{countdown}</em> : null}
                  </div>
                  <div className="tx-side">
                    <Crest name={match.atHome ? match.opponent : club.name}
                      colour={match.atHome ? match.opponentColour : club.badge_color} size={58} />
                    <span>{match.atHome ? match.opponent : club.name}</span>
                  </div>
                </div>

                {/* THE OPPONENT'S SHAPE IS SAID ONCE (Ola, 9 November: "The
                    opponent's formation currently appears twice—show it
                    once"). It was here as "They line up 4-3-3" and again as
                    the note on "Their likely side" directly below. The note
                    is the one that keeps it, because that is the thing you
                    open to see the rest of them. */}
                {/*
                  BETWEEN THE COUNTDOWN AND THE HOME/AWAY LINE, which is the
                  gap this card already had. It borrows tx-meta's dot
                  separator and dim colour so it reads as part of the same
                  run of small print rather than a new kind of thing.

                  ONLY WHEN THERE IS A NEXT FIXTURE, and not while a match is
                  live: during a live match this card shows the live fixture,
                  while `next` is the one AFTER it, and a label describing a
                  different match's sky under a live scoreline would be a lie.
                  It is the same condition the countdown above it uses.
                */}
                {!live && weather ? <WeatherLine weather={weather} /> : null}

                <p className="tx-meta">
                  <b>{match.atHome ? 'Home' : 'Away'}</b>
                  <i />
                  {leagueName}
                </p>

                <div className="tx-actions">
                  <Link
                    className={`tx-btn tx-primary${action.live ? ' live pulse' : ''}`}
                    href={action.href}
                  >
                    {action.label}
                    <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden>
                      <path d="M5 12h13m-5-6 6 6-6 6" fill="none" stroke="currentColor"
                        strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </Link>
                  <Link className="tx-btn tx-ghost" href="/fixtures">Fixtures</Link>
                </div>
              </>
            ) : (
              <p className="tx-dim tx-pad">No match scheduled. The next round will appear here.</p>
            )}
          </section>

          {/* The talk only exists inside the hour or so before kick-off; it
              shows nothing of its own when it is not open, and it is a
              one-line status once it has been given. */}
          {nearly ? <TeamTalk onGiven={() => void load()} /> : null}

          {/* FURTHER OPPONENT DETAIL, EXPANDABLE (Ola, 9 November). It used
              to stand open in the hour before kick-off, which is the one
              time the page is busiest: the eleven, their shape and the
              head-to-head table came to some 450px between the Set Tactics
              button and everything else. Shut by default now, with the
              formation on the summary line, so the shape is still readable
              without opening anything. */}
          {data?.opponent ? (
            <Fold title="Their likely side" note={data.opponent.formation}>
              <Them them={data.opponent} form={data.form} mine={club.name} />
            </Fold>
          ) : null}

          </section>{/* tx-prep */}

          {/* REMINDERS (chat 42/43). Renders nothing when there is nothing
              useful to offer, and nothing at all once a manager says not now. */}
          <div className="tx-alerts">
            <EnableAlerts
              nextMatch={
                next
                  ? { opponent: next.opponent, atHome: next.atHome, kickoff: next.kickoff }
                  : null
              }
            />
          </div>

          {/* ----------------------------------------------- the column that
               sits beside the match on a wide screen. It is display:contents
               below 1024px, so the phone keeps the order Ola chose. */}
          <div className="tx-column">

            {/* ------------------------------------------- club updates */}
            <section className="tx-card tx-newscard">
              <div className="tx-cardhead">
                <h2 className="tx-h2">Club updates</h2>
                <Link href="/inbox" className="tx-more">
                  Inbox{data?.unreadNotifications ? ` (${data.unreadNotifications})` : ''}
                </Link>
              </div>
              {/* ONE WAY IN, NOT TWO (Ola, 9 November: "the recording shows
                  both Inbox (8) and View all (8)"). Two controls, the same
                  number on each, one opening the inbox and the other growing
                  the list in place -- and a manager cannot tell which from
                  the labels. The inbox is the real place for the rest of
                  them, so the head link is the only link, and this stays a
                  preview of the two most recent. */}
              {shown.length ? (
                <ul className="tx-news">
                  {shown.map((n) => (
                    <li key={n.id} className={n.mine ? 'mine' : undefined}>
                      <i className={`tx-dot k-${n.kind}`} aria-hidden />
                      <span>{n.text}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="tx-dim tx-pad">Nothing yet. Signings, results and retirements show up here.</p>
              )}
            </section>

            {/* ------------------------------------------------ wages (113)
                NEXT TO THE GROUND AND THE TRAINING, because those are the
                other two things a manager spends on and this is the one he
                will be spending on every match. It is here from the day 113
                is applied, a full season before a coin is taken, which is
                what "shown everywhere" means. */}
            {fin?.club && (
              <div className="tx-admin">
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
              </div>
            )}

            {/* ------------------------------------------- ground and money */}
            <div className="tx-admin">
            <Fold title="Ground and training" open={wide}
              note={data?.stadium ? `Level ${data.stadium.level}` : undefined}>
              <div className="tx-two">
                {data?.stadium ? (
                  <div>
                    <span className="tx-statlabel">Stadium</span>
                    <b className="tx-statbig">Level {data.stadium.level}</b>
                    <span className="tx-dim tx-small">Holds {data.stadium.cap.toLocaleString('en-GB')}</span>
                    <p className="tx-dim tx-small">
                      {data.stadium.capped
                        ? 'Fully built.'
                        : data.stadium.nextCost !== null
                          ? `Next level ${coins(data.stadium.nextCost)} coins`
                          : ''}
                    </p>
                  </div>
                ) : null}
                {data?.training ? (
                  <div>
                    <span className="tx-statlabel">Training</span>
                    <b className="tx-statbig">Level {data.training.level}</b>
                    <span className="tx-dim tx-small">{data.training.used} of {data.training.slots} on focus</span>
                    <p className="tx-dim tx-small">
                      {data.training.capped
                        ? 'Fully built.'
                        : data.training.nextCost !== null
                          ? `Next level ${coins(data.training.nextCost)} coins`
                          : ''}
                    </p>
                  </div>
                ) : null}
              </div>
              {/* Building happens here and nowhere else: the game has no
                  /club route, only /club/[id]. The old page's buttons, with
                  the same guards and the same endpoints. */}
              {ground && !ground.capped && ground.nextCost !== null ? (
                <button className="tx-btn tx-build" onClick={() => void build('stadium')}
                  disabled={building || !ground.canAfford}>
                  {building ? 'Building' : `Build ground level ${ground.level + 1} — ${coins(ground.nextCost)} coins`}
                </button>
              ) : null}
              {ground?.capped ? (
                <p className="tx-dim tx-small">
                  Your ground is as big as this division allows. Win promotion to build it further.
                </p>
              ) : null}
              {hub && !hub.capped && hub.nextCost !== null ? (
                <button className="tx-btn tx-build" onClick={() => void build('training')}
                  disabled={building || !hub.canAfford}>
                  {building ? 'Building' : `Build training level ${hub.level + 1} — ${coins(hub.nextCost)} coins`}
                </button>
              ) : null}
              <p className="tx-dim tx-small">
                Players on training focus grow faster each season. Choose them on the{' '}
                <Link href="/squad">squad page</Link>.
              </p>
              {buildError ? <p className="tx-builderror" role="alert">{buildError}</p> : null}
            </Fold>

            <Fold title="Money and transfers" open={wide}
              note={data?.offersWaiting ? `${data.offersWaiting} offer${data.offersWaiting === 1 ? '' : 's'}` : undefined}>
              {/* Dimmed when the coins are not there (chat 40): a call to
                  action when you can act on it, a note of what to save for
                  when you cannot. */}
              {data?.target ? (
                <Link
                  href="/market"
                  className={`tx-target${(data.manager?.coins ?? 0) < data.target.price ? ' outofreach' : ''}`}
                >
                  <span className="tx-statlabel">
                    {data.target.star ? 'Star available' : 'Best available'}
                  </span>
                  <b>{data.target.name} · {data.target.rating}</b>
                  <span className="tx-dim tx-small">
                    {data.target.star ? 'from ' : ''}{coins(data.target.price)} coins
                    {(data.manager?.coins ?? 0) < data.target.price
                      ? ` · ${coins(data.target.price - (data.manager?.coins ?? 0))} more`
                      : ''}
                  </span>
                </Link>
              ) : null}
              <div className="tx-two">
                <Link href="/market" className="tx-btn tx-ghost">Transfer market</Link>
                <Link href="/offers" className="tx-btn tx-ghost">
                  Offers{data?.offersWaiting ? ` (${data.offersWaiting})` : ''}
                </Link>
              </div>
            </Fold>
            </div>{/* tx-admin */}
          </div>{/* tx-column */}

          {/* ----------------------------------------------- recent results */}
          <section className="tx-recent">
            <div className="tx-cardhead tx-bare">
              <h2 className="tx-h2">Recent results</h2>
              <Link href="/fixtures" className="tx-more">All fixtures</Link>
            </div>
            {played.length ? (
              <div className="tx-strip">
                {played.slice(0, 6).map((r) => (
                  <Link key={r.id} href={`/match/${r.id}`} className={`tx-res o-${r.outcome}`}
                    title={r.kickoff ? DAY.format(new Date(r.kickoff)) : undefined}>
                    <b className={`tx-pill ${r.outcome}`}>{r.outcome}</b>
                    <Crest name={r.opponent} colour={r.opponentColour} size={30} />
                    <u>{r.us}–{r.them}</u>
                    <span>{r.atHome ? '' : 'away '}{r.opponent}</span>
                    <em>{r.round ? `Round ${r.round}` : r.kickoff ? DAY.format(new Date(r.kickoff)) : ''}</em>
                  </Link>
                ))}
              </div>
            ) : <p className="tx-dim tx-pad">No results yet.</p>}
          </section>

          <footer className="tx-foot">
            <Link href="/guide">How Tactix FM works &rarr;</Link>
            <Link href="/account">Account settings</Link>
            <button type="button" onClick={signOut}>Sign out</button>
          </footer>
        </div>
      </div>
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
.tx {
  --bg:#050A08; --card:#0B1411; --raise:#121F19; --line:rgba(255,255,255,.075);
  --line2:rgba(255,255,255,.14);
  --green:#1F7A4D; --bright:#4BD07A; --lime:#7BE39F; --gold:#E9B44C;
  --text:#EAF2EC; --dim:#87A296;
  background:var(--bg); color:var(--text); min-height:100dvh;
  font-family:'Barlow Semi Condensed', system-ui, sans-serif;
  padding-bottom:84px; letter-spacing:.1px;
}
.tx-page{max-width:1240px;margin:0 auto}
.tx-wrap{padding:12px 13px 24px;display:flex;flex-direction:column;gap:13px}
.tx-h2{font-size:16px;margin:0;font-weight:700;letter-spacing:.1px}
.tx-dim{color:var(--dim)}
.tx-small{font-size:13px}
.tx-pad{padding:15px}
.tx-card{background:var(--card);border:1px solid var(--line);border-radius:16px;
  box-shadow:inset 0 1px 0 rgba(255,255,255,.045), 0 2px 14px rgba(0,0,0,.35)}
.tx-cardhead{display:flex;justify-content:space-between;align-items:center;padding:8px 15px 4px}
.tx-bare{padding:0 2px 4px}
/* "Inbox" and "All fixtures" are the only way on from their sections, so
   each is a 44px row rather than a 20px line of text (Ola, 9 November). The
   card heads lose the padding the taller links now carry themselves. */
.tx-more{color:var(--bright);font-size:13.5px;text-decoration:none;font-weight:600;
  display:inline-flex;align-items:center;min-height:44px;padding:0 2px}
.tx-crest{display:block;filter:drop-shadow(0 3px 7px rgba(0,0,0,.6))}

/* ---------- the stadium: floodlights, a crowd, a pitch. All gradients ---- */
.tx-sky{position:absolute;inset:0;overflow:hidden;pointer-events:none;border-radius:inherit}
.tx-sky::before{
  content:'';position:absolute;inset:0;
  background:
    radial-gradient(58% 62% at 16% -14%, rgba(255,247,222,.22), transparent 64%),
    radial-gradient(58% 62% at 84% -14%, rgba(255,247,222,.18), transparent 64%),
    radial-gradient(130% 100% at 50% 118%, rgba(0,196,102,.17), transparent 62%),
    linear-gradient(180deg,#0C2019 0%,#091711 52%,#060F0C 100%);
}
/* the crowd, two speckle layers faded into a band */
.tx-sky::after{
  content:'';position:absolute;left:0;right:0;top:0;height:64%;
  background-image:
    radial-gradient(circle, rgba(255,255,255,.6) .5px, transparent .6px),
    radial-gradient(circle, rgba(140,255,200,.4) .5px, transparent .6px);
  background-size:6px 4px, 10px 7px;
  background-position:0 0, 3px 2px;
  opacity:.34;
  -webkit-mask-image:linear-gradient(180deg,transparent 0 12%,#000 32%,#000 74%,transparent 100%);
  mask-image:linear-gradient(180deg,transparent 0 12%,#000 32%,#000 74%,transparent 100%);
}
.tx-stand{position:absolute;left:-22%;right:-22%;top:-74%;height:116%;
  border-radius:0 0 50% 50% / 0 0 26% 26%;
  background:linear-gradient(180deg,#030C09 58%,rgba(3,12,9,.72) 86%,rgba(3,12,9,0));
  box-shadow:0 1px 0 rgba(170,255,210,.09)}
.tx-lamp{position:absolute;top:-28px;width:92px;height:62px;border-radius:50%;
  background:radial-gradient(closest-side, rgba(255,250,232,.62), transparent);filter:blur(6px)}
.tx-lamp.l{left:9%}.tx-lamp.r{right:9%}
.tx-turf{
  position:absolute;left:-14%;right:-14%;bottom:-8%;height:52%;
  background:
    repeating-linear-gradient(90deg, rgba(255,255,255,.055) 0 28px, transparent 28px 56px),
    linear-gradient(180deg, rgba(0,165,84,.30), rgba(0,70,36,0));
  transform:perspective(230px) rotateX(48deg);transform-origin:bottom center;
  -webkit-mask-image:linear-gradient(180deg,transparent,#000 42%);
  mask-image:linear-gradient(180deg,transparent,#000 42%);
}

/* ---------- the hero ---------- */
/* THE FIRST SCREEN OWES 125px BEFORE IT STARTS (Ola, 10 November).
   The ticker is sticky and the bar is fixed, so of an 812px phone only
   about 687 is ever free -- and with an urgent warning above it, the
   bottom 20px of Set Tactics was painted over by the bar at rest. These
   five rules give that back: 34px of air out of the club header and the
   fixture card, none of it from a word of text or a touch target, every
   type size and every 44px target exactly as it was. */
.tx-hero{position:relative;overflow:hidden;border-radius:18px;padding:11px 15px 10px;
  border:1px solid var(--line2);box-shadow:0 6px 26px rgba(0,0,0,.45)}
/* row gap 10, column gap 14: the badge keeps its distance from the name,
   the balances move up under it */
.tx-identity{display:flex;gap:10px 14px;align-items:center;position:relative}
.tx-crestwrap{position:relative;flex:0 0 auto}
.tx-crestwrap::after{content:'';position:absolute;inset:-18%;border-radius:50%;z-index:-1;
  background:radial-gradient(closest-side, rgba(233,180,76,.26), transparent)}
/* A LONG CLUB NAME MUST NOT PUSH THE BADGE OFF ITS ROW (Ola, 10
   November: "Show... a long club name").

   .tx-club is one nowrap line, so this block asks for the whole name as
   its base width; on a wrapping flex row that made it jump BELOW the
   crest, costing 80px of header and still ellipsing the name. flex:1 1 0
   makes it take what is left of the row instead, so the badge keeps its
   place and the name ellipses in the space there is. */
.tx-whoami{flex:1 1 0;min-width:0}
/* WHERE HE STANDS (Ola, 10 November: "Give the position itself -- for
   example, 13th -- clear visual emphasis, with the league name alongside
   or beneath it").

   21px, gold, next to the league at 11.5px. It is the second-biggest
   thing in the header after the club name, which keeps the size it has
   always had. Two digits and an ordinal ("13th") is the width this is
   drawn for; the league beside it takes what is left and ellipses, so a
   long league name cannot push the club name down a line. */
.tx-standing{margin:0 0 2px;display:flex;align-items:baseline;gap:8px;min-width:0}
.tx-standing b{font-size:21px;font-weight:800;line-height:1;color:var(--gold);
  letter-spacing:-.4px;flex:0 0 auto;font-variant-numeric:tabular-nums}
.tx-standing span{font-size:11.5px;text-transform:uppercase;letter-spacing:1.15px;
  color:var(--dim);font-weight:600;min-width:0;overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap}
.tx-eyebrow{margin:0 0 1px;font-size:12px;text-transform:uppercase;letter-spacing:1.3px;
  color:var(--dim);font-weight:600}
.tx-eyebrow b{color:var(--gold);font-weight:700}
.tx-club{font-size:31px;line-height:1.02;margin:0;font-weight:700;letter-spacing:-.4px;
  text-shadow:0 2px 12px rgba(0,0,0,.5);
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tx-manager{margin:7px 0 0;font-size:14px;color:var(--dim);display:flex;align-items:center;gap:7px}
.tx-manager b{color:var(--text);font-weight:600}
.tx-avatar{width:24px;height:24px;border-radius:50%;display:grid;place-items:center;
  font-size:11px;font-weight:700;color:#1A1205;letter-spacing:.3px;
  background:linear-gradient(160deg,#F6DCA2,#E9B44C);box-shadow:0 1px 5px rgba(0,0,0,.5)}

/* the purse: what he has to spend. Its own line under the club on a phone,
   beside the club in the header on a desktop. */
.tx-identity{flex-wrap:wrap}
.tx-purse{display:grid;grid-template-columns:1fr 1fr;gap:8px;flex:1 0 100%;min-width:0}
.tx-bal{display:flex;flex-direction:column;gap:1px;padding:9px 11px;border-radius:12px;
  background:rgba(5,12,9,.55);border:1px solid var(--line);
  backdrop-filter:blur(7px);-webkit-backdrop-filter:blur(7px);min-width:0}
.tx-bal span{font-size:10.5px;text-transform:uppercase;letter-spacing:1.1px;
  color:var(--dim);font-weight:600;display:flex;align-items:center;gap:5px}
.tx-bal span i{font-style:normal;font-size:8.5px;letter-spacing:.6px;padding:1px 4px;
  border-radius:4px;background:rgba(255,255,255,.09);color:var(--dim)}
.tx-bal b{font-size:19px;font-weight:700;letter-spacing:-.3px;white-space:nowrap;
  overflow:hidden;text-overflow:ellipsis}
.tx-bal.coin{border-color:rgba(233,180,76,.32)}
.tx-bal.coin b{color:var(--gold)}
.tx-bal.cash b{color:var(--text)}

/* The four stat plates that used to sit here -- .tx-stats, .tx-tiles,
   .tx-tile, .tx-goalpair, .tx-tileform -- are gone with the markup that
   used them. Their figures are in .tx-season above. */
.tx-pills{display:flex;gap:5px}
.tx-pill{width:25px;height:25px;border-radius:8px;display:grid;place-items:center;
  font-size:12px;font-weight:700;background:#1B2E24;color:var(--dim)}
.tx-pill.W{background:rgba(75,208,122,.2);color:var(--lime);box-shadow:inset 0 0 0 1px rgba(75,208,122,.3)}
.tx-pill.D{background:rgba(233,180,76,.18);color:#F2CB85;box-shadow:inset 0 0 0 1px rgba(233,180,76,.28)}
.tx-pill.L{background:rgba(214,88,70,.18);color:#E79585;box-shadow:inset 0 0 0 1px rgba(214,88,70,.28)}
/* a fixture neither club could field a side for. Deliberately NOT the
   drawn amber: nothing was won, drawn or lost in it (chat 60) */
.tx-pill.F{background:rgba(154,143,124,.14);color:#9A8F7C;box-shadow:inset 0 0 0 1px rgba(154,143,124,.26)}

/* ---------- the match ---------- */
.tx-match{position:relative;overflow:hidden;border-color:var(--line2)}
.tx-match.islive{border-color:rgba(75,208,122,.45);box-shadow:0 0 0 1px rgba(75,208,122,.14),0 2px 18px rgba(0,0,0,.4)}
.tx-matchhead{position:relative;display:flex;justify-content:space-between;align-items:center;
  padding:9px 15px;font-size:11.5px;text-transform:uppercase;letter-spacing:1.2px;
  font-weight:600;color:var(--dim);border-bottom:1px solid var(--line)}
.tx-matchhead span{display:flex;align-items:center;gap:7px;color:var(--text)}
.tx-match.islive .tx-matchhead span{color:var(--lime)}
.tx-livedot{width:7px;height:7px;border-radius:50%;background:var(--bright);
  box-shadow:0 0 0 3px rgba(75,208,122,.22);animation:txblink 1.6s ease-in-out infinite}
@keyframes txblink{0%,100%{opacity:1}50%{opacity:.35}}
.tx-matchhead em{font-style:normal;text-transform:none;letter-spacing:.2px;font-weight:500}
/* the manager's own clock, under the head rather than beside the Nigerian
   one: both on that line wrapped at 360px and stacked NEXT / MATCH with it
   (chat 91). Reads as a continuation of the head, so it borrows its
   letter-spacing and colour and sits tight under the rule. */
/* position:relative is not decoration -- the card's first child is the
   floodlit <Stadium>, whose .tx-stand is position:absolute over y 108-283
   with a gradient that is SOLID #030C09 for its top 58%. Positioned
   elements paint above in-flow ones, so a static line at 261-286 was drawn
   and then buried: in the DOM, correct, and invisible (Ola, 29 October).
   .tx-matchhead and .tx-versus each carry position:relative for exactly
   this reason; this line now does too. */
/* right-aligned, because it belongs to the kick-off on the right of the
   head and not to the NEXT MATCH label on the left. Same 15px right
   padding as the head, so the two sit on one edge (Ola, 29 October). */
.tx-yourtime{position:relative;margin:0;padding:7px 15px 0;font-size:11.5px;
  letter-spacing:.2px;font-weight:500;color:var(--dim);text-align:right}
.tx-versus{position:relative;display:grid;grid-template-columns:1fr auto 1fr;gap:8px;
  align-items:start;padding:14px 12px 4px}
.tx-ring{position:absolute;left:50%;top:48%;width:188px;height:188px;margin:-94px 0 0 -94px;
  border:1px solid rgba(255,255,255,.05);border-radius:50%;pointer-events:none}
.tx-ring::before{content:'';position:absolute;left:50%;top:-34px;bottom:-34px;width:1px;
  background:rgba(255,255,255,.045)}
.tx-side{display:flex;flex-direction:column;align-items:center;gap:9px;text-align:center;min-width:0}
.tx-side span{font-size:13.5px;font-weight:600;line-height:1.18;max-width:11ch}
.tx-mid{display:flex;flex-direction:column;align-items:center;gap:7px;padding-top:16px}
.tx-vs{font-size:12px;font-weight:700;letter-spacing:1.4px;color:var(--text);
  width:40px;height:40px;display:grid;place-items:center;
  border:1px solid rgba(255,255,255,.26);border-radius:12px;transform:rotate(45deg);
  background:linear-gradient(145deg,rgba(28,46,38,.95),rgba(8,16,12,.95));
  box-shadow:0 3px 12px rgba(0,0,0,.5)}
.tx-vs{text-indent:0}
.tx-mid .tx-vs>*{transform:rotate(-45deg)}
.tx-score{font-size:32px;font-weight:700;letter-spacing:-1px}
.tx-count{font-style:normal;font-size:12px;color:var(--gold);white-space:nowrap;font-weight:600;
  background:rgba(233,180,76,.1);border:1px solid rgba(233,180,76,.22);
  padding:3px 9px;border-radius:999px}
.tx-meta{position:relative;margin:9px 0 0;padding:0 15px;font-size:12.5px;color:var(--dim);
  display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:center}
.tx-meta b{color:var(--text);font-weight:600}
.tx-meta i{width:3px;height:3px;border-radius:50%;background:var(--dim);opacity:.6;display:block}
/* THE WEATHER LINE sits between the countdown and the Home/Away line. Its
   rules live with its markup in ./WeatherLine -- all of them, the wider-screen
   ones included -- so that /dev/weather renders the real stylesheet and not a
   copy that can quietly drift from it. */
${weatherLineCss}
.tx-actions{position:relative;display:grid;grid-template-columns:1.9fr 1fr;gap:9px;padding:13px}
.tx-btn{display:flex;align-items:center;justify-content:center;gap:7px;text-align:center;
  padding:13px 15px;border-radius:12px;background:var(--raise);color:var(--text);
  border:1px solid var(--line);font-size:15px;font-weight:600;text-decoration:none;
  cursor:pointer;font-family:inherit;width:100%;box-sizing:border-box}
.tx-primary{background:linear-gradient(180deg,#45C77F,#1C8552);border-color:#55D98E;color:#04140B;
  font-weight:700;box-shadow:0 7px 20px rgba(28,133,82,.35)}
.tx-primary.pulse{animation:txp 2.4s ease-in-out infinite}
@keyframes txp{0%,100%{box-shadow:0 7px 20px rgba(28,133,82,.35)}50%{box-shadow:0 7px 30px rgba(75,208,122,.55)}}
/* A match being played is not a choice to make but a thing happening now,
   so Watch Live is red while Set Tactics stays green (Ola, chat 55). */
.tx-primary.live{background:linear-gradient(180deg,#E0604B,#A8321F);border-color:#F07A64;
  color:#FFF4F1;box-shadow:0 7px 20px rgba(168,50,31,.38)}
.tx-primary.live.pulse{animation:txlive 2.4s ease-in-out infinite}
@keyframes txlive{0%,100%{box-shadow:0 7px 20px rgba(168,50,31,.38)}50%{box-shadow:0 7px 30px rgba(224,96,75,.6)}}
.tx-ghost{background:rgba(255,255,255,.03)}

/* ---------- news ---------- */
.tx-news{list-style:none;margin:0;padding:3px 15px 6px;display:flex;flex-direction:column;gap:11px}
.tx-news li{display:flex;gap:10px;align-items:flex-start;font-size:14px;line-height:1.38;color:var(--dim)}
.tx-news li.mine{color:var(--text);font-weight:500}
.tx-dot{width:7px;height:7px;border-radius:50%;margin-top:6px;flex:0 0 auto;background:var(--dim)}
.k-signing{background:var(--bright)}.k-result{background:var(--gold)}
.k-top{background:#7AA7F0}.k-retirement{background:#E2907F}.k-notice{background:var(--dim)}
/* a man against the club that sold him (chat 65) */
.k-reunion{background:var(--gold);box-shadow:0 0 0 3px rgba(233,180,76,.2)}
/* .tx-viewall went with the second link to the same place; the head link to
   the inbox is the only way on from the preview now. */
.tx-news{padding-bottom:14px}

/* ---------- recent results, as a row of cards ---------- */
.tx-recent{display:flex;flex-direction:column}
.tx-strip{display:flex;gap:9px;overflow-x:auto;padding:1px 1px 5px;scrollbar-width:none}
.tx-strip::-webkit-scrollbar{display:none}
.tx-res{flex:0 0 118px;min-height:132px;background:var(--card);border:1px solid var(--line);border-radius:14px;
  padding:11px 10px;display:flex;flex-direction:column;align-items:center;gap:5px;
  text-decoration:none;color:var(--text);position:relative;overflow:hidden;
  box-shadow:inset 0 1px 0 rgba(255,255,255,.04)}
.tx-res::before{content:'';position:absolute;left:0;right:0;top:0;height:2px;background:var(--dim);opacity:.5}
.tx-res.o-W::before{background:var(--bright);opacity:1}
.tx-res.o-D::before{background:var(--gold);opacity:1}
.tx-res.o-L::before{background:#D65846;opacity:1}
.tx-res.o-F::before{background:#9A8F7C;opacity:1}
.tx-res u{text-decoration:none;font-size:17px;font-weight:700;letter-spacing:-.3px}
.tx-res span{font-size:11.5px;color:var(--dim);text-align:center;line-height:1.22;
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.tx-res em{font-style:normal;font-size:10.5px;color:var(--dim);opacity:.8}
.tx-res .tx-pill{width:21px;height:21px;border-radius:6px;font-size:10.5px}

/* ---------- folded sections ---------- */
/* match preparation: the card, the talk and the opponent, in that order and
   with nothing in between. The gap is tighter than the page's 13px so the
   three read as one block rather than three neighbours. */
.tx-prep{display:flex;flex-direction:column;gap:9px}
.tx-column{display:contents}
.tx-admin{display:flex;flex-direction:column;gap:13px}

/* THE ORDER ON A PHONE.
   Identity, then anything that stops him fielding a side, then the match
   and everything that belongs to it, then the season behind it, then what
   has happened, then the things you go looking for.

   THE MATCH COMES BEFORE THE SEASON (Ola, 10 November: "At 375x812, the
   current season card pushes Set Tactics below the first screen"). The
   season summary answers a question a manager asks once a week; Set Tactics
   is what he opened the page to press. The card has not shrunk and has not
   lost a figure -- it has moved below the fixture it is the background to.

   .tx-ready appears twice on purpose. A side that cannot be fielded is the
   first thing on the page, above the match; the rollover waits until after
   the match those men are still available for. Two classes beat one, so
   .isurgent wins without !important. */
.tx-ticker{order:0}
.tx-hero{order:1}
.tx-ready.isurgent{order:2}
.tx-recordform{order:3}
.tx-callout{order:4}
.tx-warn{order:5}
.tx-prep{order:6}
.tx-season{order:7}
.tx-ready{order:8}
.tx-newscard{order:9}
.tx-recent{order:10}
.tx-admin{order:11}
.tx-alerts{order:12}
.tx-foot{order:13}

/* ---------- the season, in one card ----------
   Four plates and two loose strips became one card with one border. The
   figures sit on a four-column grid at 375px -- Position, Points, Record,
   Goals -- which is 4 x ~72px inside the card's padding: enough for "10W0D2L"
   and "24-31" without wrapping. Form keeps a row of its own because five
   25px pills do not fit a 72px column, and shrinking them is the one thing
   Ola ruled out. */
.tx-season{display:flex;flex-direction:column;gap:11px;padding:13px 15px;
  border-radius:16px;background:var(--card);border:1px solid var(--line);
  box-shadow:inset 0 1px 0 rgba(255,255,255,.045), 0 2px 14px rgba(0,0,0,.35)}
.tx-seasontop{display:flex;align-items:baseline;justify-content:space-between;gap:10px}
.tx-seasontop em{font-style:normal;font-size:12px;color:var(--dim);font-weight:600}
.tx-seasonrace{margin:0;display:flex;flex-direction:column;gap:2px}
.tx-seasonrace b{font-size:14.5px;font-weight:600;color:var(--text)}
.tx-seasonrace span{font-size:13px;color:var(--dim)}
/* THE ORIGINAL STATISTICS TILES (Ola, 10 November: "Use the original
   dashboard statistics layout as the reference"). Copied back from the
   pre-redesign file rather than re-invented: goals take two thirds of the
   row because they are two numbers, the points one. */
.tx-tiles{position:relative;display:grid;gap:8px;align-items:stretch}
.tx-tiles-b{grid-template-columns:2fr 1fr}
.tx-goalpair{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:1px}
.tx-goalpair>div{display:flex;flex-direction:column;gap:1px;min-width:0}
.tx-goalpair>div+div{padding-left:10px;border-left:1px solid var(--line)}
.tx-goalpair em{font-style:normal;font-size:22px;font-weight:700;letter-spacing:-.3px;
  color:var(--text);line-height:1.1}
.tx-goalpair u{text-decoration:none;font-size:11px;font-weight:600;color:var(--dim);
  text-transform:uppercase;letter-spacing:.7px}
/* THE RECORD AND THE FORM, BACK UNDER THE BADGE (Ola, 10 November).
   The original two tiles, at their original sizes: record on the left,
   the five form pills in the wider column they need at 375px. The record
   keeps a space between each group so 10W 3D 1L does not read as one
   number. */
/* NOT .tx-strip: that name was already the recent-results row, and this
   rule was quietly turning it into a two-column grid of big cards (Ola,
   10 November). The results row is pre-redesign code and is untouched. */
.tx-recordform{position:relative;display:grid;grid-template-columns:1fr 1.15fr;gap:8px;
  align-items:stretch}
.tx-tile{background:rgba(5,12,9,.56);border:1px solid var(--line);border-radius:11px;
  padding:8px 9px;backdrop-filter:blur(7px);-webkit-backdrop-filter:blur(7px);min-width:0}
.tx-tile>span:first-child{display:block;font-size:10.5px;text-transform:uppercase;
  letter-spacing:1.1px;color:var(--dim);font-weight:600;margin-bottom:3px}
.tx-tile b{font-size:18px;font-weight:700;letter-spacing:-.2px;white-space:nowrap;
  font-variant-numeric:tabular-nums}
.tx-tile b i{font-style:normal;font-size:11.5px;color:var(--dim);font-weight:600;
  margin:0 3px 0 1px}
.tx-tileform .tx-pills{gap:4px}
.tx-tileform .tx-pill{width:23px;height:23px;border-radius:7px;font-size:11.5px}
.tx-fold{background:var(--card);border:1px solid var(--line);border-radius:16px;overflow:hidden;
  box-shadow:inset 0 1px 0 rgba(255,255,255,.045)}
.tx-fold summary{display:flex;align-items:center;gap:9px;padding:15px;cursor:pointer;
  font-size:15px;font-weight:600;list-style:none;min-height:50px;box-sizing:border-box}
.tx-fold summary::-webkit-details-marker{display:none}
.tx-fold summary em{font-style:normal;color:var(--dim);font-weight:500;font-size:13px}
.tx-fold summary svg{margin-left:auto;color:var(--dim);transition:transform .18s ease}
.tx-fold[open] summary svg{transform:rotate(180deg)}
.tx-foldbody{padding:0 15px 15px;display:flex;flex-direction:column;gap:12px}
.tx-two{display:grid;grid-template-columns:1fr 1fr;gap:13px}
.tx-two>div{display:flex;flex-direction:column;gap:2px}
.tx-statlabel{font-size:11px;text-transform:uppercase;letter-spacing:1.1px;color:var(--dim);font-weight:600}
.tx-statbig{font-size:21px;font-weight:700;letter-spacing:-.3px}
.tx-xi{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:7px}
.tx-xi li{display:flex;align-items:center;gap:10px;font-size:14px}
.tx-pos{font-size:11px;color:var(--dim);width:36px;flex:0 0 auto;font-weight:600;letter-spacing:.4px}
.tx-pname{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

/* ---------- the parts carried over from the old club page ---------- */
.tx-ticker{margin:-2px 0 2px}
.tx-finnote{margin:4px 0 8px;padding:8px 10px;border-radius:9px;font-size:13px;line-height:1.35;background:rgba(224,113,79,.14);color:var(--red,#e0714f)}
.tx-callout{margin:0;padding:13px 15px;border-radius:14px;font-size:14px;
  background:rgba(233,180,76,.1);border:1px solid rgba(233,180,76,.3);color:#F2CB85}
.tx-callout a{color:var(--gold);font-weight:600}
/* .tx-race lost its own card and became the line under "This season"; it is
   styled as .tx-seasonrace up with the rest of the summary.

   .tx-setup lost its card for the same reason and is now the last row inside
   it, divided off by a rule rather than by a gap and a second border. The
   links keep a 44px target: the row is 13.5px text on 11px of padding either
   side of a 1px rule, and the anchors stretch to the full row height.

   TWO ROWS ON A PHONE, ONE ON A DESKTOP. Three loose anchors sharing a flex
   row with the summary wrapped wherever they ran out of width, which on a
   375px phone left "Change" alone on a line of its own beneath everything --
   the thing Ola photographed. The summary and the actions are now two groups,
   so the only place the row can break is BETWEEN them. On a phone they are
   deliberately stacked and the three actions are spread across the full
   width, which makes the break look chosen rather than survived; from 1024px,
   where it has always fitted, the old single line is kept exactly. */
.tx-setup{display:flex;flex-direction:column;align-items:stretch;gap:2px;
  padding-top:10px;border-top:1px solid var(--line);font-size:13.5px;font-weight:600}
.tx-sum{display:flex;align-items:center;gap:9px;flex-wrap:wrap;min-width:0;
  padding:3px 0}
.tx-setup i{width:3px;height:3px;border-radius:50%;background:var(--dim);opacity:.6;display:block}
/* spread across the card, so three short words do not huddle in a corner */
.tx-acts{display:flex;align-items:center;justify-content:space-between;gap:6px}
.tx-setup a{color:var(--bright);text-decoration:none;font-weight:600;
  display:inline-flex;align-items:center;min-height:44px;padding:0 4px}
/* the ends sit flush with the card's own edges rather than 4px inside them */
.tx-acts a:first-child{padding-left:0}
.tx-acts a:last-child{padding-right:0}

@media (min-width:1024px){
  /* where it already fits: the summary on the left, the three on the right,
     exactly as the row read before the academy was added to it */
  .tx-setup{flex-direction:row;align-items:center;gap:9px}
  .tx-sum{flex:0 1 auto}
  .tx-acts{margin-left:auto;justify-content:flex-end;gap:2px}
  .tx-acts a:first-child{padding-left:4px}
  .tx-acts a:last-child{padding-right:4px}
}
.tx-warn{margin:0;padding:12px 15px;border-radius:14px;font-size:13.5px;line-height:1.4;
  background:rgba(214,88,70,.12);border:1px solid rgba(214,88,70,.3);color:#E79585}
.tx-warn b{color:#fff}
.tx-warn a{color:var(--bright);font-weight:600}
${readinessCss}
.tx-alerts:empty{display:none}
.tx-alerts .ce-alertnote{font-size:11.5px;opacity:.55;text-align:center;line-height:1.35}
.tx-alerts .ce-alerts{padding:0 6px}
.tx-build{background:linear-gradient(180deg,#2B6D49,#175635);border-color:#3C9163;color:#fff}
.tx-build:disabled{opacity:.5;cursor:not-allowed}
.tx-builderror{margin:0;font-size:13px;color:#E79585}
.tx-target{display:flex;flex-direction:column;gap:2px;padding:12px 13px;border-radius:12px;
  background:rgba(75,208,122,.08);border:1px solid rgba(75,208,122,.26);
  text-decoration:none;color:var(--text)}
.tx-target b{font-size:16px;font-weight:700}
.tx-target.outofreach{background:rgba(255,255,255,.03);border-color:var(--line);opacity:.75}
.tx-line{display:flex;flex-direction:column;gap:5px}
.tx-linelabel{margin:0;font-size:11px;text-transform:uppercase;letter-spacing:1.1px;
  color:var(--dim);font-weight:600}
.tx-split{display:flex;flex-direction:column;gap:7px}
.tx-split table{width:100%;border-collapse:collapse;font-size:13px}
.tx-split th{font-weight:600;color:var(--dim);font-size:11px;text-align:right;padding:2px 0}
.tx-split td{text-align:right;padding:3px 0;color:var(--dim)}
.tx-split tr.me td{color:var(--text);font-weight:600}
.tx-splitwho{text-align:left!important;max-width:14ch;overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap}

/* ---------- the rail: desktop only ---------- */
.tx-rail{display:none}

/* ---------- loading ---------- */
.tx-skel{border-radius:16px;background:linear-gradient(90deg,#0B1411,#13211B,#0B1411);
  background-size:200% 100%;animation:txs 1.3s linear infinite}
.tx-skel-hero{height:190px}.tx-skel-card{height:230px}.tx-skel-row{height:96px}
@keyframes txs{0%{background-position:200% 0}100%{background-position:-200% 0}}
/* THE FOOT, AND THE BAR BELOW IT (Ola, 9 November: "Tidy the footer spacing
   and ensure the fixed bottom navigation never obscures content or
   actions"). Three links on one line with 4px of air above the fixed bar is
   not spacing, it is a near miss. They each take a 44px row now, the gap
   doubles, and .tx keeps its 84px of padding under everything so the bar --
   64px tall and fixed -- has 20px of clear page beneath the last link. */
.tx-foot{display:flex;align-items:center;justify-content:center;gap:6px 22px;
  flex-wrap:wrap;color:var(--dim);font-size:13px;margin:14px 0 0;padding-top:16px;
  border-top:1px solid var(--line)}
.tx-foot a,.tx-foot button{display:inline-flex;align-items:center;min-height:44px;
  padding:0 2px}
.tx-foot a{color:var(--bright);text-decoration:none;font-weight:600}
.tx-foot button{background:none;border:0;color:var(--dim);font-family:inherit;
  font-size:13px;font-weight:600;cursor:pointer}
.tx-foot button:hover{color:var(--text)}

/* ================= desktop: the club's headquarters ================= */
@media (min-width:1024px){
  /* the bottom bar belongs to a phone. Hidden from this page only -- the
     rule lives in this page's stylesheet, so components/Nav.tsx is not
     touched and every other page keeps its bar. */
  body nav.ce-nav{display:none}
  body.ce-has-nav{padding-bottom:0}

  .tx{padding-bottom:0}
  .tx-page{display:grid;grid-template-columns:232px minmax(0,1fr);align-items:start;
    gap:0;max-width:1340px}

  .tx-rail{display:flex;flex-direction:column;gap:18px;position:sticky;top:0;
    height:100dvh;padding:20px 14px;box-sizing:border-box;
    border-right:1px solid var(--line);background:linear-gradient(180deg,#081310,#050A08)}
  .tx-mark{display:flex;align-items:center;gap:9px;color:var(--bright);padding:2px 8px}
  .tx-mark b{font-size:19px;font-weight:700;letter-spacing:.6px;color:var(--text)}
  .tx-mark b i{font-style:normal;color:var(--bright);margin-left:4px}
  .tx-railclub{display:flex;align-items:center;gap:11px;padding:12px 10px;
    background:rgba(255,255,255,.028);border:1px solid var(--line);border-radius:14px}
  .tx-railclub div{min-width:0;display:flex;flex-direction:column;gap:1px}
  .tx-railclub strong{font-size:14.5px;font-weight:600;line-height:1.15;
    overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .tx-railclub span{font-size:12px;color:var(--gold);font-weight:500}
  .tx-raillinks{display:flex;flex-direction:column;gap:3px}
  .tx-raillinks a{display:flex;align-items:center;gap:11px;padding:11px 12px;border-radius:11px;
    color:var(--dim);text-decoration:none;font-size:14.5px;font-weight:600}
  .tx-raillinks a:hover{background:rgba(255,255,255,.04);color:var(--text)}
  .tx-raillinks a.on{background:linear-gradient(90deg,rgba(75,208,122,.18),rgba(75,208,122,.04));
    color:var(--lime);box-shadow:inset 0 0 0 1px rgba(75,208,122,.22)}
  .tx-railinbox{margin-top:auto;display:flex;align-items:center;justify-content:space-between;
    padding:12px;border-radius:11px;border:1px solid var(--line);color:var(--dim);
    text-decoration:none;font-size:14px;font-weight:600}
  .tx-railinbox b{background:var(--bright);color:#04140B;border-radius:999px;
    min-width:20px;height:20px;display:grid;place-items:center;font-size:12px}

  .tx-wrap.tx-loading{display:flex;flex-direction:column;grid-template-areas:none}
  .tx-wrap{
    padding:20px 24px 30px;gap:18px;
    display:grid;grid-template-columns:minmax(0,1.62fr) minmax(0,1fr);
    grid-template-areas:
      'ticker ticker' 'hero hero' 'season season' 'callout callout' 'ready ready'
      'strip strip' 'retire retire' 'warn warn' 'prep side' 'alerts side' 'recent side'
      'foot foot';
    align-items:start;
  }
  .tx-hero{grid-area:hero;padding:62px 28px 22px;border-radius:20px}
  .tx-identity{gap:22px}
  .tx-club{font-size:44px;letter-spacing:-1px}
  .tx-eyebrow{font-size:12.5px}
  .tx-manager{font-size:15px;margin-top:9px}
  .tx-avatar{width:27px;height:27px;font-size:12px}
  .tx-identity{flex-wrap:nowrap}
  .tx-purse{flex:0 0 auto;margin-left:auto;grid-template-columns:auto auto;gap:10px;
    align-self:center}
  .tx-bal{padding:10px 15px}
  .tx-bal b{font-size:23px}
  .tx-lamp{width:120px;height:74px;top:-34px}

  .tx-match{grid-area:auto}
  /* the phone's tighter head is for the phone's first screen; the desk has
     the room it always had */
  .tx-matchhead{padding:12px 15px}
  .tx-versus{padding:34px 20px 10px}
  .tx-side span{font-size:16px;max-width:15ch}
  .tx-score{font-size:42px}
  .tx-ring{width:250px;height:250px;margin:-125px 0 0 -125px}
  .tx-actions{padding:16px;gap:11px}
  .tx-meta{margin-top:18px;font-size:13px}

  .tx-column{grid-area:side;display:flex;flex-direction:column;gap:18px}
  .tx-admin{gap:18px}
  /* grid areas place everything here, so the phone's order numbers are
     cleared rather than left to fight the template */
  .tx-hero,.tx-prep,.tx-newscard,.tx-recent,.tx-admin,.tx-ticker,
  .tx-callout,.tx-season,.tx-warn,.tx-ready,.tx-ready.isurgent,.tx-ready.isfold,.tx-recordform,
  .tx-alerts,.tx-foot{order:0}

  /* the season card tucks up under the club panel, as the four plates it
     replaces used to -- one border around the pair, so the club and its
     season still read as one object */
  .tx-hero{border-radius:20px 20px 0 0}
  .tx-season{grid-area:season;margin-top:-18px;border-radius:0 0 20px 20px;
    border:1px solid var(--line2);border-top:0;background:#070F0C;
    padding:16px 20px;gap:13px}
  /* room for a fifth column of air: the figures spread rather than stretch */
  .tx-goalpair{gap:14px}
  .tx-goalpair em{font-size:26px}

  .tx-ticker{grid-area:ticker}
  .tx-callout{grid-area:callout}
  .tx-recordform{grid-area:strip;grid-template-columns:1fr 1fr;gap:18px}
  /* two rows now, because the panel is two sections: the urgent one and
     the rollover fold, which on a phone sit at opposite ends of the page */
  .tx-ready,.tx-ready.isurgent{grid-area:ready}
  .tx-ready.isfold{grid-area:retire}
  .tx-warn{grid-area:warn}
  .tx-prep{grid-area:prep;gap:18px}
  .tx-alerts{grid-area:alerts}
  .tx-alerts:empty{display:none}
  .tx-recent{grid-area:recent}
  .tx-res{flex:1 1 0;min-width:0}
  .tx-foot{grid-area:foot}
}
@media (prefers-reduced-motion:reduce){
  .tx-skel,.tx-primary.pulse,.tx-primary.live.pulse,.tx-livedot{animation:none}
  .tx-fold summary svg{transition:none}
}
`
