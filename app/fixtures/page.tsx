'use client'

/**
 * Tactix FM — Fixtures  (/fixtures)
 *
 * The manager's own season, grouped by matchday. Six matches a day Monday to
 * Saturday, two on Sunday, which is a lot to scan as a flat list -- the day
 * headings are what make it readable on a phone.
 *
 * All / Upcoming / Results (chat 40): thirty-eight rows is too many to scan
 * when what you actually want is either "when do I play next" or "how did I
 * do". Each row shows the whole fixture rather than just the opponent, with
 * the manager's own club picked out, and the kickoff time -- which now matters,
 * since matches within a round are spread across the hour.
 *
 * LANDSCAPE (December 2026). The approved Night design: the matches by
 * day in one card that scrolls, and beside it the next match, what else is
 * live, the friendlies and the season so far. Same data, same polling.
 *
 * The Play button is a recovery path, not a feature. Matches kick off on their
 * own; it only appears if one is more than five minutes overdue, which would
 * mean the scheduler had stalled.
 */

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useManager } from '../../lib/useManager'
import { kickoffText, clocksFor, showsTwoClocks, sharedOffsetNote } from '../../lib/matchClock'
import { useDeviceZone } from '../../lib/useDeviceZone'
import { forfeitNote, leagueForfeitNote } from '../../lib/forfeit'

interface Fixture {
  id: string
  round: number | null
  kickoff: string | null
  status: string
  atHome: boolean
  opponent: string
  /** the score PLAYED: nought each for a fixture that never started */
  us: number | null
  them: number | null
  /**
   * The score the fixture was GIVEN, which is not always the one played: a
   * match abandoned at 2-1 is awarded 3-0 (chat 60). Equal to us/them on
   * every ordinary match and on every match played before the policy.
   */
  awardedUs?: number | null
  awardedThem?: number | null
  /** which side could not field a side, if either */
  forfeit?: 'home' | 'away' | 'both' | null
  /** the minute the referee stopped it; null if it never kicked off */
  abandonedAt?: number | null
  /** 'F' for a fixture neither club could play: never a D (chat 60) */
  outcome: 'W' | 'D' | 'L' | 'F' | null
  /** a friendly: no round, no league (054) */
  friendly?: boolean
}

const DAY_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
})

/** A match is only "stuck" if it is well past its kickoff (chat 40). */
const OVERDUE_MS = 5 * 60 * 1000

/**
 * How long until kickoff, in words (chat 40).
 *
 * Drey -- the first manager who was not Ola -- said a played match should show
 * its time, not just "R23". He was right: without it you cannot tell whether
 * you lost at ten in the morning or ten at night. The kickoff now sits under
 * every fixture, played or not.
 *
 * Which left the right-hand side repeating the clock for matches not yet
 * played, so it counts down instead.
 */
function timeUntil(kickoff: string, now: number): string {
  const ms = new Date(kickoff).getTime() - now
  if (ms <= 0) return 'Kicking off'

  const minutes = Math.round(ms / 60000)
  if (minutes < 60) return `in ${minutes}m`

  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `in ${hours}h ${minutes % 60}m`

  const days = Math.floor(hours / 24)
  return `in ${days}d ${hours % 24}h`
}

type Tab = 'all' | 'upcoming' | 'results' | 'league'

/**
 * A match being played elsewhere in the league RIGHT NOW (chat 86).
 *
 * It arrives on /api/fixtures rather than from the browser's own key,
 * because migration 008 took `live` out of the public read policy: the
 * browser cannot see a live match at all, so a strip built there would
 * have shown nothing for ever.
 */
interface LiveNow {
  id: string
  round: number | null
  home: string
  away: string
  homeScore: number
  awayScore: number
  /** the manager's own match, which the fixture list already shows */
  mine: boolean
}

/** While something is live, ask again this often; otherwise the slow one. */
const POLL_LIVE_MS = 30_000
const POLL_IDLE_MS = 60_000

