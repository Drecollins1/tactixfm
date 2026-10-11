'use client'

/**
 * Tactix FM — Club home  (/dashboard)
 *
 * Redesigned in chat 39 from Ola's reference: the club and its record at the
 * top, coins and cash top right, then the record in separate boxes, then the
 * fixture card with a countdown, then recent results.
 *
 * CASH IS A PLACEHOLDER. There is no real-money layer yet -- no way to earn
 * cash, spend it or withdraw it -- and there will not be until Ola has taken
 * legal advice in Nigeria. The box is here so the design is ready; it shows
 * zero for everyone and is labelled "soon". Do not wire it to anything.
 */

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useManager } from '../../lib/useManager'
import TeamTalk from '../../components/TeamTalk'
import type { Tally } from '../../lib/formSplit'
import EnableAlerts from '../../components/EnableAlerts'

interface Stadium {
  level: number
  cap: number
  capped: boolean
  nextCost: number | null
  canAfford: boolean
}

/** The training hub (chat 41): how many players can be on training focus. */
interface Training {
  level: number
  max: number
  slots: number
  used: number
  capped: boolean
  nextCost: number | null
  canAfford: boolean
}

interface NewsItem {
  id: string
  // 'notice' is an announcement from the game itself (chat 42). This page
  // keeps its own copy of the shape the server sends; when one gains a kind,
  // so must the other.
  kind: 'signing' | 'result' | 'top' | 'retirement' | 'notice'
  at: string | null
  text: string
  mine: boolean
}

/**
 * Something that HAPPENED to this club and is kept until he has seen it
 * (057). Not to be confused with NewsItem above, which is the league's
 * goings-on, recomputed on every load and belonging to nobody.
 */
interface Note {
  id: string
  title: string
  body: string
  href: string | null
  unread: boolean
  at: string
}

/** The side your next opponent is likely to put out (chat 41, from Dare). */
interface Opponent {
  name: string
  formation: string
  players: { name: string; position: string; overall_rating: number }[]
}

/** The lines of a side, in the order they stand. */
const LINES: { label: string; positions: string[] }[] = [
  { label: 'Goalkeeper', positions: ['GK'] },
  { label: 'Defence', positions: ['CB', 'LB', 'RB', 'LWB', 'RWB'] },
  { label: 'Midfield', positions: ['CDM', 'CM', 'CAM', 'LM', 'RM'] },
  { label: 'Attack', positions: ['ST', 'CF', 'LW', 'RW'] },
]

interface Fixture {
  id: string
  round: number | null
  kickoff: string | null
  atHome: boolean
  opponent: string
  opponentColour?: string | null
  us: number | null
  them: number | null
  outcome: 'W' | 'D' | 'L' | null
}

interface Standing {
  played: number
  won: number
  drawn: number
  lost: number
  goals_for: number
  goals_against: number
  points: number
}

const WHEN = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

const fmt = (n: number) => n.toLocaleString('en-GB')

/** "DN" from "Da Newbreed FC", "PH" from "Port Harcourt City". */
function initials(name: string) {
  const words = name.trim().split(/\s+/).filter((w) => !/^(fc|afc|united|city)$/i.test(w))
  const source = words.length > 0 ? words : name.trim().split(/\s+/)
  return source.slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('')
}

function ordinal(n: number) {
  const v = n % 100
  if (v >= 11 && v <= 13) return `${n}th`
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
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

/**
 * WHERE HE STANDS AND WHAT IT IS WORTH (chat 42, Ola: the dashboard "looks
 * too simple, plain, just there").
 *
 * The page knew he was 2nd of 20 and said it in the smallest text on the
 * screen, next to the form dots, while eight equal boxes of arithmetic took
 * the top. Second in Gold with three going up is the most interesting thing a
 * manager has, so it leads now, with the one or two gaps that make it mean
 * something.
 *
 * At most two gaps, chosen for where he actually is: chasing promotion, he
 * wants the leader and the club below the line; mid-table, how far the top
 * three are and how close the drop is; in trouble, only how far safety is.
 * Everything else is noise.
 *
 * No promotion out of Elite and no relegation out of Bronze, same as the
 * rollover.
 */
function raceNote(
  position: number | null,
  points: number,
  race: Race | null,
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
        : 'Nothing above this division.'

  // "3 points behind 1st" rather than "3 behind 1st" (chat 42, Ola): without
  // the word it reads like places, which is the one thing it is not.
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
        bits.push(`${pts(points - race.dropPoints)} clear of the drop`)
      }
    }
  }

  return { headline, detail: bits.join(' · ') }
}

/** "in 6h 12m", "in 4m", or "any moment now". */
function countdown(kickoff: string | null, now: number) {
  if (!kickoff) return null
  const left = new Date(kickoff).getTime() - now
  if (!Number.isFinite(left)) return null
  if (left <= 0) return 'any moment now'
  const mins = Math.floor(left / 60000)
  const days = Math.floor(mins / 1440)
  const hours = Math.floor((mins % 1440) / 60)
  const rest = mins % 60
  if (days > 0) return `in ${days}d ${hours}h`
  if (hours > 0) return `in ${hours}h ${rest}m`
  return `in ${rest}m`
}

