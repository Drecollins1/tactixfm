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

  return (
    <main className="fx-page">
      <style>{css}</style>

      <div className="ce-frame">
        <p className="ce-mark">Tactix FM</p>

        {authLoading || loading ? (
          <p className="ce-lede">Loading your fixtures.</p>
        ) : error ? (
          <>
            <h1 className="ce-title">Something is wrong.</h1>
            <p className="ce-lede">{error}</p>
          </>
        ) : fixtures.length === 0 ? (
          <>
            <h1 className="ce-title">No fixtures.</h1>
            <p className="ce-lede">
              Your club has no matches scheduled yet.
            </p>
          </>
        ) : (
          <>
            <h1 className="ce-title">Fixtures</h1>
            <p className="ce-lede">
              {clubName} &middot; {fixtures.length} matches.{' '}
              {/*
                The schedule is Nigerian and says so. A manager reading it on
                a clock that disagrees is told which is which, rather than
                left to find out when his match kicks off an hour early
                (chat 88, Ola's round 37).
              */}
              {fixtures.some((f) => f.kickoff && showsTwoClocks(f.kickoff, zone))
                ? 'Kick-offs are WAT, with your own clock beside them.'
                : 'All times WAT.'}
            </p>

            {/*
              WHEN THE SEASON TURNS (chat 88, Ola).

              It appeared on no screen in the game. A manager could not find
              out when his season ended, and this week the answer moved for
              anyone in Britain -- 22:00 WAT has been 21:00 their time since
              the clocks went back this morning, having been 22:00 a week
              ago. The same line that labels a kick-off labels this.

              The moment comes from the server, which takes it from
              rolloverGate() -- the function /api/rollover actually gates on
              -- so the screen cannot drift from the scheduler.
            */}
            {rolloverAt ? (
              <p className="ce-rollover">
                Season rollover: {kickoffText(rolloverAt, zone, { withDay: true })}
                <small>
                  The new season starts at or after this time, once all matches have
                  been completed.
                </small>
              </p>
            ) : null}

            {/*
              TWO COLUMNS ONCE THERE IS ROOM (chat 85). The rail comes
              FIRST in the markup so a phone, which has no columns, still
              reads next match, then live, then friendlies, then the list --
              the order the page already had. On a desktop CSS order puts
              the rail on the right.
            */}
            <div className="ce-split">
            <div className="ce-rail">
            {/*
              THE NEXT MATCH (chat 85). The one question this page exists to
              answer, answered before anything is scrolled.
            */}
            {next && (
              <div className="ce-next">
                <div className="ce-nexttop">
                  <span className="ce-nextmark">
                    {next.status === 'live' ? 'PLAYING NOW' : 'NEXT MATCH'}
                  </span>
                  <span>
                    Round {next.round} &middot; {next.atHome ? 'home' : 'away'}
                  </span>
                </div>
                <div className="ce-nextbody">
                  <div className="ce-nextwho">
                    <p className="ce-nextopp">{next.opponent}</p>
                    {lastMeeting && (
                      <p className="ce-nextlast">
                        Last time:{' '}
                        {lastMeeting.outcome === 'W'
                          ? 'you won'
                          : lastMeeting.outcome === 'L'
                            ? 'you lost'
                            : 'drew'}{' '}
                        {lastMeeting.us}&ndash;{lastMeeting.them}{' '}
                        {lastMeeting.atHome ? 'at home' : 'away'}
                      </p>
                    )}
                  </div>
                  <div className="ce-nextwhen">
                    {next.status === 'live' ? (
                      <a className="ce-watch" href={`/match/${next.id}`}>
                        Watch &rarr;
                      </a>
                    ) : (
                      <>
                        <p className="ce-nexttime">
                          {next.kickoff ? `${TIME_FORMAT.format(new Date(next.kickoff))} WAT` : '--:--'}
                        </p>
                        {/*
                          The hero figure stays the Nigerian one, big, because
                          that is the fixture's real time. A manager whose own
                          clock reads differently gets it underneath rather
                          than squeezed onto the same line (chat 88).
                        */}
                        {next.kickoff && clocksFor(next.kickoff, zone).localTime ? (
                          <p className="ce-nextlocal">
                            {clocksFor(next.kickoff, zone).localDay
                              ? `${clocksFor(next.kickoff, zone).localDay}, `
                              : ''}
                            {clocksFor(next.kickoff, zone).localTime} your time
                          </p>
                        ) : null}
                        <p className="ce-nextin">
                          {next.kickoff ? timeUntil(next.kickoff, now) : 'To be confirmed'}
                        </p>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/*
              WHAT ELSE IS ON (chat 86). Drawn only when something actually
              is: an empty strip saying "no live matches" is the mistake the
              old league tab made every morning.
            */}
            {liveElsewhere.length > 0 && (
              <section className="ce-livenow">
                <h2 className="ce-liveh">Live in {leagueName ?? 'your league'}</h2>
                <ul>
                  {liveElsewhere.map((m) => (
                    <li key={m.id}>
                      <a href={`/match/${m.id}`}>
                        <span className="ce-livetag">LIVE</span>
                        <span className="ce-livetie">
                          {m.home} {m.homeScore}&ndash;{m.awayScore} {m.away}
                        </span>
                        <span className="ce-livego">Watch &rarr;</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/*
              FRIENDLIES LIVE HERE TOO (chat 44).
              Clearing the dashboard's top row left the inbox as the only way
              to reach them, and an inbox is for things that have happened --
              a manager with nothing in it could answer a challenge but never
              send one. This is where he comes looking for matches, so this
              is where arranging one belongs.
            */}
            <a className="ce-elsewhere" href="/friendlies">
              Friendlies &mdash; arrange a match against another manager &rarr;
            </a>

            </div>{/* end of the rail */}

            <div className="ce-season">

            <div className="ce-tabs" role="tablist">
              {([
                ['all', 'All'],
                ['upcoming', 'Upcoming'],
                ['results', 'Results'],
                ['league', 'League'],
              ] as [Tab, string][]).map(([key, label]) => (
                <button
                  key={key}
                  role="tab"
                  aria-selected={tab === key}
                  className={tab === key ? 'on' : ''}
                  onClick={() => setTab(key)}
                >
                  {label}
                </button>
              ))}
            </div>

            {error && (
              <p className="ce-error" role="alert">
                {error}
              </p>
            )}

            {tab === 'league' ? (
              <section className="ce-today">
                {loadingToday && today === null ? (
                  <p className="ce-lede">Loading the results.</p>
                ) : rounds.length === 0 ? (
                  <p className="ce-lede">No matches have been played yet.</p>
                ) : (
                  <>
                    <h2 className="ce-h2">
                      {leagueName ?? 'Your league'}
                      <span className="ce-count">
                        {(today ?? []).length}{' '}
                        {(today ?? []).length === 1 ? 'match' : 'matches'}
                      </span>
                    </h2>

                    {/*
                      The season only appears once there is more than one to
                      choose between. A picker with a single entry is furniture.
                    */}
                    {seasons.length > 1 && (
                      <label className="ce-roundpick">
                        <span>Season</span>
                        <select
                          value={season ?? ''}
                          disabled={loadingToday}
                          onChange={(e) => void loadToday({ season: e.target.value })}
                        >
                          {seasons.map((s) => (
                            <option key={s.id} value={s.id}>
                              {`Season ${s.number ?? '?'}${s.league ? ` · ${s.league}` : ''}${
                                s.current ? ' · now' : ''
                              }`}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}

                    {/* every round played that season, newest first */}
                    <label className="ce-roundpick">
                      <span>Round</span>
                      <select
                        value={round ?? ''}
                        disabled={loadingToday}
                        onChange={(e) =>
                          void loadToday({
                            season: season ?? undefined,
                            round: Number(e.target.value),
                          })
                        }
                      >
                        {rounds.map((r) => (
                          <option key={r.round} value={r.round}>
                            {`Round ${r.round}${
                              r.played ? ` · ${DAY_FORMAT.format(new Date(r.played))}` : ''
                            }`}
                          </option>
                        ))}
                      </select>
                    </label>
                    {/*
                      Ten rows of time, round, two clubs and a score: there
                      is no room for a second clock on each one. So the
                      column is labelled once, and a manager on another clock
                      is told the difference once (chat 88).
                    */}
                    {(today ?? []).length > 0 ? (
                      <p className="ce-todaynote">
                        Times WAT
                        {(() => {
                          /*
                            Every match in the list, not just the first: a
                            single conversion printed over rows that do not
                            share one would be confidently wrong for some of
                            them. sharedOffsetNote returns null when they
                            disagree, and then the heading says nothing
                            numeric and the rows speak for themselves.
                          */
                          const note = sharedOffsetNote(
                            (today ?? []).map((m) => m.kickoff).filter(Boolean) as string[],
                            zone,
                          )
                          return note ? ` · your clock is ${note}` : ''
                        })()}
                      </p>
                    ) : null}
                    <ul className="ce-todaylist">
                      {(today ?? []).map((m) => (
                        <li key={m.id} className={m.mine ? 'mine' : undefined}>
                          <span className="ce-todaywhen">
                            {m.kickoff ? TIME_FORMAT.format(new Date(m.kickoff)) : ''}
                            <small>R{m.round ?? '?'}</small>
                          </span>
                          <span className="ce-todayside home">{m.home}</span>
                          <span className="ce-todayscore">
                            {/*
                              THE AWARD IS THE RESULT, which is what the score
                              column is for -- the same choice the manager's own
                              fixture row makes. For every ordinary match these
                              are the same two numbers.
                            */}
                            {m.awardedHome ?? m.homeScore}&ndash;{m.awardedAway ?? m.awayScore}
                          </span>
                          <span className="ce-todayside">{m.away}</span>
                          {/*
                            AND WHY (Ola, 10 November: league-wide results
                            should identify awarded and abandoned matches,
                            archived ones included). A 3-0 with no goalscorers
                            behind it is the most confusing thing this policy
                            can show, and it was showing it here: the table
                            marked an F and this list read it as a score.
                          */}
                          {m.forfeit && (
                            <small className="ce-forfeitnote ce-todaynote">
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
                )}
              </section>
            ) : null}

            {tab !== 'league' && days.length === 0 && (
              <p className="ce-lede">
                {tab === 'results'
                  ? 'No matches played yet.'
                  : 'No matches left this season.'}
              </p>
            )}

            {tab !== 'league' && days.map((day) => (
              <section key={day.key}>
                <h2 className="ce-h2">
                  {day.label}
                  <span className="ce-count">
                    {day.games.length} {day.games.length === 1 ? 'match' : 'matches'}
                  </span>
                </h2>
                <ul className="ce-list">
                  {day.games.map((f) => (
                    <li key={f.id} className={f.outcome ? 'played' : ''}>
                      <span className="ce-when">
                        {f.friendly ? (
                          <b className="fr">F</b>
                        ) : (
                          <b>R{f.round}</b>
                        )}
                      </span>

                      <span className="ce-tie">
                        <span className="ce-teams">
                          <b className={f.atHome ? 'mine' : undefined}>
                            {f.atHome ? clubName : f.opponent}
                          </b>
                          <i>v</i>
                          <b className={f.atHome ? undefined : 'mine'}>
                            {f.atHome ? f.opponent : clubName}
                          </b>
                        </span>
                        <small>
                          {f.atHome ? 'Home' : 'Away'}
                          {f.kickoff && ` · ${kickoffText(f.kickoff, zone)}`}
                        </small>
                        {/*
                          WHY THERE IS A SCORE WITH NOTHING BEHIND IT
                          (chat 60). A 3-0 and a W, and no goalscorers on
                          the match page, is the single most confusing
                          thing this policy can put in front of a manager.
                          So the row says it in words, under the clubs,
                          where he is already looking.
                        */}
                        {f.forfeit && (
                          <small className="ce-forfeitnote">
                            {forfeitNote(
                              f.forfeit,
                              f.atHome,
                              f.atHome
                                ? { home: f.us ?? 0, away: f.them ?? 0 }
                                : { home: f.them ?? 0, away: f.us ?? 0 },
                              f.abandonedAt ?? null,
                            )}
                          </small>
                        )}
                      </span>

                      {f.status === 'live' ? (
                        <a className="ce-result" href={`/match/${f.id}`}>
                          <span className="ce-live">LIVE</span>
                        </a>
                      ) : f.outcome ? (
                        <a className="ce-result" href={`/match/${f.id}`}>
                          {/* The row reads home then away, so the score must
                              too. Printing the manager's own goals first read
                              backwards on away days: "Dakar Pillars v Da
                              Newbreed FC, 2-1" beside a W (chat 40). */}
                          {/* THE AWARD IS THE RESULT, so the award is what
                              the row shows. The played score is in the
                              note underneath where it differs. */}
                          {(() => {
                            const u = f.awardedUs ?? f.us
                            const t = f.awardedThem ?? f.them
                            return <>{f.atHome ? u : t}&ndash;{f.atHome ? t : u}</>
                          })()}
                          <span className={`ce-outcome ${f.outcome}`}>
                            {f.outcome}
                          </span>
                        </a>
                      ) : f.status === 'scheduled' &&
                        f.kickoff &&
                        new Date(f.kickoff).getTime() + OVERDUE_MS <= now ? (
                        <button
                          className="ce-play"
                          onClick={() => play(f.id)}
                          disabled={playing !== null}
                          title="This match is overdue. Only needed if the scheduler has stalled."
                        >
                          {playing === f.id ? 'Playing' : 'Play'}
                        </button>
                      ) : (
                        <span className="ce-time">{statusLabel(f)}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}

            </div>{/* end of the season column */}
            </div>{/* end of the split */}
          </>
        )}
      </div>
    </main>
  )
}

const css = `

/*
  OUT OF THE PHONE PANEL (chat 89).

  app/globals.css caps body > main.ce-page at 30rem above 700px on purpose:
  the game sits in a rounded panel of phone width on a dark backdrop. That is
  right for most screens and wrong for a season of fixtures beside a next-match card, and the page
  cannot widen itself out of it -- the cap is on the PARENT, so a max-width
  here loses. At 1280px this page measured 448px wide with a media query that
  looked like it was working.

  Dashboard (tx), Squad (sq), Market (mk) and Offers (of-page) each left the
  panel with a wrapper of their own. This is the fixtures one. Everything inside
  is unchanged: only the root class differs, and the custom properties come
  with it.
*/
.fx-page {
  --pitch:  #0B1712;
  --raised: #132019;
  --rule:   #26372D;
  --cream:  #EDE7D9;
  --muted:  #869A8D;
  --lamp:   #E9A13B;

  min-height: 100dvh;
  background: var(--pitch);
  color: var(--cream);
  font-family: 'Barlow', system-ui, sans-serif;
  display: flex;
  justify-content: center;
  padding: 2rem 1.25rem 3rem;
}

/*
  THE COLUMN COMES OFF ON A DESKTOP (chat 85).

  This page was 30rem wide on a 27-inch monitor, which is what Market,
  Squad and Offers each stopped doing in turn. The cap is still the right
  thing on a phone -- it is where the measure comes from -- so it only
  lifts once there is room, and the two-column layout only above that.
*/
.ce-frame { width: 100%; max-width: 30rem; }

@media (min-width: 60rem) {
  .ce-frame { max-width: 72rem; }
  .ce-split { display: flex; align-items: flex-start; gap: 1.75rem; flex-wrap: wrap; }
  .ce-season { flex: 999 1 34rem; min-width: 0; order: 1; }
  .ce-rail { flex: 1 1 20rem; min-width: 18rem; order: 2; position: sticky; top: 2rem; }
  .ce-title { font-size: 2.6rem; }
}

/* ---- the next match ------------------------------------------------- */

.ce-next {
  border: 1px solid var(--lamp);
  border-radius: 4px;
  background: var(--raised);
  padding: 0.9rem 1rem;
  margin: 0 0 0.9rem;
}

.ce-nexttop {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 0.75rem;
  margin-bottom: 0.65rem;
  font-size: 0.78rem;
  color: var(--muted);
}

.ce-nextmark {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.75rem;
  letter-spacing: 0.08em;
  color: var(--lamp);
}

.ce-nextbody { display: flex; align-items: center; gap: 0.75rem; }

.ce-nextwho { flex: 1; min-width: 0; }

.ce-nextopp {
  margin: 0;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.5rem;
  line-height: 1.1;
}

.ce-nextlast { margin: 0.25rem 0 0; font-size: 0.8rem; color: var(--muted); }

.ce-nextwhen { flex: 0 0 auto; text-align: right; }

.ce-nexttime {
  margin: 0;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.35rem;
  color: var(--lamp);
}

.ce-nextin { margin: 0.1rem 0 0; font-size: 0.78rem; color: var(--muted); }

.ce-watch {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 0 0.9rem;
  border-radius: 3px;
  background: var(--lamp);
  color: var(--pitch);
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  text-decoration: none;
}

/* ---- live elsewhere in the league ----------------------------------- */

.ce-livenow { margin: 0 0 1.1rem; }

.ce-liveh {
  margin: 0 0 0.45rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.8rem;
  letter-spacing: 0.05em;
  color: var(--muted);
}

.ce-livenow ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }

.ce-livenow a {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  min-height: 44px;
  padding: 0.5rem 0.7rem;
  background: var(--raised);
  border-left: 2px solid #C0563E;
  border-radius: 3px;
  color: var(--cream);
  text-decoration: none;
}

.ce-livetie { flex: 1; min-width: 0; font-size: 0.9rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.ce-livego { flex: 0 0 auto; font-size: 0.82rem; color: var(--lamp); }

.ce-livetag {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.7rem;
  letter-spacing: 0.08em;
  color: var(--pitch);
  background: #C0563E;
  padding: 0.15rem 0.4rem;
  border-radius: 2px;
  flex: 0 0 auto;
}

.ce-mark {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  color: var(--muted);
  margin: 0 0 2.5rem;
}

.ce-title {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: clamp(2.2rem, 10vw, 3rem);
  line-height: 1;
  margin: 0 0 0.4rem;
}

/* a standing way through to a related screen (chat 44) */
.ce-elsewhere {
  display: block;
  margin: 0 0 1.25rem;
  padding: 0.7rem 0.85rem;
  border: 1px solid var(--rule);
  border-left: 3px solid var(--lamp);
  border-radius: 0.6rem;
  background: rgba(255, 255, 255, 0.03);
  color: var(--cream);
  text-decoration: none;
  font-size: 0.92rem;
}
.ce-elsewhere:active { background: rgba(233, 161, 59, 0.1); }

.ce-lede { font-size: 0.95rem; color: var(--muted); margin: 0 0 2rem; }

.ce-h2 {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1rem;
  color: var(--lamp);
  margin: 0 0 0.4rem;
  padding-bottom: 0.35rem;
  border-bottom: 1px solid var(--rule);
}

.ce-count {
  font-weight: 500;
  font-size: 0.8rem;
  color: var(--muted);
}

/* All / Upcoming / Results (chat 40) */
.ce-tabs {
  display: flex;
  gap: 0.35rem;
  margin: -1rem 0 1.75rem;
  padding: 0.25rem;
  background: var(--raised);
  border: 1px solid var(--rule);
  border-radius: 999px;
}

.ce-tabs button {
  flex: 1;
  background: transparent;
  border: 0;
  border-radius: 999px;
  /* 44px, the tap target this game holds itself to; padding alone left
     these at 39 (chat 89) */
  min-height: 44px;
  padding: 0.5rem 0.75rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.95rem;
  color: var(--muted);
  cursor: pointer;
}

.ce-tabs button.on { background: var(--cream); color: #14100A; font-weight: 700; }

/* which round you are looking at (chat 43) */
.ce-roundpick {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  margin: 0 0 0.9rem;
}

.ce-roundpick span {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.8rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted);
}

.ce-roundpick select {
  flex: 1;
  min-width: 0;
  background: var(--raised);
  color: var(--cream);
  border: 1px solid var(--rule);
  border-radius: 4px;
  padding: 0.5rem 0.6rem;
  font-family: 'Barlow', system-ui, sans-serif;
  font-size: 0.95rem;
}

.ce-roundpick select:disabled { opacity: 0.55; }

/* the league's results, round by round (chat 42, then 43) */
.ce-rollover {
  margin: -1.25rem 0 2rem; padding: .6rem .75rem;
  border: 1px solid var(--rule); border-radius: .5rem;
  background: var(--raised); font-size: .9rem;
}
.ce-rollover small { display: block; margin-top: .15rem; font-size: .75rem; color: var(--muted); }
.ce-todaynote { margin: 0 0 .5rem; font-size: .75rem; color: var(--muted); }
.ce-nextlocal { margin: .15rem 0 0; font-size: .8rem; opacity: .8; }
.ce-todaylist { list-style: none; margin: 0 0 1.5rem; padding: 0; }

.ce-todaylist li {
  display: flex;
  align-items: center;
  /*
    SO THE NOTE GETS A LINE OF ITS OWN. This is a flex row of four fixed
    things -- time, home, score, away -- and a fifth child would have taken
    its width out of the club names. That is the same mistake the F column
    nearly made in the league table, where an extra column did not widen the
    table and simply packed the others tighter; it is cheaper to avoid it here
    than to measure it afterwards.
  */
  flex-wrap: wrap;
  gap: 0.5rem;
  padding: 0.6rem 0.4rem;
  border-bottom: 1px solid #1C2A22;
  border-radius: 10px;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 0.95rem;
}

.ce-todaylist li.mine {
  background: linear-gradient(90deg, #3A2B1233, var(--raised));
  border-bottom-color: #E9A13B33;
}

.ce-todaywhen {
  flex: none;
  width: 3.1rem;
  color: var(--muted);
  font-size: 0.8rem;
  line-height: 1.1;
}

.ce-todaywhen small { display: block; font-size: 0.7rem; opacity: 0.8; }

.ce-todayside { flex: 1; min-width: 0; font-weight: 600; }
.ce-todayside.home { text-align: right; }

.ce-todayscore {
  flex: none;
  font-weight: 700;
  color: var(--lamp);
  background: var(--raised);
  border-radius: 999px;
  padding: 0.15rem 0.5rem;
}
.ce-tabs button:focus-visible { outline: 2px solid var(--lamp); outline-offset: 2px; }

/* the round and the date, down the left (chat 40) */
.ce-when {
  flex: none;
  width: 2.4rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
}
.ce-when b { font-weight: 700; font-size: 0.9rem; color: var(--lamp); }

/* a friendly instead of a round number: no league, no points, said so */
.ce-when b.fr {
  color: var(--lamp);
  border: 1px solid var(--lamp);
  border-radius: 3px;
  padding: 0 0.25rem;
  font-size: 0.72rem;
}

.ce-tie { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 0.15rem; }

.ce-teams {
  display: flex;
  align-items: baseline;
  gap: 0.4rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 1rem;
  min-width: 0;
}
/*
  A club name is one word as far as wrapping goes (chat 89). Two long
  names on a 390px phone used to break mid-name -- "Da Newbreed FC v
  Kumasi / Warriors" -- which reads as a different club. The row still
  wraps when it must; it now wraps BETWEEN the names.
*/
.ce-teams { flex-wrap: wrap; }
.ce-teams b { font-weight: 600; color: var(--muted); min-width: 0; white-space: nowrap; }
.ce-teams b.mine { color: var(--cream); font-weight: 700; }
.ce-teams i { font-style: normal; font-size: 0.8rem; color: var(--muted); flex: none; }

.ce-tie small { font-size: 0.75rem; color: var(--muted); }

.ce-list { list-style: none; margin: 0 0 2rem; padding: 0; }

.ce-list li {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  padding: 0.65rem 0;
  border-bottom: 1px solid var(--rule);
}

.ce-list li.played { opacity: 0.75; }

.ce-round {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.85rem;
  color: var(--muted);
  width: 1.5rem;
  flex: none;
  text-align: right;
}

.ce-where {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.8rem;
  color: var(--lamp);
  border: 1px solid var(--rule);
  padding: 0.05rem 0.35rem;
  border-radius: 2px;
  flex: none;
}

.ce-opp {
  flex: 1;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.1rem;
}

.ce-time {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.95rem;
  color: var(--muted);
  flex: none;
}

.ce-result {
  color: var(--cream);
  text-decoration: none;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.45rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.05rem;
  flex: none;
  /* the score opens the match: 44px, like everything else you can tap
     (chat 89 -- it was 26, which is a thumb-width miss on a phone) */
  min-height: 44px;
}

.ce-outcome {
  font-size: 0.85rem;
  width: 1.5rem;
  height: 1.5rem;
  display: grid;
  place-items: center;
  border-radius: 4px;
  background: var(--rule);
  color: #F3F7F4;
}

.ce-play {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  background: var(--lamp);
  color: #14100A;
  border: 0;
  border-radius: 2px;
  padding: 0.4rem 0.85rem;
  cursor: pointer;
  flex: none;
}

.ce-play:disabled { opacity: 0.4; cursor: default; }

.ce-play:focus-visible { outline: 2px solid var(--cream); outline-offset: 2px; }

.ce-error {
  margin: -1rem 0 1.5rem;
  padding: 0.7rem 0.85rem;
  background: var(--raised);
  border-left: 2px solid #D4674A;
  font-size: 0.95rem;
  line-height: 1.45;
}

.ce-outcome.W { background: #2E7D52; }
.ce-outcome.D { background: #4A5A50; }
.ce-outcome.L { background: #7A3B2E; }
/* NOT the drawn grey and not a result colour at all: nothing was won,
   drawn or lost in a fixture neither club could field a side for (chat 60) */
.ce-outcome.F { background: #2A2621; color: #9A8F7C; }

/* the line that says why a score has nothing behind it */
.ce-forfeitnote {
  display: block;
  margin-top: 0.2rem;
  color: var(--lamp);
  font-size: 0.8rem;
  line-height: 1.35;
  /* it wraps rather than pushing the score off the row on a phone */
  white-space: normal;
  max-width: 24rem;
}

/*
  the same note in the league results list: a whole line under the tie,
  indented past the time column so it reads as belonging to that fixture
*/
.ce-todaynote {
  /*
    THE BASIS HAS TO PAY FOR THE INDENT. A basis of 100% with a 3.6rem left
    margin is 100% PLUS the margin, because a margin sits outside the basis --
    measured at 375px it pushed the page 32px wider than the screen and gave
    the whole fixtures list a sideways scroll. Taking the indent out of the
    basis is the fix.
  */
  flex: 1 1 calc(100% - 3.6rem);
  min-width: 0;
  margin-top: 0;
  margin-left: 3.6rem;
  max-width: none;
  overflow-wrap: anywhere;
}

a.ce-result:hover .ce-outcome,
a.ce-result:focus-visible .ce-outcome { outline: 1px solid var(--lamp); }

a.ce-result:focus-visible { outline: 2px solid var(--lamp); outline-offset: 3px; }

.ce-live {
  background: #C0392B;
  color: #fff;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.8rem;
  letter-spacing: 0.06em;
  padding: 0.15rem 0.45rem;
  border-radius: 2px;
}

/* ===========================================================================
   POLISH (chat 42)
   Fixtures read as a long grey list. The round is a chip, each match sits on
   its own soft row, the result badge is a round W / D / L, and the next match
   to be played is the one lit up. Colour only: the order (upcoming first,
   then played newest first, Ola's rule from chat 41) is untouched.
=========================================================================== */
.ce-list li {
  padding: 0.65rem 0.55rem;
  border-bottom: 1px solid #1C2A22;
  border-radius: 12px;
}

.ce-list li.played { opacity: 0.68; }

/* the next one to come: the row a manager is looking for */
.ce-list li:not(.played):first-child {
  background: linear-gradient(90deg, #3A2B1233, var(--raised));
  border-bottom-color: #E9A13B33;
}

.ce-when { width: auto; }
.ce-when b {
  display: inline-block;
  min-width: 2.2rem;
  text-align: center;
  font-size: 0.75rem;
  padding: 0.2rem 0.35rem;
  border-radius: 999px;
  background: var(--raised);
  border: 1px solid var(--rule);
  color: var(--muted);
}

.ce-list li:not(.played):first-child .ce-when b {
  border-color: #E9A13B66;
  color: var(--lamp);
}

.ce-outcome { border-radius: 999px; width: 1.6rem; height: 1.6rem; font-weight: 700; }
.ce-outcome.W { background: #2E7D52; }
.ce-outcome.D { background: #3A2E17; color: var(--lamp); }
.ce-outcome.L { background: #7A3B2E; }
.ce-outcome.F { background: #2A2621; color: #9A8F7C; }

.ce-live { border-radius: 999px; padding: 0.2rem 0.55rem; }
.ce-play { border-radius: 999px; padding: 0.4rem 1rem; }
`