/** One of today's matches somewhere else in the league (chat 42). */
interface LeagueMatch {
  id: string
  round: number | null
  kickoff: string | null
  home: string
  away: string
  /** the score PLAYED: nought each for a fixture nobody turned up to */
  homeScore: number
  awayScore: number
  /**
   * AND WHAT IT WAS GIVEN (Ola, 10 November). Optional, so a cached response
   * from the old route renders exactly as it does today rather than as a
   * row of blanks.
   */
  awardedHome?: number
  awardedAway?: number
  forfeit?: 'home' | 'away' | 'both' | null
  abandonedAt?: number | null
  mine: boolean
}

const TIME_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

/** Group key: the calendar day in Lagos, not in the reader's own zone. */
const DAY_KEY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Lagos',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export default function FixturesPage() {
  const { loading: authLoading, signedIn } = useManager({
    requireAuth: true,
    // a manager names his club and picks his eleven before he plays (chat 40)
    requireSetup: true,
    requireSquad: true,
  })

  /** the manager's own clock, once the page is alive; null on the server (chat 88) */
  const zone = useDeviceZone()
  const [loading, setLoading] = useState(true)
  const [fixtures, setFixtures] = useState<Fixture[]>([])
  /** what else is being played in the league this minute (chat 86) */
  const [live, setLive] = useState<LiveNow[]>([])
  const [clubName, setClubName] = useState('')
  const [rolloverAt, setRolloverAt] = useState<string | null>(null)
  const [now, setNow] = useState<number>(Date.now())
  const [playing, setPlaying] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('all')
  const [error, setError] = useState<string | null>(null)

  /**
   * THE LEAGUE'S RESULTS, ROUND BY ROUND (chat 42, then chat 43).
   *
   * Began as the day's scores, which read "No matches played yet today" every
   * morning and buried everything older (a manager at BARCA KINGS FC: "I can't
   * see the results of matches played yesterday"). He asked for a drop-down of
   * days; rounds are the better unit and the data already has them -- a round
   * is the whole league playing once, where a day is wherever the scheduler
   * happened to fall. Six rounds can land on one day here.
   *
   * Fetched only when the tab is opened: a manager looking at his own fixtures
   * should not pay for it.
   */
  const [leagueName, setLeagueName] = useState<string | null>(null)
  const [today, setToday] = useState<LeagueMatch[] | null>(null)
  const [loadingToday, setLoadingToday] = useState(false)
  const [rounds, setRounds] = useState<{ round: number; played: string }[]>([])
  const [round, setRound] = useState<number | null>(null)
  const [seasons, setSeasons] = useState<
    { id: string; number: number | null; league: string | null; current: boolean }[]
  >([])
  const [season, setSeason] = useState<string | null>(null)

  /**
   * Asking for a season without a round means "that season's latest", which is
   * what you want when you change season; asking for a round keeps the season
   * you are already looking at.
   */
  const loadToday = useCallback(async (want?: { season?: string; round?: number }) => {
    setLoadingToday(true)
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) return
      const query = new URLSearchParams()
      if (want?.season) query.set('season', want.season)
      if (want?.round !== undefined) query.set('round', String(want.round))
      const res = await fetch(
        `/api/league-results${query.size > 0 ? `?${query}` : ''}`,
        { headers: { Authorization: `Bearer ${token}` } },
      )
      const body = await res.json()
      if (!body.ok) {
        setError(body.error ?? 'Could not load the results.')
        return
      }
      setLeagueName(body.league ?? null)
      setSeasons(
        (body.seasons ?? []) as {
          id: string; number: number | null; league: string | null; current: boolean
        }[],
      )
      setSeason(body.season ?? null)
      setRounds((body.rounds ?? []) as { round: number; played: string }[])
      setRound(body.round ?? null)
      setToday((body.matches ?? []) as LeagueMatch[])
    } catch {
      setError('Could not reach the server. Check your connection.')
    } finally {
      setLoadingToday(false)
    }
  }, [])

  useEffect(() => {
    if (tab === 'league' && today === null && !loadingToday) void loadToday()
  }, [tab, today, loadingToday, loadToday])

  const load = useCallback(async () => {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    if (!token) return

    try {
      const res = await fetch('/api/fixtures', {
        headers: { Authorization: `Bearer ${token}` },
      })
      const body = await res.json()

      if (!body.ok) {
        setError(body.error ?? 'Could not load your fixtures.')
        return
      }

      setClubName(body.clubName)
      setFixtures((body.fixtures ?? []) as Fixture[])
      setLive((body.live ?? []) as LiveNow[])
      setRolloverAt((body.rolloverAt as string | null) ?? null)
      if (body.now) setNow(new Date(body.now).getTime())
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
   * KEEPING UP WITHOUT HAMMERING THE SERVER (chat 86, Ola's rule).
   *
   * Thirty seconds while anything in the league is live, sixty when nothing
   * is, and only while the page is actually on screen. Coming back to the
   * tab asks at once rather than waiting out the rest of an interval --
   * which is the moment a manager most wants the truth, having just
   * remembered a match was on.
   *
   * Everything stops when the page is hidden or unmounted. A phone in a
   * pocket asks for nothing.
   */
  useEffect(() => {
    if (authLoading || !signedIn) return

    let timer: ReturnType<typeof setInterval> | null = null

    const stop = () => {
      if (timer !== null) {
        clearInterval(timer)
        timer = null
      }
    }

    const start = () => {
      stop()
      timer = setInterval(() => void load(), live.length > 0 ? POLL_LIVE_MS : POLL_IDLE_MS)
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void load()
        start()
      } else {
        stop()
      }
    }

    if (document.visibilityState === 'visible') start()
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [authLoading, signedIn, load, live.length])

  async function play(matchId: string) {
    setPlaying(matchId)
    setError(null)
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) {
        setError('Your session has expired. Sign in again.')
        return
      }

      const res = await fetch('/api/play', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ matchId }),
      })

      const body = await res.json()
      if (!body.ok) {
        setError(body.error ?? 'Could not play the match.')
        return
      }

      // re-read from the server rather than patching the row by hand
      await load()
    } catch {
      setError('Could not reach the server. Check your connection.')
    } finally {
      setPlaying(null)
    }
  }

  function statusLabel(f: Fixture) {
    if (f.status === 'completed') return 'Result'
    if (!f.kickoff) return 'To be confirmed'
    // the clock is under the fixture now, so this says how long to wait
    return timeUntil(f.kickoff, now)
  }

  /**
   * THE ORDER (chat 41). A season is one week, so by Friday the page opened on
   * Monday's matches and everything that mattered was a long scroll down.
   *
   *   All       what is still to come, soonest first; then what has been
   *             played, most recent first
   *   Upcoming  soonest first
   *   Results   most recent first, going back
   *
   * Dare asked for the last result at the top and it was built that way first.
   * Ola, seeing it: "i expect the next matches to be at the top". His call --
   * six played matches sat above the one about to kick off. What the last
   * match did is a tap away on Results; what is coming decides what you do now.
   *
   * Matches are ordered one by one, but each day's matches stay together
   * anyway: every upcoming match is later than every played one, so a day
   * heading cannot appear twice.
   */
  const when = (f: Fixture) => (f.kickoff ? new Date(f.kickoff).getTime() : 0)

  const played = fixtures.filter((f) => f.status === 'completed').sort((a, b) => when(a) - when(b))
  const toCome = fixtures.filter((f) => f.status !== 'completed').sort((a, b) => when(a) - when(b))

  /**
   * THE NEXT MATCH, AT THE TOP (chat 85).
   *
   * The page answers "when do I play next" and used to make you find it in
   * a list of thirty-eight. It is the soonest match not yet played -- a
   * live one included, because a match in progress IS the next thing that
   * matters, and the card then says so and links straight to it.
   */
  const next = toCome[0] ?? null
  /** the last time these two met, for the line under the opponent */
  const lastMeeting = next
    ? [...played].reverse().find((f) => f.opponent === next.opponent) ?? null
    : null

  /** matches elsewhere in the league; the manager's own is already listed */
  const liveElsewhere = live.filter((m) => !m.mine)

  let shown: Fixture[]
  if (tab === 'results') {
    shown = [...played].reverse()
  } else if (tab === 'upcoming') {
    shown = toCome
  } else {
    shown = [...toCome, ...played.reverse()]
  }

  // group into matchdays, preserving the order chosen just above
  const days: { key: string; label: string; games: Fixture[] }[] = []
  for (const f of shown) {
    if (!f.kickoff) continue
    const d = new Date(f.kickoff)
    const key = DAY_KEY.format(d)
    let bucket = days.find((x) => x.key === key)
    if (!bucket) {
      bucket = { key, label: DAY_FORMAT.format(d), games: [] }
      days.push(bucket)
    }
    bucket.games.push(f)
  }

  /** the season so far, league matches only: a friendly is not a record */
  const record = played.filter((f) => !f.friendly)
  const won = record.filter((f) => f.outcome === 'W').length
  const drawn = record.filter((f) => f.outcome === 'D').length
  const lost = record.filter((f) => f.outcome === 'L').length
  const nextLocal = next?.kickoff ? clocksFor(next.kickoff, zone) : null

  return (
    <main className="txg fx">
      <style>{css}</style>

      {authLoading || loading ? (
        <div className="fx-alone"><p className="txg-dim">Loading your fixtures.</p></div>
      ) : error && fixtures.length === 0 ? (
        <div className="fx-alone txg-card">
          <h1 className="txg-title">Something is wrong.</h1>
          <p className="txg-dim">{error}</p>
        </div>
      ) : fixtures.length === 0 ? (
        <div className="fx-alone txg-card">
          <h1 className="txg-title">No fixtures.</h1>
          <p className="txg-dim">Your club has no matches scheduled yet.</p>
        </div>
      ) : (
        <>
          <header className="txg-head fx-head">
            <div className="fx-headtext">
              <h1 className="txg-title">Fixtures</h1>
              <p className="txg-sub">
                {clubName} · {record.length} of {fixtures.filter((f) => !f.friendly).length} played ·{' '}
                {/* The schedule is Nigerian and says so (chat 88). */}
                {fixtures.some((f) => f.kickoff && showsTwoClocks(f.kickoff, zone))
                  ? 'kick-offs are WAT, with your own clock beside them'
                  : 'all times WAT'}
              </p>
            </div>
            <div className="txg-seg fx-tabs" role="tablist" aria-label="Show">
              {([
                ['all', 'All'],
                ['upcoming', 'Upcoming'],
                ['results', 'Results'],
                ['league', 'League'],
              ] as [Tab, string][]).map(([key, label]) => (
                <button key={key} type="button" role="tab" aria-selected={tab === key}
                  className={tab === key ? 'on' : undefined} onClick={() => setTab(key)}>
                  {label}
                </button>
              ))}
            </div>
          </header>

          <div className="fx-body">
            {/* ------------------------------------------------- the list */}
            <section className="txg-card fx-list" aria-label="Matches">
              {error && <p className="fx-error" role="alert">{error}</p>}

              {tab === 'league' ? (
                loadingToday && today === null ? (
                  <p className="fx-empty">Loading the results.</p>
                ) : rounds.length === 0 ? (
                  <p className="fx-empty">No matches have been played yet.</p>
                ) : (
                  <>
                    <div className="fx-leaguehead">
                      <p className="txg-lab">
                        {leagueName ?? 'Your league'} · {(today ?? []).length}{' '}
                        {(today ?? []).length === 1 ? 'match' : 'matches'}
                      </p>
                      <div className="fx-picks">
                        {/* a picker with a single entry is furniture */}
                        {seasons.length > 1 && (
                          <label className="fx-pick">
                            <span>Season</span>
                            <select value={season ?? ''} disabled={loadingToday}
                              onChange={(e) => void loadToday({ season: e.target.value })}>
                              {seasons.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {`Season ${s.number ?? '?'}${s.league ? ` · ${s.league}` : ''}${s.current ? ' · now' : ''}`}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        {/* every round played that season, newest first */}
                        <label className="fx-pick">
                          <span>Round</span>
                          <select value={round ?? ''} disabled={loadingToday}
                            onChange={(e) => void loadToday({ season: season ?? undefined, round: Number(e.target.value) })}>
                            {rounds.map((r) => (
                              <option key={r.round} value={r.round}>
                                {`Round ${r.round}${r.played ? ` · ${DAY_FORMAT.format(new Date(r.played))}` : ''}`}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    </div>
                    {/* the column is labelled once, and a manager on another
                        clock is told the difference once (chat 88) */}
                    {(today ?? []).length > 0 ? (
                      <p className="fx-note">
                        Times WAT
                        {(() => {
                          const note = sharedOffsetNote(
                            (today ?? []).map((m) => m.kickoff).filter(Boolean) as string[],
                            zone,
                          )
                          return note ? ` · your clock is ${note}` : ''
                        })()}
                      </p>
                    ) : null}
                    <ul className="fx-rows">
                      {(today ?? []).map((m) => (
                        <li key={m.id} className={m.mine ? 'mine' : undefined}>
                          <span className="fx-when">
                            {m.kickoff ? TIME_FORMAT.format(new Date(m.kickoff)) : ''}
                            <small>R{m.round ?? '?'}</small>
                          </span>
                          <span className="fx-side home">{m.home}</span>
                          {/* THE AWARD IS THE RESULT, which is what the score
                              column is for */}
                          <span className="fx-mid">
                            {m.awardedHome ?? m.homeScore}&ndash;{m.awardedAway ?? m.awayScore}
                          </span>
                          <span className="fx-side">{m.away}</span>
                          <span />
                          {/* AND WHY (Ola, 10 November) */}
                          {m.forfeit && (
                            <small className="fx-forfeit">
                              {leagueForfeitNote(
                                m.forfeit,
                                { home: m.homeScore, away: m.awayScore },
                                m.abandonedAt ?? null,
                                m.home,
                                m.away,
                              )}
                            </small>
                          )}
                        </li>
                      ))}
                    </ul>
                  </>
                )
              ) : days.length === 0 ? (
                <p className="fx-empty">
                  {tab === 'results' ? 'No matches played yet.' : 'No matches left this season.'}
                </p>
              ) : (
                days.map((day) => (
                  <section key={day.key} className="fx-day">
                    <div className="fx-dayhead">
                      <p className={`txg-lab${day.games.some((g) => g.status === 'live') ? ' live' : ''}`}>{day.label}</p>
                      <span className="fx-rule" />
                      <span className="fx-count">
                        {day.games.length} {day.games.length === 1 ? 'match' : 'matches'}
                      </span>
                    </div>
                    <ul className="fx-rows">
                      {day.games.map((f) => {
                        const local = f.kickoff ? clocksFor(f.kickoff, zone) : null
                        const home = f.atHome ? clubName : f.opponent
                        const away = f.atHome ? f.opponent : clubName
                        return (
                          <li key={f.id} className={`${f.outcome ? 'played' : ''}${f.status === 'live' ? ' live' : ''}`}>
                            <span className="fx-when">
                              {f.kickoff ? TIME_FORMAT.format(new Date(f.kickoff)) : '--:--'}
                              <small>{f.friendly ? 'Friendly' : `R${f.round}`}</small>
                            </span>
                            <span className={`fx-side home${f.atHome ? ' mine' : ''}`}>{home}</span>
                            {f.outcome || f.status === 'live' ? (
                              <a className="fx-mid" href={`/match/${f.id}`}>
                                {f.outcome ? (() => {
                                  /* The row reads home then away, so the score
                                     must too (chat 40); and THE AWARD IS THE
                                     RESULT, so the award is what it shows. */
                                  const u = f.awardedUs ?? f.us
                                  const t = f.awardedThem ?? f.them
                                  return <>{f.atHome ? u : t}&ndash;{f.atHome ? t : u}</>
                                })() : 'v'}
                              </a>
                            ) : (
                              <span className="fx-mid">v</span>
                            )}
                            <span className={`fx-side${f.atHome ? '' : ' mine'}`}>{away}</span>
                            {f.status === 'live' ? (
                              <a className="fx-live" href={`/match/${f.id}`}>LIVE</a>
                            ) : f.outcome ? (
                              <a className={`txg-res ${f.outcome}`} href={`/match/${f.id}`}
                                aria-label={`Result: ${f.outcome}`}>{f.outcome}</a>
                            ) : f.status === 'scheduled' &&
                              f.kickoff &&
                              new Date(f.kickoff).getTime() + OVERDUE_MS <= now ? (
                              /* a recovery path, not a feature: only if the
                                 scheduler has stalled */
                              <button className="fx-play" onClick={() => play(f.id)} disabled={playing !== null}
                                title="This match is overdue. Only needed if the scheduler has stalled.">
                                {playing === f.id ? 'Playing' : 'Play'}
                              </button>
                            ) : (
                              <span className="fx-status">{statusLabel(f)}</span>
                            )}
                            {/* his own clock, when it reads differently, and
                                why a score has nothing behind it (chat 60) */}
                            {(!f.outcome && local?.localTime) || f.forfeit ? (
                              <small className="fx-forfeit">
                                {!f.outcome && local?.localTime
                                  ? `${local.localDay ? `${local.localDay}, ` : ''}${local.localTime} your time`
                                  : null}
                                {f.forfeit
                                  ? forfeitNote(
                                    f.forfeit,
                                    f.atHome,
                                    f.atHome
                                      ? { home: f.us ?? 0, away: f.them ?? 0 }
                                      : { home: f.them ?? 0, away: f.us ?? 0 },
                                    f.abandonedAt ?? null,
                                  )
                                  : null}
                              </small>
                            ) : null}
                          </li>
                        )
                      })}
                    </ul>
                  </section>
                ))
              )}
            </section>

            {/* ------------------------------------------------ the rail */}
            <aside className="fx-aside">
              {/* THE NEXT MATCH (chat 85): the one question this page
                  exists to answer, answered before anything is scrolled */}
              {next && (
                <section className={`txg-card fx-next${next.status === 'live' ? ' islive' : ''}`} aria-label="Next match">
                  <p className="txg-lab">
                    {next.status === 'live' ? 'Playing now' : 'Next match'} · Round {next.round} · {next.atHome ? 'home' : 'away'}
                  </p>
                  <div className="fx-nextrow">
                    <b className="fx-nextopp">{next.opponent}</b>
                    {next.status !== 'live' ? (
                      <span className="fx-nexttime">
                        {next.kickoff ? `${TIME_FORMAT.format(new Date(next.kickoff))}` : '--:--'}
                        <small>WAT</small>
                      </span>
                    ) : null}
                  </div>
                  {next.status !== 'live' ? (
                    <p className="fx-nextin">
                      {next.kickoff ? timeUntil(next.kickoff, now) : 'To be confirmed'}
                      {nextLocal?.localTime
                        ? ` · ${nextLocal.localDay ? `${nextLocal.localDay}, ` : ''}${nextLocal.localTime} your time`
                        : ''}
                    </p>
                  ) : null}
                  {lastMeeting && (
                    <p className="fx-nextlast">
                      Last time:{' '}
                      {lastMeeting.outcome === 'W' ? 'you won' : lastMeeting.outcome === 'L' ? 'you lost' : 'drew'}{' '}
                      {lastMeeting.us}&ndash;{lastMeeting.them}{' '}
                      {lastMeeting.atHome ? 'at home' : 'away'}
                    </p>
                  )}
                  {next.status === 'live' ? (
                    <a className="txg-btn cta" href={`/match/${next.id}`}>Watch the match</a>
                  ) : null}
                </section>
              )}

              {/* WHAT ELSE IS ON (chat 86): only when something is */}
              {liveElsewhere.length > 0 && (
                <section className="txg-card fx-livenow" aria-label="Live now">
                  <p className="txg-lab live">Live in {leagueName ?? 'your league'}</p>
                  <ul>
                    {liveElsewhere.map((m) => (
                      <li key={m.id}>
                        <a href={`/match/${m.id}`}>
                          <span>{m.home}</span>
                          <b>{m.homeScore}&ndash;{m.awayScore}</b>
                          <span>{m.away}</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* FRIENDLIES LIVE HERE TOO (chat 44): this is where he comes
                  looking for matches */}
              <section className="txg-card fx-friend" aria-label="Friendlies">
                <p className="txg-lab">Friendlies</p>
                <p>Arrange a match against another manager.</p>
                <a href="/friendlies">Challenge a club &rarr;</a>
              </section>

              <section className="txg-card fx-season" aria-label="Season so far">
                <div><span>Won</span><b>{won}</b></div>
                <div><span>Drawn</span><b>{drawn}</b></div>
                <div><span>Lost</span><b>{lost}</b></div>
              </section>

              {/* WHEN THE SEASON TURNS (chat 88), from the same gate the
                  scheduler uses */}
              {rolloverAt ? (
                <p className="fx-rollover">
                  <b>Season rollover: {kickoffText(rolloverAt, zone, { withDay: true })}</b>
                  The new season starts at or after this time, once all matches have
                  been completed.
                </p>
              ) : null}
            </aside>
          </div>
        </>
      )}
    </main>
  )
}

const css = `
/* ==========================================================================
   Fixtures, Night, landscape (December 2026). The matches by day on the
   left, scrolling inside their card; the next match, what else is on, the
   friendlies and the season on the right.
   ========================================================================== */
main.fx { height: 100dvh; display: flex; flex-direction: column; gap: .75rem; }
main.fx .txg-head { margin-bottom: 0; flex: none; }
.fx-headtext { min-width: 0; }
.fx-headtext .txg-sub { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fx-tabs { flex: none; }
.fx-body { flex: 1; min-height: 16rem; display: grid; grid-template-columns: minmax(0, 1fr) minmax(15rem, 20.5rem); gap: .75rem; }

.fx-list { min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: .875rem 1rem; }
.fx-error { margin: 0 0 .75rem; padding: .55rem .75rem; border-radius: .625rem; background: rgba(225, 29, 72, .14); border-left: 3px solid var(--tx-danger); color: #FECDD3; font-size: .875rem; }
.fx-empty { margin: .5rem 0; color: var(--tx-muted); font-size: .9375rem; }
.fx-day { margin-bottom: .875rem; }
.fx-dayhead { display: flex; align-items: center; gap: .625rem; margin: 0 0 .4rem; }
.fx-dayhead .txg-lab.live, .txg-lab.live { color: var(--tx-pink); }
.fx-rule { flex: 1; height: 1px; background: var(--tx-rule); }
.fx-count { font-size: .75rem; color: var(--tx-muted); }

.fx-rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .2rem; }
.fx-rows > li {
  display: grid; grid-template-columns: 3.25rem minmax(0, 1fr) 3.5rem minmax(0, 1fr) 4.75rem;
  align-items: center; gap: .3rem .75rem; padding: .45rem .6rem; border-radius: .625rem;
}
.fx-rows > li:hover { background: var(--tx-panel2); }
.fx-rows > li.live { background: rgba(214, 36, 110, .12); }
.fx-rows > li.mine { background: var(--tx-on); }
.fx-when { display: flex; flex-direction: column; font: 600 .875rem/1.1 var(--tx-body); color: var(--tx-text); }
.fx-when small { font-size: .6875rem; font-weight: 600; color: var(--tx-muted); margin-top: .1rem; }
.fx-side { min-width: 0; font-size: .9375rem; color: #D4D2E6; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fx-side.home { text-align: right; }
.fx-side.mine { color: var(--tx-text); font-weight: 700; }
.fx-mid {
  text-align: center; padding: .4rem 0; border-radius: .4rem; background: var(--tx-sunk);
  font: 700 1rem/1 var(--tx-body); color: var(--tx-text) !important; text-decoration: none;
  font-variant-numeric: tabular-nums;
}
a.fx-mid:hover { background: var(--tx-on); }
.fx-rows .txg-res { justify-self: end; text-decoration: none; }
.fx-live {
  justify-self: end; font: 700 .6875rem/1 var(--tx-cond); letter-spacing: .06em; color: #FFFFFF !important;
  background: #D6246E; padding: .35rem .5rem; border-radius: .3rem; text-decoration: none;
}
.fx-status { justify-self: end; font-size: .78rem; color: var(--tx-muted); text-align: right; }
.fx-play {
  justify-self: end; min-height: 2.25rem; padding: 0 .75rem; border-radius: .5rem; border: 0;
  background: var(--tx-hi); color: #FFFFFF; font: 700 .8125rem var(--tx-body); cursor: pointer;
}
.fx-play:disabled { opacity: .5; }
.fx-forfeit { grid-column: 2 / -1; font-size: .75rem; line-height: 1.35; color: var(--tx-muted); }

.fx-leaguehead { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5rem; margin-bottom: .5rem; }
.fx-picks { display: flex; gap: .5rem; flex-wrap: wrap; }
.fx-pick { display: flex; align-items: center; gap: .4rem; font-size: .8125rem; color: var(--tx-muted); }
.fx-pick select {
  min-height: 2.25rem; padding: 0 .6rem; border-radius: .5rem; border: 1px solid var(--tx-rule);
  background: var(--tx-sunk); color: var(--tx-text); font: 600 .8125rem var(--tx-body);
}
.fx-note { margin: 0 0 .4rem; font-size: .75rem; color: var(--tx-muted); }

/* ------------------------------------------------------------- the rail */
.fx-aside { min-height: 0; overflow-y: auto; overscroll-behavior: contain; display: flex; flex-direction: column; gap: .75rem; }
.fx-aside > .txg-card { display: flex; flex-direction: column; gap: .55rem; flex: none; }
.fx-next.islive { border-color: rgba(214, 36, 110, .6); }
.fx-next.islive .txg-lab { color: var(--tx-pink); }
.fx-nextrow { display: flex; align-items: baseline; justify-content: space-between; gap: .75rem; }
.fx-nextopp { font: 700 1.5rem/1.05 var(--tx-cond); min-width: 0; overflow-wrap: anywhere; }
.fx-nexttime { flex: none; font: 700 1.5rem/1 var(--tx-body); font-variant-numeric: tabular-nums; }
.fx-nexttime small { font-size: .6875rem; color: var(--tx-muted); margin-left: .2rem; }
.fx-nextin { margin: 0; font-size: .875rem; color: var(--tx-accent); font-weight: 600; }
.fx-nextlast { margin: 0; font-size: .8125rem; color: var(--tx-muted); }
.fx-livenow ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .25rem; }
.fx-livenow a {
  display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); gap: .5rem; align-items: center;
  padding: .4rem .5rem; border-radius: .5rem; background: var(--tx-panel2); color: var(--tx-text) !important;
  text-decoration: none; font-size: .8125rem;
}
.fx-livenow a span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fx-livenow a span:first-child { text-align: right; }
.fx-livenow a b { font-variant-numeric: tabular-nums; padding: .15rem .4rem; border-radius: .3rem; background: var(--tx-chip); color: var(--tx-chip-ink); }
.fx-friend p:not(.txg-lab) { margin: 0; font-size: .9375rem; line-height: 1.4; }
.fx-friend a { font-size: .875rem; font-weight: 600; text-decoration: none; }
.fx-season { display: grid !important; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .5rem !important; }
.fx-season span { display: block; font-size: .8125rem; color: var(--tx-muted); }
.fx-season b { font: 600 1.375rem/1.2 var(--tx-body); }
.fx-rollover { margin: 0; padding: 0 .25rem; font-size: .75rem; line-height: 1.45; color: var(--tx-muted); }
.fx-rollover b { display: block; color: var(--tx-text); font-weight: 600; font-size: .8125rem; }

.fx-alone { max-width: 28rem; margin: 3rem auto; display: flex; flex-direction: column; gap: .5rem; }

/* A desktop window narrower than a phone held sideways: one column. */
@media (max-width: 720px) {
  main.fx { height: auto; min-height: 100dvh; }
  .fx-body { grid-template-columns: minmax(0, 1fr); }
  .fx-list, .fx-aside { overflow: visible; }
  .fx-aside { order: -1; }
}
`