export default function DashboardPage() {
  const { loading: authLoading, signedIn, signOut } = useManager({
    requireAuth: true,
    // a manager names his club and picks his eleven before he plays (chat 40)
    requireSetup: true,
    requireSquad: true,
  })

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<{
    manager: { username: string; coins: number; cash_balance: number }
    club: {
      id: string
      name: string
      league_tier: string | null
      badge_color: string | null
      selected_tactic: string | null
      selected_formation: string | null
      squad_selected_at: string | null
    }
    league: { name: string } | null
    standing: Standing | null
    position: number | null
    race: Race | null
    /** the shape the ELEVEN makes, which is what the engine reads (chat 42) */
    playingShape: string | null
    squadSize: number
    stadium: Stadium | null
    training?: Training | null
    news: NewsItem[]
    offersWaiting?: number
    friendliesWaiting?: number
    /** things that have HAPPENED to him, kept until he has seen them (057) */
    notifications?: Note[]
    unreadNotifications?: number
    nextMatch: Fixture | null
    form: {
      atHome: boolean
      mine: Tally | null
      theirs: Tally | null
      mineNote: string | null
      theirsNote: string | null
    } | null
    opponent: Opponent | null
    liveMatch: Fixture | null
    recent: Fixture[]
    target: { name: string; rating: number; price: number; star: boolean } | null
  } | null>(null)

  const [showThem, setShowThem] = useState(false)
  const [now, setNow] = useState(Date.now())
  const [building, setBuilding] = useState(false)
  const [buildError, setBuildError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data: session } = await supabase.auth.getSession()
    const token = session.session?.access_token
    if (!token) return

    try {
      const res = await fetch('/api/dashboard', {
        headers: { Authorization: `Bearer ${token}` },
      })
      const body = await res.json()
      if (!body.ok) {
        setError(body.error ?? 'Could not load your club.')
        return
      }
      setData(body)
      setNow(Date.now())
    } catch {
      setError('Could not reach the server. Check your connection.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!authLoading && signedIn) load()
  }, [authLoading, signedIn, load])

  /**
   * Mark notifications read (057). Optimistic, because the alternative is a
   * list that sits there still looking unread while a round trip finishes --
   * and it is only a dot. The reload afterwards is what makes it true.
   */
  const markRead = useCallback(
    async (id?: string) => {
      setData((d) =>
        d
          ? {
              ...d,
              notifications: (d.notifications ?? []).map((n) =>
                !id || n.id === id ? { ...n, unread: false } : n,
              ),
              unreadNotifications: id
                ? Math.max(0, (d.unreadNotifications ?? 0) - 1)
                : 0,
            }
          : d,
      )
      const { data: session } = await supabase.auth.getSession()
      const token = session.session?.access_token
      if (!token) return
      await fetch('/api/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(id ? { id } : {}),
      }).catch(() => {})
    },
    [],
  )

  // the countdown ticks, and a live match appears without a refresh
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 30000)
    const poll = setInterval(() => load(), 60000)
    return () => {
      clearInterval(tick)
      clearInterval(poll)
    }
  }, [load])

  const club = data?.club
  const standing = data?.standing
  const race = (() => {
    const note = raceNote(
      data?.position ?? null,
      standing?.points ?? 0,
      data?.race ?? null,
      club?.league_tier ?? null,
    )
    return note && data?.race ? { ...note, clubs: data.race.clubs } : null
  })()
  const live = data?.liveMatch ?? null
  const next = data?.nextMatch ?? null
  const them = data?.opponent ?? null
  const anyPlayed = (standing?.played ?? 0) > 0
  const news = data?.news ?? []
  const ground = data?.stadium ?? null
  const hub = data?.training ?? null

  async function buildHub() {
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
      const res = await fetch('/api/training', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      })
      const body = await res.json()
      if (!body.ok) {
        setBuildError(body.error ?? 'Could not build your training hub.')
        return
      }
      await load()
    } catch {
      setBuildError('Could not reach the server. Try again.')
    } finally {
      setBuilding(false)
    }
  }

  async function buildGround() {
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
      const res = await fetch('/api/stadium', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      })
      const body = await res.json()
      if (!body.ok) {
        setBuildError(body.error ?? 'Could not build your ground.')
        return
      }
      await load()
    } catch {
      setBuildError('Could not reach the server. Try again.')
    } finally {
      setBuilding(false)
    }
  }
  // oldest first, so the form reads left to right the way a table does
  const form = [...(data?.recent ?? [])].reverse().slice(-5)

  return (
    <main className="ce-page">
      <style>{css}</style>

      <div className="ce-frame">
        {authLoading || loading ? (
          <p className="ce-lede">Loading your club.</p>
        ) : error || !club ? (
          <>
            <h1 className="ce-title">Something is wrong.</h1>
            <p className="ce-lede">{error ?? 'You have not claimed a club yet.'}</p>
          </>
        ) : (
          <>
            <TransferWindow news={news} />

            {/* The rules, written down once (chat 42). Moved above the club
                card (Ola): floating between the card and the record it read as
                a stray line, and a manager looking for it has not scrolled
                yet. */}
            <p className="ce-guide">
              <a href="/guide">How Tactix FM works &rarr;</a>
              {/* offers made and received (chat 42) */}
              {/* a count, so a manager knows before he taps (chat 42) */}
              <a
                className={data?.offersWaiting ? 'ce-offers waiting' : 'ce-offers'}
                href="/offers"
              >
                Offers{data?.offersWaiting ? ` (${data.offersWaiting})` : ''} &rarr;
              </a>
              {/* a game against another manager, for the hours with no
                  fixture -- between rounds, and after the last one on a
                  Sunday while the rollover waits (chat 43) */}
              <a
                className={data?.friendliesWaiting ? 'ce-offers waiting' : 'ce-offers'}
                href="/friendlies"
              >
                Friendlies
                {data?.friendliesWaiting ? ` (${data.friendliesWaiting})` : ''} &rarr;
              </a>
            </p>

            {/* ---- what has happened to him (057) ---------------------- */}
            {(data?.notifications?.length ?? 0) > 0 && (
              <section className="ce-notes">
                <p className="ce-notes-top">
                  <span className="ce-notes-h">
                    Your club
                    {data?.unreadNotifications ? ` (${data.unreadNotifications} new)` : ''}
                  </span>
                  {data?.unreadNotifications ? (
                    <button className="ce-notes-all" onClick={() => void markRead()}>
                      Mark all read
                    </button>
                  ) : null}
                </p>
                <ul>
                  {(data?.notifications ?? []).map((n) => {
                    const inner = (
                      <>
                        <b>{n.title}</b>
                        <span>{n.body}</span>
                      </>
                    )
                    return (
                      <li key={n.id} className={n.unread ? 'unread' : undefined}>
                        {n.href ? (
                          <a href={n.href} onClick={() => void markRead(n.id)}>
                            {inner}
                          </a>
                        ) : (
                          <button onClick={() => void markRead(n.id)}>{inner}</button>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </section>
            )}

            {/* ---- header ---------------------------------------------- */}
            <header
              className="ce-top"
              style={{
                // the club's own colour, used properly rather than as a square
                background: `linear-gradient(135deg, ${club.badge_color ?? '#1F7A4D'}33, transparent 62%)`,
                borderColor: `${club.badge_color ?? '#1F7A4D'}55`,
              }}
            >
              <div className="ce-who">
                <span
                  className="ce-badge"
                  style={{
                    background: club.badge_color ?? '#1F7A4D',
                    boxShadow: `0 0 0 3px ${club.badge_color ?? '#1F7A4D'}33`,
                  }}
                >
                  {club.name.slice(0, 1)}
                </span>
                <span className="ce-names">
                  {/* The division first, and big (chat 42, Ola, the morning he
                      woke up in Silver). It was grey small print under the club
                      name; a manager who has just gone up should see where he
                      is before anything else. */}
                  <p className={`ce-league ${(club.league_tier ?? '').toLowerCase()}`}>
                    {data?.league?.name ?? 'No league'}
                  </p>
                  <h1 className="ce-clubname">{club.name}</h1>
                  <p className="ce-sub">{data?.manager.username}</p>
                </span>
              </div>

              <div className="ce-purse">
                <div className="ce-money">
                  <span className="ce-moneylabel">Coins</span>
                  <strong>{fmt(data?.manager.coins ?? 0)}</strong>
                </div>
                <div className="ce-money soon">
                  <span className="ce-moneylabel">Cash &middot; soon</span>
                  <strong>&#8358;0</strong>
                </div>
              </div>

              {/* FORM, UNDER THE PURSE (chat 42, Ola). It was tried above the
                  coins and spread across the width; both were wrong. The
                  league position that used to sit on the right of this row has
                  gone, because the race card below now opens with it. */}
              <div className="ce-formrow">
                <span className="ce-formlabel">Form</span>
                <span className="ce-form">
                  {form.length > 0 ? (
                    form.map((r) => (
                      <b key={r.id} className={`ce-dot ${r.outcome ?? ''}`} title={`${r.opponent} ${r.us}-${r.them}`}>
                        {r.outcome ?? '?'}
                      </b>
                    ))
                  ) : (
                    <em className="ce-nothing">no matches yet</em>
                  )}
                </span>
              </div>
            </header>

            {club.squad_selected_at === null && (
              <p className="ce-callout">
                You have not picked your squad yet. <a href="/squad/select">Pick it now</a>.
              </p>
            )}

            {/* ---- the race ---------------------------------------------
                Eight equal boxes used to sit here: Wins, Draws, Losses,
                Points, then Played, Scored, Conceded, Squad. Nothing led, and
                three of them said the same thing -- wins plus draws plus
                losses IS played, and points follows from all three. So the
                page read as a form rather than a club (chat 42, Ola).

                The position leads now, with what it is worth beside it, and
                the whole record is one line underneath in the order football
                writes it. Same facts, a tenth of the noise. */}
            {anyPlayed && data?.position && race && (
              <section className="ce-race">
                <div className="ce-racepos">
                  <strong>{ordinal(data.position)}</strong>
                  <span>of {race.clubs}</span>
                </div>
                <div className="ce-racenote">
                  <b>{race.headline}</b>
                  {race.detail && <span>{race.detail}</span>}
                </div>
              </section>
            )}

            {/* ---- record ---------------------------------------------- */}
            <section className="ce-record">
              <div>
                <span>P</span>
                <b>{standing?.played ?? 0}</b>
              </div>
              <div>
                <span>W</span>
                <b>{standing?.won ?? 0}</b>
              </div>
              <div>
                <span>D</span>
                <b>{standing?.drawn ?? 0}</b>
              </div>
              <div>
                <span>L</span>
                <b>{standing?.lost ?? 0}</b>
              </div>
              <div>
                <span>GF</span>
                <b>{standing?.goals_for ?? 0}</b>
              </div>
              <div>
                <span>GA</span>
                <b>{standing?.goals_against ?? 0}</b>
              </div>
              <div className="pts">
                <span>Pts</span>
                <b>{standing?.points ?? 0}</b>
              </div>
            </section>


            {/* Dimmed when the coins are not there (chat 40). It is a call to
                action when you can act on it, and a note of what to save for
                when you cannot -- the brightest thing on the page should not be
                something you are unable to do. */}
            {data?.target && (
              <a
                className={
                  (data?.manager.coins ?? 0) < data.target.price
                    ? 'ce-target outofreach'
                    : 'ce-target'
                }
                href="/market"
              >
                <span className="ce-targetlabel">
                  {data.target.star ? 'Star available' : 'Best available'}
                </span>
                <span className="ce-targetname">
                  {data.target.name} &middot; {data.target.rating}
                </span>
                <span className="ce-targetprice">
                  {data.target.star ? 'from ' : ''}
                  {fmt(data.target.price)}
                  {(data?.manager.coins ?? 0) < data.target.price && (
                    <small>{fmt(data.target.price - (data?.manager.coins ?? 0))} more</small>
                  )}
                </span>
              </a>
            )}

            {/*
              THE SHAPE THE ELEVEN MAKES, not the one in the picker (chat 42).
              The engine reads the men on the pitch, so a manager who set
              4-2-3-1 and fields a flat 4-4-2 was being shown a formation his
              side was not playing -- and six of fourteen managers were in
              exactly that position.
            */}
            <section className="ce-setup">
              <span>{data?.playingShape ?? club.selected_formation ?? '4-4-2'}</span>
              <span>{club.selected_tactic ?? 'balanced'}</span>
              {/* squad size moved here from the old strip (chat 42): it says
                  something about the side he fields, not about the league */}
              <span>{data?.squadSize ?? 0} players</span>
              <a href="/squad">Change</a>
            </section>

            {/*
              ...and say so plainly when the two differ, because being shown
              the right shape is no use if he still thinks he picked it (chat
              42). A manager complained his formation was not working; it was
              not the formation he was playing.
            */}
            {data?.playingShape &&
              club.selected_formation &&
              data.playingShape !== club.selected_formation && (
                <p className="ce-shapewarn">
                  You picked <b>{club.selected_formation}</b> but your eleven makes{' '}
                  <b>{data.playingShape}</b>, and that is what your side plays.{' '}
                  <a href="/squad">Fix the eleven</a>
                </p>
              )}

            {/* ---- the fixture ----------------------------------------- */}
            <h2 className="ce-h2">{live ? 'Playing now' : 'Next match'}</h2>

            {live ? (
              <a className="ce-fixture live" href={`/match/${live.id}`}>
                <div className="ce-vs">
                  <span className={live.atHome ? 'ce-club me' : 'ce-club'}>
                    {live.atHome ? club.name : live.opponent}
                  </span>
                  <span className="ce-live">LIVE</span>
                  <span className={live.atHome ? 'ce-club' : 'ce-club me'}>
                    {live.atHome ? live.opponent : club.name}
                  </span>
                </div>
                <span className="ce-watch">Watch the match</span>
              </a>
            ) : next ? (
              <div className="ce-fixture">
                {/* both clubs with their own colours, and the state stacked
                    between them, with the time on its own row underneath */}
                <div className="ce-vs">
                  <span className="ce-club">
                    <b className="ce-crest" style={{ background: (next.atHome ? club.badge_color : next.opponentColour) ?? '#1F7A4D' }}>
                      {initials(next.atHome ? club.name : next.opponent)}
                    </b>
                    <em className={next.atHome ? 'me' : undefined}>
                      {next.atHome ? club.name : next.opponent}
                    </em>
                  </span>

                  <span className="ce-middle">
                    <span className="ce-versus">vs</span>
                    <span className="ce-tag">Scheduled</span>
                  </span>

                  <span className="ce-club right">
                    <em className={next.atHome ? undefined : 'me'}>
                      {next.atHome ? next.opponent : club.name}
                    </em>
                    <b className="ce-crest" style={{ background: (next.atHome ? next.opponentColour : club.badge_color) ?? '#1F7A4D' }}>
                      {initials(next.atHome ? next.opponent : club.name)}
                    </b>
                  </span>
                </div>
                <div className="ce-when">
                  <span>
                    {next.kickoff ? `${WHEN.format(new Date(next.kickoff))} WAT` : 'Time to be confirmed'}
                  </span>
                  <span className="ce-in">{countdown(next.kickoff, now)}</span>
                </div>
                <span className="ce-round">
                  Round {next.round} &middot; {next.atHome ? 'Home' : 'Away'}
                </span>

                {/*
                  THE TEAM TALK (chat 42). It appears an hour before kick-off
                  and renders nothing the rest of the time, so the card is
                  unchanged until there is something to do.
                */}
                <TeamTalk onGiven={load} />

                {/*
                  The side they are likely to put out (chat 41, from Dare). It
                  sits with the fixture, where the opponent is already named --
                  on the squad page it ran into the manager's own list and the
                  two could not be told apart.
                */}
                {/*
                  The button sits under the OPPONENT, on whichever side of the
                  card he is on (chat 41, Ola): left-aligned it sat under the
                  manager's own crest at home and read as "show MY side".
                */}
                {them && (
                  <div className={next.atHome ? 'ce-them theirs-right' : 'ce-them'}>
                    <button className="ce-plain" onClick={() => setShowThem(!showThem)}>
                      {showThem ? 'Hide their side' : 'Show their side'}
                    </button>
                    {showThem && (
                      <>
                        <p className="ce-themnote">
                          {them.name} play {them.formation}. They can see your side too.
                        </p>
                        {LINES.map((line) => {
                          const men = them.players.filter((p) =>
                            line.positions.includes(p.position),
                          )
                          if (men.length === 0) return null
                          return (
                            <div key={line.label}>
                              <p className="ce-line">{line.label}</p>
                              <ul className="ce-themlist">
                                {men.map((p) => (
                                  <li key={`${p.name}-${p.position}`}>
                                    <span>{p.position}</span>
                                    <span className="ce-themname">{p.name}</span>
                                    <b>{p.overall_rating}</b>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )
                        })}
                      </>
                    )}
                  </div>
                )}

                {/*
                  HOW EACH SIDE DOES WHERE THIS IS BEING PLAYED (chat 43,
                  Ola: "i dont even know that i have not won any away match
                  this season"). Only the half that applies to this fixture:
                  his record where he is playing, theirs where they are. The
                  other two halves are true and not the question.
                */}
                {data?.form?.mine && data.form.theirs && (
                  <div className="ce-split">
                    <p className="ce-line">
                      {data.form.atHome ? 'At home this season' : 'Away this season'}
                    </p>
                    <table>
                      <thead>
                        <tr>
                          <th />
                          <th>P</th>
                          <th>W</th>
                          <th>D</th>
                          <th>L</th>
                          <th>GF</th>
                          <th>GA</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[
                          { who: club?.name ?? 'You', r: data.form.mine, mine: true },
                          { who: next?.opponent ?? 'Them', r: data.form.theirs, mine: false },
                        ].map(({ who, r, mine: isMine }) => (
                          <tr key={who} className={isMine ? 'me' : undefined}>
                            <td className="ce-splitwho">{who}</td>
                            <td>{r.played}</td>
                            <td>{r.won}</td>
                            <td>{r.drawn}</td>
                            <td>{r.lost}</td>
                            <td>{r.scored}</td>
                            <td>{r.conceded}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {(data.form.mineNote || data.form.theirsNote) && (
                      <p className="ce-splitnote">
                        {data.form.mineNote && <span>You: {data.form.mineNote}.</span>}
                        {data.form.theirsNote && (
                          <span>
                            {next?.opponent ?? 'They'}: {data.form.theirsNote}.
                          </span>
                        )}
                      </p>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <p className="ce-lede">No match scheduled.</p>
            )}

            {/*
              REMINDERS (chat 42, moved up chat 43). Still OUTSIDE the fixture
              block: it first went inside the Next match card, where it never
              appeared for a manager whose match was already live or who had
              no fixture to come, and being reminded is a standing setting
              rather than something about one match.

              But it sat below the fold reading "Remind me before kick-off",
              and two managers in fourteen ever turned it on. So it now comes
              straight after the fixture it is talking about, and is handed
              that fixture so it can name it. It still renders nothing when
              there is nothing useful to offer, and nothing at all once a
              manager has said not now.
            */}
            <EnableAlerts
              nextMatch={
                next
                  ? { opponent: next.opponent, atHome: next.atHome, kickoff: next.kickoff }
                  : null
              }
            />

            {/* ---- recent ---------------------------------------------- */}
            <h2 className="ce-h2">Recent results</h2>
            {data && data.recent.length > 0 ? (
              <ul className="ce-results">
                {data.recent.map((r) => (
                  <li key={r.id}>
                    <a href={`/match/${r.id}`}>
                      <span className={`ce-pill ${r.outcome ?? ''}`}>{r.outcome ?? '?'}</span>
                      <span className="ce-where">{r.atHome ? 'H' : 'A'}</span>
                      <span className="ce-opp">{r.opponent}</span>
                      <span className="ce-score">
                        {r.us ?? 0}&ndash;{r.them ?? 0}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="ce-lede">No matches played yet.</p>
            )}

            {/* THE GROUND (chat 40). The first thing coins buy that is not a
                player -- and the reason a manager who likes his squad still
                has something to win for. */}
            {ground && (
              <section className="ce-ground">
                <div className="ce-groundhead">
                  <span className="ce-groundlabel">Your ground</span>
                  <b>Level {ground.level}</b>
                  <span className="ce-groundcap">of {ground.cap} in this division</span>
                </div>

                <div className="ce-bars" aria-hidden="true">
                  {Array.from({ length: 6 }, (_, i) => (
                    <i
                      key={i}
                      className={
                        i < ground.level ? 'built' : i < ground.cap ? 'open' : 'locked'
                      }
                    />
                  ))}
                </div>

                <p className="ce-groundnote">
                  {ground.capped
                    ? 'As big as this division allows. Win promotion to build it further.'
                    : `A bigger ground means a louder crowd, and a harder afternoon for whoever visits.`}
                </p>

                {!ground.capped && ground.nextCost !== null && (
                  <button
                    className="ce-build"
                    onClick={buildGround}
                    disabled={building || !ground.canAfford}
                  >
                    {building
                      ? 'Building'
                      : `Build level ${ground.level + 1} — ${fmt(ground.nextCost)} coins`}
                  </button>
                )}

                {buildError && (
                  <p className="ce-builderror" role="alert">
                    {buildError}
                  </p>
                )}
              </section>
            )}

            {/* THE TRAINING HUB (chat 41). How many players can be on
                training focus; choosing them is on the squad page. */}
            {hub && (
              <section className="ce-ground">
                <div className="ce-groundhead">
                  <span className="ce-groundlabel">Training hub</span>
                  <b>Level {hub.level}</b>
                  <span className="ce-groundcap">
                    {hub.used} of {hub.slots} on focus
                  </span>
                </div>

                <div className="ce-bars" aria-hidden="true">
                  {Array.from({ length: hub.max }, (_, i) => (
                    <i key={i} className={i < hub.level ? 'built' : 'open'} />
                  ))}
                </div>

                <p className="ce-groundnote">
                  Players on training focus grow faster each season, young ones even from
                  the bench, and older ones decline more slowly. Choose them on the squad
                  page.
                </p>

                {!hub.capped && hub.nextCost !== null && (
                  <button
                    className="ce-build"
                    onClick={buildHub}
                    disabled={building || !hub.canAfford}
                  >
                    {building
                      ? 'Building'
                      : `Build level ${hub.level + 1} — ${fmt(hub.nextCost)} coins`}
                  </button>
                )}
              </section>
            )}

            {/* "Around the league" lived here as a list. It is in the ticker
                at the top now (chat 42, Ola), so the page does not say the
                same thing twice. */}

            <button className="ce-signout" onClick={signOut}>
              Sign out
            </button>

            {/* quiet on purpose, but findable (chat 40) */}
            <p className="ce-leaving">
              <a href="/account">Account settings</a>
            </p>
          </>
        )}
      </div>
    </main>
  )
}

/**
 * THE WINDOW, AT THE TOP OF THE CLUB PAGE (chat 42, Ola).
 *
 * Open: how long is left, so a manager knows whether to hurry. Closed: when it
 * next opens, and how long away -- he asked for nothing at all when shut, then
 * chose this instead, because a manager who cannot see a window coming has no
 * reason to come back for it.
 *
 * Worked out here rather than asked of the server: WAT is UTC+1 all year, with
 * no daylight saving, so the browser can do it exactly and for nothing. It
 * must match transfer_window_open() in the database -- if one changes, change
 * both.
 *
 *   Sunday from 09:15, all Monday, all Tuesday
 *   Thursday 18:00 to 22:00
 */
const WINDOWS: [number, number][] = [
  [0 * 1440 + 555, 3 * 1440], // Sun 09:15 -> Wed 00:00
  [4 * 1440 + 1080, 4 * 1440 + 1320], // Thu 18:00 -> 22:00
]
const WEEK = 7 * 1440

function lagosWeekMinute(at = Date.now()): number {
  const l = new Date(at + 60 * 60 * 1000) // WAT = UTC+1
  return l.getUTCDay() * 1440 + l.getUTCHours() * 60 + l.getUTCMinutes()
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function away(minutes: number): string {
  if (minutes < 60) return `${Math.max(1, minutes)}m`
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
  return `${Math.floor(minutes / 1440)}d ${Math.floor((minutes % 1440) / 60)}h`
}

function TransferWindow({ news }: { news: NewsItem[] }) {
  const [now, setNow] = useState(() => Date.now())

  /**
   * THE TAG KEEPS UP WITH THE WORDS (chat 42, Ola: "open now remains and it
   * talks about signings, transfers, results").
   *
   * The tag stood still while everything scrolled past it, so OPEN NOW ended
   * up beside somebody's signing. The ticker takes two turns instead: the
   * window's own line under its own tag, then the league's news under LATEST,
   * then round again. Each turn lasts exactly as long as its words take to
   * cross, so the two can never drift apart.
   */
  const [turn, setTurn] = useState<'window' | 'champions' | 'notice' | 'news'>('window')

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(tick)
  }, [])

  const minute = lagosWeekMinute(now)
  const open = WINDOWS.find(([from, to]) => minute >= from && minute < to)

  // A BANNER, NOT A FOOTNOTE (chat 42, Ola: "too small and does not look like
  // an information... use all the space, bold, colourful, something catchy").
  // It scrolls, so it moves on a page where nothing else does.
  // The league's news rides along with it (chat 42, Ola: "can we add Around
  // the league to it? So we don't have to scroll down to read the news"). The
  // longer the line, the slower it must crawl, or it would fly past.
  // A notice from the game leads the ticker while it lasts (chat 42).
  const headlines = [
    ...news.filter((n) => n.kind === 'notice'),
    ...news.filter((n) => n.kind !== 'notice'),
  ]
    .slice(0, 8)
    .map((n) => n.text.toUpperCase())
  // Ola: bars between the headlines, a colon after the heading.
  const newsLine = headlines.length
    ? 'AROUND THE LEAGUE:  ' + headlines.join('  \u2502  ')
    : ''

  /**
   * A TITLE GETS ITS OWN TURN (chat 42, Ola, on the night his club won the
   * first championship). Champions and promotions are not "latest news" beside
   * a signing: they take the bar to themselves, in gold, under CHAMPIONS.
   */
  const titleNews = news.filter(
    (n) =>
      n.id.startsWith('champions-') || n.id.startsWith('up-') || n.id.startsWith('season-'),
  )

  /**
   * A word from the game itself (chat 42): a new rule, or an apology. Purple,
   * under NOTICE, so it is plainly the game talking rather than the league.
   */
  const noticeNews = news.filter((n) => n.id.startsWith('notice-'))
  const noticeLine = noticeNews.map((n) => n.text.toUpperCase()).join('  \u2502  ')
  const titleLine = titleNews.map((n) => n.text.toUpperCase()).join('  \u2502  ')
  const showTitle = turn === 'champions' && titleLine.length > 0
  const showNotice = turn === 'notice' && noticeLine.length > 0
  const showNews = turn === 'news' && newsLine.length > 0

  const ticker = (line: string) => {
    const seconds = Math.max(12, Math.round(line.length / 7))
    return (
      <span className="ce-wtrack">
        <span
          key={line}
          className="ce-wtext"
          style={{ animationDuration: `${seconds}s` }}
          onAnimationIteration={() => {
            // hand over at the end of a pass, never in the middle of a word
            setTurn((t) => {
              if (t === 'window')
                return titleLine ? 'champions' : noticeLine ? 'notice' : newsLine ? 'news' : 'window'
              if (t === 'champions') return noticeLine ? 'notice' : newsLine ? 'news' : 'window'
              if (t === 'notice') return newsLine ? 'news' : 'window'
              return 'window'
            })
          }}
        >
          {line} &nbsp;&nbsp;
        </span>
      </span>
    )
  }

  // COLOUR MEANS SOMETHING (chat 42, a manager's suggestion): blue while the
  // window is shut, green while it is open, red for the last half hour.
  if (open) {
    const left = open[1] - minute
    const closing = left <= 30
    return (
      <div
        className={
          showTitle
            ? 'ce-window champions'
            : showNotice
              ? 'ce-window notice'
              : showNews
                ? 'ce-window news'
                : closing
                  ? 'ce-window closing'
                  : 'ce-window open'
        }
        role="status"
      >
        <span className="ce-wtag">
          {showTitle
            ? 'CHAMPIONS'
            : showNotice
              ? 'NOTICE'
              : showNews
                ? 'LATEST'
                : closing
                  ? 'LAST CALL'
                  : 'OPEN NOW'}
        </span>
        {ticker(
          showTitle
            ? titleLine
            : showNotice
              ? noticeLine
              : showNews
                ? newsLine
                : closing
                ? `TRANSFER WINDOW SHUTS IN ${away(left)} \u00b7 LAST CHANCE TO BUY AND SELL`
                : `TRANSFER WINDOW IS OPEN \u00b7 ${away(left)} LEFT \u00b7 BUY AND SELL BEFORE IT SHUTS`,
        )}
      </div>
    )
  }

  let soonest = WEEK
  let opensAt = WINDOWS[0][0]
  for (const [from] of WINDOWS) {
    const wait = (from - minute + WEEK) % WEEK
    if (wait < soonest) {
      soonest = wait
      opensAt = from
    }
  }
  const day = DAYS[Math.floor(opensAt / 1440)]
  const hh = String(Math.floor((opensAt % 1440) / 60)).padStart(2, '0')
  const mm = String(opensAt % 60).padStart(2, '0')

  return (
    <div
      className={
        showTitle
          ? 'ce-window champions'
          : showNotice
            ? 'ce-window notice'
            : showNews
              ? 'ce-window news'
              : 'ce-window'
      }
      role="status"
    >
      <span className="ce-wtag">
        {showTitle ? 'CHAMPIONS' : showNotice ? 'NOTICE' : showNews ? 'LATEST' : 'BREAKING'}
      </span>
      {ticker(
        showTitle
          ? titleLine
          : showNotice
            ? noticeLine
            : showNews
              ? newsLine
              : `TRANSFER WINDOW OPENS ${day.toUpperCase()} ${hh}:${mm} \u00b7 ${away(soonest)} TO GO`,
      )}
    </div>
  )
}

const css = `
@import url('https://fonts.googleapis.com/css2?family=Barlow:wght@400;500&family=Barlow+Semi+Condensed:wght@500;600;700&display=swap');

.ce-page {
  --pitch:  #0B1712;
  --raised: #132019;
  --rule:   #26372D;
  --cream:  #EDE7D9;
  --muted:  #869A8D;
  --lamp:   #E9A13B;
  --win:    #2E7D52;
  --loss:   #7A3B2E;

  min-height: 100dvh;
  background: var(--pitch);
  color: var(--cream);
  font-family: 'Barlow', system-ui, sans-serif;
  display: flex;
  justify-content: center;
  padding: 1.25rem 1rem 2rem;
}

.ce-frame { width: 100%; max-width: 32rem; }

.ce-top {
  /* The club gets the whole width and the money sits under it. Sharing a line
     squeezed a long name like "Da Newbreed FC" onto three lines with the
     crest stranded beside it -- and saving that one row was never worth it
     (chat 40, Ola's call). */
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.85rem;
  margin-bottom: 1.25rem;
  padding: 0.9rem 0.95rem;
  border: 1px solid var(--rule);
  border-radius: 6px;
}

/* the form guide, filling what used to be an empty corner (chat 40) */
/* Back under the purse where it belongs (chat 42), but tighter than it was:
   it used to carry 0.9rem above the rule and 0.75rem below, which is most of
   a row of nothing. */
.ce-formrow {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: 0.6rem;
  margin-top: 0.6rem;
  padding-top: 0.55rem;
  border-top: 1px solid var(--rule);
}

.ce-formlabel {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.72rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted);
}

.ce-form { display: flex; gap: 0.3rem; flex: 1; }

.ce-dot {
  width: 1.4rem;
  height: 1.4rem;
  border-radius: 999px;
  display: grid;
  place-items: center;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.78rem;
  background: var(--raised);
  border: 1px solid var(--rule);
  color: var(--muted);
}
.ce-dot.W { background: var(--win); border-color: var(--win); color: #F2FBF5; }
.ce-dot.L { background: var(--loss); border-color: var(--loss); color: #FDEFEA; }
.ce-dot.D { color: var(--cream); }

.ce-nothing { color: var(--muted); font-size: 0.82rem; font-style: normal; }


/* the club's crest on a fixture card */
.ce-crest {
  width: 2.2rem;
  height: 2.2rem;
  border-radius: 8px;
  flex: none;
  display: grid;
  place-items: center;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.85rem;
  color: #0B1712;
}

.ce-middle { display: flex; flex-direction: column; align-items: center; gap: 0.3rem; flex: none; }







.ce-who { display: flex; gap: 0.7rem; align-items: center; min-width: 0; }

.ce-badge {
  width: 2.6rem;
  height: 2.6rem;
  border-radius: 3px;
  flex: none;
  border: 1px solid var(--rule);
}

.ce-clubname {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  /* A long club name broke over three lines on a phone and pushed the crest
     out on its own. It now shrinks to fit the width it has (chat 40). */
  font-size: clamp(1.35rem, 6.4vw, 1.75rem);
  line-height: 1.08;
  margin: 0;
  overflow-wrap: anywhere;
}

.ce-sub { margin: 0.1rem 0 0; font-size: 0.85rem; color: var(--muted); }

.ce-purse { display: flex; gap: 0.5rem; align-items: stretch; }
.ce-purse .ce-money { flex: 1; }

.ce-money {
  background: var(--raised);
  border: 1px solid var(--rule);
  border-radius: 5px;
  padding: 0.4rem 0.6rem;
  text-align: right;
  min-width: 5.6rem;
}

.ce-money strong {
  display: block;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.1rem;
  color: var(--lamp);
}

.ce-money.soon strong { color: var(--muted); }

.ce-moneylabel { font-size: 0.68rem; color: var(--muted); letter-spacing: 0.02em; }

/* said loudly, because a manager can lose a season to it without knowing */
.ce-shapewarn {
  margin: 0 0 0.9rem;
  padding: 0.6rem 0.75rem;
  border: 1px solid rgba(233, 161, 59, 0.45);
  border-left: 3px solid var(--lamp);
  border-radius: 10px;
  background: rgba(233, 161, 59, 0.08);
  font-size: 0.8rem;
  line-height: 1.4;
}

.ce-shapewarn b { color: var(--lamp); }
.ce-shapewarn a { color: var(--lamp); }

/* THE RACE (chat 42). One thing leading, instead of eight tiles of the same
   size with nothing to choose between them. The position is the biggest
   figure on the page because finishing 2nd of 20 with three going up is the
   most interesting fact a manager has. */
.ce-race {
  display: flex;
  align-items: center;
  gap: 0.9rem;
  background: var(--raised);
  border: 1px solid var(--rule);
  border-left: 3px solid var(--lamp);
  border-radius: 3px;
  padding: 0.75rem 0.9rem;
  margin-bottom: 0.6rem;
}

.ce-racepos {
  display: flex;
  align-items: baseline;
  gap: 0.25rem;
  flex: 0 0 auto;
}

.ce-racepos strong {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 2.3rem;
  line-height: 0.9;
  color: var(--lamp);
}

.ce-racepos span { font-size: 0.72rem; color: var(--muted); }

.ce-racenote {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  min-width: 0;
}

.ce-racenote b { font-size: 0.86rem; line-height: 1.2; }
.ce-racenote span { font-size: 0.74rem; color: var(--muted); line-height: 1.3; }

/* The record, written the way a league table writes it: one line, in order,
   no box round each number. */
.ce-record {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 0.2rem;
  padding: 0.55rem 0;
  border-top: 1px solid var(--rule);
  border-bottom: 1px solid var(--rule);
  margin-bottom: 0.6rem;
  text-align: center;
}

.ce-record span { display: block; font-size: 0.64rem; color: var(--muted); letter-spacing: 0.04em; }

.ce-record b {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.2rem;
}

.ce-record .pts b { color: var(--lamp); }

.ce-setup {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 1.5rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.95rem;
}

.ce-setup span {
  background: var(--raised);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0.2rem 0.55rem;
  text-transform: capitalize;
}

.ce-setup a { margin-left: auto; color: var(--lamp); font-size: 0.9rem; }

.ce-h2 {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.05rem;
  color: var(--lamp);
  margin: 0 0 0.6rem;
}

/* who you play next, and the side they will put out (chat 41) */
.ce-them { margin-top: 0.9rem; border-top: 1px solid var(--rule); padding-top: 0.75rem; }
/* the opponent is on the right when you are at home: the button goes with him */
.ce-them.theirs-right > .ce-plain { display: block; margin-left: auto; }
.ce-them.theirs-right > .ce-themnote { text-align: right; }

.ce-plain {
  background: none;
  border: 0;
  padding: 0.2rem 0;
  color: var(--lamp);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  text-decoration: underline;
}
.ce-plain:focus-visible { outline: 2px solid var(--lamp); outline-offset: 2px; }

.ce-themnote {
  margin: 0.6rem 0 0;
  font-size: 0.85rem;
  line-height: 1.5;
  color: var(--muted);
}

.ce-line {
  margin: 0.8rem 0 0.3rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.78rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--muted);
}

/* home and away form for this fixture (chat 43) */
.ce-split { margin: 0.9rem 0 0; }
.ce-split table { width: 100%; border-collapse: collapse; font-size: 0.82rem; }
.ce-split th {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.68rem;
  letter-spacing: 0.08em;
  color: var(--muted);
  text-align: right;
  padding: 0 0 0.25rem;
}
.ce-split th:first-child { text-align: left; }
.ce-split td { text-align: right; padding: 0.3rem 0; border-top: 1px solid var(--rule); }
.ce-split td:first-child { text-align: left; }
.ce-splitwho {
  max-width: 9rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ce-split tr.me td { color: var(--lamp); font-weight: 600; }
.ce-splitnote {
  margin: 0.5rem 0 0;
  font-size: 0.74rem;
  line-height: 1.45;
  color: var(--muted);
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}

.ce-themlist { list-style: none; margin: 0; padding: 0; }
.ce-themlist li {
  display: flex;
  align-items: baseline;
  gap: 0.7rem;
  padding: 0.35rem 0;
  border-bottom: 1px solid var(--rule);
  font-size: 0.9rem;
  color: var(--muted);
}
.ce-themlist li .ce-themname { color: var(--cream); font-weight: 500; }
.ce-themlist li b { margin-left: auto; font-weight: 500; }

.ce-fixture {
  display: block;
  background: var(--raised);
  border: 1px solid var(--rule);
  border-radius: 4px;
  padding: 1rem 0.85rem;
  margin-bottom: 1.75rem;
  text-decoration: none;
  color: var(--cream);
}

.ce-fixture.live { border-color: #C0392B; }

.ce-vs { display: flex; align-items: center; gap: 0.6rem; }

.ce-club {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 0.55rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.05rem;
}
.ce-club.right { justify-content: flex-end; text-align: right; }
.ce-club em {
  font-style: normal;
  min-width: 0;
  flex: 1;
  /* wrap as a centred block: "Da Newbreed FC" used to leave "FC" alone
     against the edge of the card (chat 40) */
  text-align: center;
  line-height: 1.15;
}
.ce-club em.me { color: var(--lamp); }

.ce-club.me { color: var(--lamp); }

.ce-versus {
  color: var(--muted);
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 0.85rem;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.ce-live {
  background: #C0392B;
  color: #fff;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.75rem;
  padding: 0.1rem 0.4rem;
  border-radius: 2px;
}

.ce-when {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-top: 0.8rem;
  font-size: 0.85rem;
  color: var(--muted);
  text-align: center;
}

.ce-tag {
  background: var(--lamp);
  color: #14100A;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.72rem;
  padding: 0.12rem 0.45rem;
  border-radius: 2px;
}

.ce-in { color: var(--lamp); font-weight: 500; }

.ce-round { display: block; text-align: center; margin-top: 0.5rem; font-size: 0.8rem; color: var(--muted); }

.ce-watch { display: block; text-align: center; margin-top: 0.75rem; color: var(--lamp); font-weight: 500; }

/* the ground a manager builds with his coins (chat 40) */
.ce-ground {
  margin: 0 0 1.75rem;
  padding: 0.9rem 0.95rem;
  border: 1px solid var(--rule);
  border-radius: 6px;
}

.ce-groundhead { display: flex; align-items: baseline; gap: 0.5rem; flex-wrap: wrap; }

.ce-groundlabel {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.72rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted);
}

.ce-groundhead b {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.15rem;
  color: var(--lamp);
}

.ce-groundcap { font-size: 0.8rem; color: var(--muted); }

.ce-bars { display: flex; gap: 0.3rem; margin: 0.65rem 0 0.6rem; }

.ce-bars i {
  flex: 1;
  height: 0.4rem;
  border-radius: 2px;
  background: var(--rule);
}
.ce-bars i.built { background: var(--lamp); }
.ce-bars i.open { background: var(--raised); border: 1px solid var(--rule); }
.ce-bars i.locked { background: transparent; border: 1px dashed var(--rule); }

.ce-groundnote { margin: 0; font-size: 0.85rem; line-height: 1.45; color: var(--muted); }

.ce-build {
  width: 100%;
  margin-top: 0.8rem;
  background: var(--lamp);
  color: #14100A;
  border: 0;
  border-radius: 3px;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1rem;
  padding: 0.7rem 1rem;
  cursor: pointer;
}
.ce-build:disabled { opacity: 0.45; cursor: default; }

.ce-builderror {
  margin: 0.6rem 0 0;
  padding: 0.55rem 0.7rem;
  background: var(--raised);
  border-left: 2px solid #D4674A;
  font-size: 0.85rem;
  color: var(--cream);
}

/* what the rest of the league has been doing (chat 40) */
.ce-news { list-style: none; margin: 0 0 1.5rem; padding: 0; }

.ce-news li {
  display: flex;
  gap: 0.6rem;
  align-items: flex-start;
  padding: 0.55rem 0.2rem;
  border-bottom: 1px solid var(--rule);
  font-size: 0.9rem;
  line-height: 1.4;
}
.ce-news li:last-child { border-bottom: 0; }
.ce-news li.mine .ce-newstext { color: var(--cream); }
.ce-news .ce-newstext { color: var(--muted); }

.ce-newskind {
  flex: none;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.68rem;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  padding: 0.16rem 0.4rem;
  border-radius: 3px;
  background: var(--raised);
  border: 1px solid var(--rule);
  color: var(--muted);
  min-width: 4.2rem;
  text-align: center;
}
.ce-newskind.signing { color: var(--lamp); border-color: var(--lamp); }
.ce-newskind.result { color: var(--cream); }
.ce-newskind.retirement { color: var(--muted); }

.ce-results { list-style: none; margin: 0 0 1.5rem; padding: 0; }

.ce-results a {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  padding: 0.55rem 0.2rem;
  border-bottom: 1px solid var(--rule);
  text-decoration: none;
  color: var(--cream);
}

.ce-pill {
  width: 1.5rem;
  height: 1.5rem;
  border-radius: 2px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.85rem;
  background: var(--rule);
  flex: none;
}

.ce-pill.W { background: var(--win); color: #fff; }
.ce-pill.L { background: var(--loss); color: #fff; }
.ce-pill.D { background: var(--rule); color: var(--cream); }

.ce-where { font-size: 0.75rem; color: var(--muted); width: 1rem; }

.ce-opp { flex: 1; font-family: 'Barlow Semi Condensed', system-ui, sans-serif; font-weight: 600; }

.ce-score { font-family: 'Barlow Semi Condensed', system-ui, sans-serif; font-weight: 700; font-size: 1.05rem; }

.ce-lede { font-size: 0.95rem; color: var(--muted); margin: 0 0 1.5rem; }

.ce-title {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 2.4rem;
  margin: 0 0 0.6rem;
}

.ce-callout {
  padding: 0.7rem 0.85rem;
  background: var(--raised);
  border-left: 2px solid var(--lamp);
  margin: 0 0 1.25rem;
  font-size: 0.92rem;
}

.ce-callout a { color: var(--lamp); }

.ce-leaving {
  margin: 1rem 0 0;
  text-align: center;
  font-size: 0.85rem;
}
.ce-leaving a { color: var(--muted); }

/* The transfer window banner (chat 42). Pinned to the top of the screen
   (Ola): it scrolled away with the page, and a manager halfway down his squad
   is exactly the one who needs to know the window is coming. */
.ce-window {
  position: sticky;
  top: 0;
  z-index: 5;
  display: flex;
  align-items: stretch;
  gap: 0;
  margin: 0 0 0.9rem;
  border-radius: 10px;
  overflow: hidden;
  background: linear-gradient(90deg, #12315C, #1D4E8F);
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
}

.ce-window.open { background: linear-gradient(90deg, #14532D, #2E9E5B); }

/* the league's news takes its turn in the same bar */
.ce-window.news { background: linear-gradient(90deg, #14251D, #1F3A2C); }

/* the game speaking for itself: a new rule, or an apology */
.ce-window.notice { background: linear-gradient(90deg, #3B1D6B, #7B3FBF); }

/* a title, and the clubs going up: gold, and it says so */
.ce-window.champions {
  background: linear-gradient(90deg, #6B4A0E, #E9A13B);
}
.ce-window.champions .ce-wtag { color: #14100A; background: rgba(255, 255, 255, 0.45); }
.ce-window.champions .ce-wtext { color: #14100A; }

/* the last half hour */
.ce-window.closing {
  background: linear-gradient(90deg, #7A1F14, #C43A22);
  animation: ce-urgent 2s ease-in-out infinite;
}

@keyframes ce-urgent {
  0%, 100% { filter: brightness(1); }
  50%      { filter: brightness(1.28); }
}

@media (prefers-reduced-motion: reduce) {
  .ce-window.closing { animation: none; }
}

.ce-wtag {
  flex: none;
  display: flex;
  align-items: center;
  padding: 0.5rem 0.7rem;
  background: rgba(0, 0, 0, 0.32);
  color: #FFFFFF;
  font-weight: 700;
  font-size: 0.78rem;
  letter-spacing: 0.08em;
}

.ce-wtrack {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  display: flex;
  align-items: center;
  padding: 0.5rem 0;
}

.ce-wtext {
  display: inline-block;
  white-space: nowrap;
  color: #FFFFFF;
  font-weight: 700;
  font-size: 0.9rem;
  letter-spacing: 0.04em;
  padding-left: 100%;
  animation: ce-crawl 16s linear infinite;
}

@keyframes ce-crawl {
  from { transform: translateX(0); }
  to   { transform: translateX(-100%); }
}

/* a phone that asks for less movement gets the words, standing still */
@media (prefers-reduced-motion: reduce) {
  .ce-wtext { animation: none; padding-left: 0.7rem; }
}

.ce-guide { margin: 0 0 0.85rem; font-size: 0.9rem; }
.ce-guide { display: flex; gap: 1rem; }
.ce-guide a.waiting {
  background: #7A1F14;
  color: #FFFFFF;
  border-radius: 999px;
  padding: 0.1rem 0.6rem;
  font-weight: 700;
}
.ce-guide a { color: var(--lamp); text-decoration: none; font-weight: 500; }
.ce-guide a:hover, .ce-guide a:focus-visible { text-decoration: underline; }

/* what has happened to this club, kept until he has seen it (057) */
.ce-notes { margin: 0 0 1rem; }
.ce-notes-top {
  display: flex; align-items: baseline; justify-content: space-between;
  margin: 0 0 0.4rem; gap: 0.75rem;
}
.ce-notes-h {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700; font-size: 0.95rem; letter-spacing: 0.02em;
  text-transform: uppercase; color: var(--lamp);
}
.ce-notes-all {
  background: none; border: 0; padding: 0; cursor: pointer;
  font-family: inherit; font-size: 0.82rem; color: var(--cream); opacity: 0.6;
  text-decoration: underline;
}
.ce-notes ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.4rem; }
.ce-notes li a, .ce-notes li button {
  display: block; width: 100%; text-align: left; cursor: pointer;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid var(--rule); border-left: 3px solid transparent;
  border-radius: 0.5rem; padding: 0.55rem 0.7rem;
  color: var(--cream); text-decoration: none; font-family: inherit; font-size: 0.9rem;
}
/* the unread mark is the stripe, not a colour on the text: a notification
   must still be legible once it has been read */
.ce-notes li.unread a, .ce-notes li.unread button {
  border-left-color: var(--lamp);
  background: rgba(255, 196, 0, 0.07);
}
.ce-notes li b { display: block; font-weight: 700; font-size: 0.86rem; }
.ce-notes li span { display: block; opacity: 0.8; line-height: 1.35; }

.ce-signout {
  display: block;
  margin: 1.5rem auto 0;
  background: transparent;
  color: var(--muted);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0.55rem 1.25rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.95rem;
  cursor: pointer;
}
.ce-top {
  border: 1px solid var(--rule);
  border-radius: 5px;
  padding: 0.9rem 0.85rem;
}

.ce-badge {
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.4rem;
  color: rgba(255,255,255,0.92);
  border-radius: 6px;
  width: 3rem;
  height: 3rem;
}

.ce-names { min-width: 0; }

.ce-league {
  margin: 0 0 0.1rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.82rem;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--lamp);
}

/* Each division in its own metal (chat 42, Ola: "silver league should be
   written in silver, not gold"). */
.ce-league.bronze   { color: #C4793D; }
.ce-league.silver   { color: #C9CFD6; }
.ce-league.gold     { color: #E9A13B; }
.ce-league.platinum { color: #D9E3EC; }
.ce-league.elite    { color: #9FD8FF; }

/*
  A TIGHTER CARD (chat 42, Ola: "it has too much space, maybe Next match can
  show at a single glance"). Every gap above the fixture trimmed, so the next
  match is on screen without scrolling.
*/
.ce-top { padding: 0.8rem 0.85rem; }
.ce-who { margin-bottom: 0.55rem; }
.ce-clubname { line-height: 1; margin: 0; }
.ce-sub { margin: 0.15rem 0 0; }
.ce-money { padding: 0.55rem 0.7rem; }
.ce-race { padding: 0.6rem 0.8rem; margin-bottom: 0.4rem; }
.ce-record { padding: 0.5rem 0.2rem; }
.ce-setup { margin-bottom: 0.7rem; }
.ce-h2 { margin-top: 0.75rem; }

.ce-tier {
  display: inline-block;
  background: var(--raised);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0 0.35rem;
  margin-right: 0.4rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.7rem;
  color: var(--lamp);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

/* a little depth, so the page is not a flat sheet */
.ce-race, .ce-fixture, .ce-money {
  background: linear-gradient(180deg, #16241C, var(--raised));
  box-shadow: 0 1px 0 rgba(255,255,255,0.03) inset;
}

.ce-racepos strong, .ce-record b { letter-spacing: -0.02em; }

.ce-fixture { border-radius: 5px; }

.ce-results a { border-radius: 3px; }

.ce-results a:hover { background: var(--raised); }

.ce-h2 {
  display: flex;
  align-items: center;
  gap: 0.6rem;
}

.ce-h2::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--rule);
}
.ce-target {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.5rem 0.7rem;
  margin: 0 0 0.6rem;
  background: linear-gradient(180deg, #16241C, var(--raised));
  border: 1px solid var(--rule);
  border-left: 2px solid var(--lamp);
  border-radius: 3px;
  color: var(--cream);
  text-decoration: none;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
}

/* out of reach: still worth knowing about, not worth shouting about */
.ce-target.outofreach {
  background: none;
  border-left-color: var(--rule);
  color: var(--muted);
}
.ce-target.outofreach .ce-targetlabel { color: var(--muted); }
.ce-target.outofreach .ce-targetname { color: var(--muted); }
.ce-target.outofreach .ce-targetprice { color: var(--muted); }

.ce-targetlabel { font-size: 0.7rem; color: var(--lamp); font-weight: 700; }

.ce-targetname { flex: 1; font-weight: 700; font-size: 1rem; }

.ce-targetprice { font-weight: 700; text-align: right; }

.ce-targetprice small { display: block; font-size: 0.7rem; color: var(--muted); font-weight: 600; }

/* ===========================================================================
   POLISH (chat 42)
   A manager said the game looked basic beside a mock-up of the same screens.
   Comparing them, nothing was missing -- the difference was the treatment:
   soft corners, the record in colour, a bolder crest. Last in the sheet so it
   overrides what is above without disturbing it. Colour only, no new layout.
=========================================================================== */
.ce-top { border-radius: 16px; padding: 0.85rem 1rem; }

.ce-badge {
  width: 3rem;
  height: 3rem;
  border-radius: 14px;
  font-size: 1.4rem;
  font-weight: 700;
  border: 0;
  color: #0B1712;
}

/* the record, read at a glance: won green, drawn amber, lost red. Kept from
   the old boxes (chat 42) -- the colours were the one thing about them that
   did any work. */
.ce-record div:nth-child(2) b { color: #4FBF87; }
.ce-record div:nth-child(3) b { color: var(--lamp); }
.ce-record div:nth-child(4) b { color: #D4674A; }

.ce-race {
  border-radius: 14px;
  border-left-width: 4px;
  background: linear-gradient(160deg, #1D2A1E, var(--raised));
}

.ce-record {
  border: 1px solid var(--rule);
  border-radius: 14px;
  padding: 0.55rem 0.3rem;
}

.ce-dot { width: 1.55rem; height: 1.55rem; font-size: 0.82rem; }
.ce-dot.W { background: #2E7D52; border-color: #3E9A68; }
.ce-dot.D { background: #3A2E17; border-color: #6B5320; color: var(--lamp); }
.ce-dot.L { background: #7A3B2E; border-color: #9C4E3D; }

.ce-crest { border-radius: 10px; }
.ce-fixture { border-radius: 16px; }
.ce-results a { border-radius: 10px; }
.ce-ground, .ce-target, .ce-callout { border-radius: 14px; }
.ce-newskind { border-radius: 6px; }
.ce-build { border-radius: 10px; }

/* the shape and the tactic, as chips rather than little grey boxes */
.ce-setup span {
  border-radius: 999px;
  padding: 0.3rem 0.8rem;
  font-size: 0.9rem;
  letter-spacing: 0.01em;
}
.ce-setup span:first-child {
  background: linear-gradient(160deg, #1B3427, var(--raised));
  border-color: #2E7D5255;
  color: var(--cream);
}
.ce-setup span:nth-child(2) {
  background: linear-gradient(160deg, #3A2B12, var(--raised));
  border-color: #E9A13B55;
  color: var(--lamp);
}
.ce-setup a {
  background: var(--raised);
  border: 1px solid var(--rule);
  border-radius: 999px;
  padding: 0.3rem 0.85rem;
  text-decoration: none;
}
`
