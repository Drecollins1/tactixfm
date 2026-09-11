'use client'

/**
 * Club Empire — Match  (/match/[id])
 *
 * The scoreline, the commentary, and the stats.
 *
 * LIVE (chat 39): the whole match is played at kickoff, but while it is live
 * this page reveals it in real time -- one match minute every 5 seconds,
 * counted from the scheduled kickoff. The score is built only from goals
 * already shown, and the stats stay hidden until full time. Everyone
 * watching sees the same moment, whenever they open the page.
 *
 * A finished match shows its commentary in full straight away. "Watch it
 * back" replays it one moment at a time, at 1x, 2x or 4x speed.
 *
 * From Ola's walkthrough (chat 39):
 *   - every moment is labelled with the club it belongs to, cards are shown
 *     in their colour, and your own club's moments stand out
 *   - a big GOAL banner flashes up (and the phone buzzes) when a goal lands
 *   - the screen is kept awake while a match is live (where the phone allows)
 *   - while live (and in a replay) the page shows a green pitch with 22 dots
 *     and the latest moment, instead of a growing list. The engine does not
 *     track player positions, so the dots are an animation DRIVEN BY THE REAL
 *     EVENTS: shots head for goal, corners go to the flag, goals hit the net,
 *     and both teams shift with the ball in between. After a goal, everyone
 *     resets to the centre for the restart.
 *   - "Sound on" plays a crowd roar for every goal (phones only allow sound
 *     after a tap on the page, hence the button)
 *   - shots, corners, offsides, fouls and cards are counted from the events
 *     themselves, so the stats always match the commentary (the engine's own
 *     counts put offsides into the other team's corners)
 *   - at full time: both clubs' league positions, and the coins you earned
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import { supabase } from '../../../lib/supabase'
import { useManager } from '../../../lib/useManager'

const TICK_MS = 5000

const SPEEDS = [1, 2, 4]

/** Real milliseconds per match minute while live. Matches lib/playMatch.ts. */
const MS_PER_MINUTE = 5000

/** While waiting for a due match to be kicked off, re-check this often. */
const RECHECK_MS = 15000

const GOAL_TYPES = ['goal', 'own_goal', 'penalty_goal']

interface MatchEvent {
  minute: number
  type: string
  team: 'home' | 'away' | null
  player: string | null
  commentary: string
}

interface SideStats {
  offsides: number
  shots: number
  shotsOnTarget: number
  possession: number
  fouls: number
  yellowCards: number
  redCards: number
  corners: number
}

const KICKOFF_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

const STAT_ROWS: { key: keyof SideStats; label: string }[] = [
  { key: 'possession', label: 'Possession %' },
  { key: 'shots', label: 'Shots' },
  { key: 'shotsOnTarget', label: 'On target' },
  { key: 'corners', label: 'Corners' },
  { key: 'offsides', label: 'Offsides' },
  { key: 'fouls', label: 'Fouls' },
  { key: 'yellowCards', label: 'Yellow cards' },
  { key: 'redCards', label: 'Red cards' },
]

export default function MatchPage() {
  const params = useParams<{ id: string }>()
  const matchId = params?.id
  const { loading: authLoading, signedIn, club } = useManager({ requireAuth: true })

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [homeName, setHomeName] = useState('')
  const [awayName, setAwayName] = useState('')
  const [homeId, setHomeId] = useState<string | null>(null)
  const [awayId, setAwayId] = useState<string | null>(null)
  const [homeKit, setHomeKit] = useState('#1F7A4D')
  const [awayKit, setAwayKit] = useState('#EDE7D9')
  const [showAll, setShowAll] = useState(false)
  const [leagueId, setLeagueId] = useState<string | null>(null)
  const [places, setPlaces] = useState<Record<string, { pos: number; pts: number }>>({})
  const [sound, setSound] = useState(false)
  const audio = useRef<AudioContext | null>(null)
  const [homeScore, setHomeScore] = useState<number | null>(null)
  const [awayScore, setAwayScore] = useState<number | null>(null)
  const [status, setStatus] = useState('')
  const [round, setRound] = useState<number | null>(null)
  const [kickoff, setKickoff] = useState<string | null>(null)
  const [fullTimeAt, setFullTimeAt] = useState<string | null>(null)
  const [events, setEvents] = useState<MatchEvent[]>([])
  const [stats, setStats] = useState<{ home: SideStats; away: SideStats } | null>(null)

  const [now, setNow] = useState<number>(Date.now())

  // replay of a finished match: how many events are on screen, null = all
  const [revealed, setRevealed] = useState<number | null>(null)
  const [speed, setSpeed] = useState(1)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)

  // when the replay last revealed a moment (drives the pitch in a replay)
  const [revealAt, setRevealAt] = useState(0)
  useEffect(() => {
    setRevealAt(Date.now())
  }, [revealed])

  // the GOAL banner
  const [banner, setBanner] = useState<MatchEvent | null>(null)
  const goalsSeen = useRef<number | null>(null)

  const load = useCallback(async () => {
    if (!matchId) return

    try {
      const { data: match, error: matchErr } = await supabase
        .from('matches')
        .select(
          'id, round, match_date, status, home_club_id, away_club_id, home_score, away_score, commentary, match_stats, full_time_at, league_id',
        )
        .eq('id', matchId)
        .maybeSingle()

      if (matchErr) {
        setError(`Could not load the match: ${matchErr.message}`)
        return
      }

      if (!match) {
        setError('That match does not exist.')
        return
      }

      const { data: clubs } = await supabase
        .from('clubs')
        .select('id, name, home_kit_color, away_kit_color')
        .in('id', [match.home_club_id, match.away_club_id])

      const nameOf = new Map((clubs ?? []).map((c) => [c.id, c.name]))
      const homeClub = (clubs ?? []).find((c) => c.id === match.home_club_id)
      const awayClub = (clubs ?? []).find((c) => c.id === match.away_club_id)
      setHomeKit(homeClub?.home_kit_color ?? '#1F7A4D')
      setAwayKit(awayClub?.away_kit_color ?? '#EDE7D9')

      setHomeId(match.home_club_id)
      setAwayId(match.away_club_id)
      setLeagueId(match.league_id ?? null)
      setHomeName(nameOf.get(match.home_club_id) ?? 'Unknown club')
      setAwayName(nameOf.get(match.away_club_id) ?? 'Unknown club')
      setHomeScore(match.home_score)
      setAwayScore(match.away_score)
      setStatus(match.status)
      setRound(match.round)
      setKickoff(match.match_date)
      setFullTimeAt(match.full_time_at ?? null)
      setEvents((match.commentary ?? []) as MatchEvent[])
      setStats((match.match_stats ?? null) as { home: SideStats; away: SideStats } | null)
      setNow(Date.now())
    } catch {
      setError('Could not reach the server. Check your connection.')
    } finally {
      setLoading(false)
    }
  }, [matchId])

  useEffect(() => {
    if (!authLoading && signedIn) load()
  }, [authLoading, signedIn, load])

  // both clubs' league positions, worked out the same way as the table page
  const loadPlaces = useCallback(async (lid: string) => {
    const { data: rows } = await supabase
      .from('league_clubs')
      .select('club_id, played, points, goals_for, goals_against')
      .eq('league_id', lid)
    if (!rows || rows.length === 0) return
    const { data: named } = await supabase
      .from('clubs')
      .select('id, name')
      .in('id', rows.map((r) => r.club_id))
    const nameOf = new Map((named ?? []).map((c) => [c.id, c.name]))
    const sorted = [...rows].sort((x, y) => {
      if ((y.points ?? 0) !== (x.points ?? 0)) return (y.points ?? 0) - (x.points ?? 0)
      const xg = (x.goals_for ?? 0) - (x.goals_against ?? 0)
      const yg = (y.goals_for ?? 0) - (y.goals_against ?? 0)
      if (yg !== xg) return yg - xg
      if ((y.goals_for ?? 0) !== (x.goals_for ?? 0)) return (y.goals_for ?? 0) - (x.goals_for ?? 0)
      return (nameOf.get(x.club_id) ?? '').localeCompare(nameOf.get(y.club_id) ?? '')
    })
    const out: Record<string, { pos: number; pts: number }> = {}
    sorted.forEach((r, i) => {
      out[r.club_id] = { pos: i + 1, pts: r.points ?? 0 }
    })
    setPlaces(out)
  }, [])

  // ---- where are we in the match? ---------------------------------------
  const kickoffMs = kickoff ? new Date(kickoff).getTime() : NaN
  const fullTimeMs = fullTimeAt ? new Date(fullTimeAt).getTime() : NaN

  const isLive = status === 'live' && Number.isFinite(fullTimeMs) && now < fullTimeMs
  const isOver =
    status === 'completed' ||
    (status === 'live' && (!Number.isFinite(fullTimeMs) || now >= fullTimeMs))
  const awaitingKickoff =
    (status === 'scheduled' || status === 'in_progress') &&
    Number.isFinite(kickoffMs) &&
    kickoffMs <= now

  // at full time the scheduler adds the points within a minute; look again then
  useEffect(() => {
    if (status !== 'live' || !Number.isFinite(fullTimeMs)) return
    const wait = Math.max(fullTimeMs - Date.now(), 0) + 65000
    const t = setTimeout(() => load(), wait)
    return () => clearTimeout(t)
  }, [status, fullTimeMs, load])

  useEffect(() => {
    if (status === 'completed' && leagueId) loadPlaces(leagueId)
  }, [status, leagueId, loadPlaces])

  // tick the clock once a second while something is happening
  useEffect(() => {
    if (!isLive && !awaitingKickoff && revealed === null) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [isLive, awaitingKickoff, revealed])

  // a due match that has not been kicked off yet: check again shortly
  useEffect(() => {
    if (!awaitingKickoff) return
    const t = setInterval(() => load(), RECHECK_MS)
    return () => clearInterval(t)
  }, [awaitingKickoff, load])

  // clean up the replay timer if the page goes away mid-replay
  useEffect(() => {
    return () => {
      if (timer.current) clearInterval(timer.current)
    }
  }, [])

  function runReplay(from: number, pace: number) {
    if (timer.current) clearInterval(timer.current)
    setRevealed(from)
    timer.current = setInterval(() => {
      setRevealed((n) => {
        const next = (n ?? 0) + 1
        if (next >= events.length) {
          if (timer.current) clearInterval(timer.current)
          return null // finished: show everything
        }
        return next
      })
    }, TICK_MS / pace)
  }

  function toggleSound() {
    if (!sound) {
      // created inside the tap, which is what phones require before playing sound
      const Ctx =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (Ctx) {
        if (!audio.current) audio.current = new Ctx()
        audio.current.resume().catch(() => {})
      }
    }
    setSound((v) => !v)
  }

  function startReplay() {
    goalsSeen.current = 0
    runReplay(0, speed)
  }

  function changeSpeed(next: number) {
    setSpeed(next)
    // keep going from where the replay has got to, at the new pace
    if (revealed !== null) runReplay(revealed, next)
  }

  function stopReplay() {
    if (timer.current) clearInterval(timer.current)
    setRevealed(null)
  }

  const liveMinute = Number.isFinite(kickoffMs)
    ? Math.max(0, Math.floor((now - kickoffMs) / MS_PER_MINUTE))
    : 0

  const replaying = isOver && revealed !== null

  const shown = isLive
    ? events.filter((e) => Number(e.minute) <= liveMinute)
    : replaying
      ? events.slice(0, revealed ?? 0)
      : events

  // a running score while live or replaying; the stored score once it is over
  const countGoals = (side: 'home' | 'away') =>
    shown.filter((e) => GOAL_TYPES.includes(e.type) && e.team === side).length

  const showHome = isLive || replaying ? countGoals('home') : homeScore ?? 0
  const showAway = isLive || replaying ? countGoals('away') : awayScore ?? 0

  const latest = (isLive || replaying) && shown.length > 0 ? shown[shown.length - 1] : null

  // the last few moments, newest first. The engine records everything in the
  // same match minute together (a goal, then a foul), so showing only the
  // last one could hide a goal.
  const recent = isLive || replaying ? shown.slice(-3).reverse() : []

  // the pitch timeline: the moment on screen, and the one coming next
  const nextEvent = isLive || replaying ? events[shown.length] ?? null : null
  const prevAt = replaying
    ? revealAt
    : latest && Number.isFinite(kickoffMs)
      ? kickoffMs + Number(latest.minute) * MS_PER_MINUTE
      : now
  const nextAt = replaying
    ? revealAt + TICK_MS / speed
    : nextEvent && Number.isFinite(kickoffMs)
      ? kickoffMs + Number(nextEvent.minute) * MS_PER_MINUTE
      : prevAt

  // ---- GOAL banner: when a new goal is revealed, live or in a replay -------
  const goalEvents = shown.filter((e) => GOAL_TYPES.includes(e.type))
  const goalCount = goalEvents.length
  const lastGoal = goalCount > 0 ? goalEvents[goalCount - 1] : null
  const animating = isLive || replaying

  useEffect(() => {
    if (!animating) {
      goalsSeen.current = null
      return
    }
    // the first reading after opening the page is a baseline, not a new goal
    if (goalsSeen.current === null) {
      goalsSeen.current = goalCount
      return
    }
    if (goalCount > goalsSeen.current && lastGoal) {
      setBanner(lastGoal)
      if (sound && audio.current) roar(audio.current)
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate([200, 100, 200])
      }
      const t = setTimeout(() => setBanner(null), 3500)
      goalsSeen.current = goalCount
      return () => clearTimeout(t)
    }
    goalsSeen.current = goalCount
  }, [animating, goalCount, lastGoal, sound])

  // ---- keep the screen awake while the match is live ----------------------
  useEffect(() => {
    if (!isLive) return
    type Lock = { release: () => Promise<void> }
    const nav = navigator as Navigator & {
      wakeLock?: { request: (kind: 'screen') => Promise<Lock> }
    }
    if (!nav.wakeLock) return

    let lock: Lock | null = null
    let cancelled = false

    const grab = () => {
      nav.wakeLock
        ?.request('screen')
        .then((l) => {
          if (cancelled) l.release().catch(() => {})
          else lock = l
        })
        .catch(() => {})
    }

    // phones drop the lock when the page is hidden; take it again on return
    const onVisible = () => {
      if (document.visibilityState === 'visible') grab()
    }

    grab()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
      lock?.release().catch(() => {})
    }
  }, [isLive])

  /** Some engine lines start with their own minute ("12' — ..."); the page already shows it. */
  const say = (e: MatchEvent) => e.commentary.replace(/^\s*\d+'\s*[—–-]\s*/, '')

  const clubOf = (e: MatchEvent) =>
    e.team === 'home' ? homeName : e.team === 'away' ? awayName : null

  // Split on the half-time whistle, not on minute 45. First-half stoppage
  // time is played as minutes 46 onward, so splitting by minute number puts
  // those events -- and the whistle itself -- in the wrong half.
  const breakAt = shown.findIndex((e) => e.type === 'half_time')
  const firstHalf = breakAt >= 0 ? shown.slice(0, breakAt + 1) : shown
  const secondHalf = breakAt >= 0 ? shown.slice(breakAt + 1) : []

  const mine = club?.id && homeId ? (club.id === homeId ? 'home' : 'away') : null

  // stats counted from the events, so they always match the commentary
  function tally(side: 'home' | 'away'): SideStats {
    const mineEv = events.filter((e) => e.team === side)
    const count = (types: string[]) => mineEv.filter((e) => types.includes(e.type)).length
    return {
      possession: stats?.[side]?.possession ?? 50,
      shots: count(['goal', 'penalty_goal', 'shot_saved', 'shot_missed', 'shot_blocked', 'penalty_missed']),
      shotsOnTarget: count(['goal', 'penalty_goal', 'shot_saved']),
      corners: count(['corner']),
      offsides: count(['offside']),
      fouls: count(['foul']),
      yellowCards: count(['yellow_card']),
      redCards: count(['red_card']),
    }
  }
  const homeTally = tally('home')
  const awayTally = tally('away')

  // what the manager's own club earned from this result
  const myScore = mine === 'home' ? homeScore : mine === 'away' ? awayScore : null
  const theirScore = mine === 'home' ? awayScore : mine === 'away' ? homeScore : null
  const earned =
    myScore === null || theirScore === null
      ? null
      : myScore > theirScore
        ? 1500
        : myScore === theirScore
          ? 500
          : 0

  function item(e: MatchEvent, key: string) {
    const club = clubOf(e)
    const ours = mine !== null && e.team === mine
    return (
      <li key={key} className={`t-${e.type}${ours ? ' ours' : ''}`}>
        <span className="ce-min">{e.minute}&rsquo;</span>
        <span className="ce-text">
          {(e.type === 'yellow_card' || e.type === 'red_card') && (
            <span className={e.type === 'red_card' ? 'ce-card red' : 'ce-card yellow'} />
          )}
          {club && <span className={ours ? 'ce-club ours' : 'ce-club'}>{club}</span>}
          {say(e)}
        </span>
      </li>
    )
  }

  function feed() {
    return (
      <>
        <h2 className="ce-h2">First half</h2>
        <ul className="ce-feed">
          {firstHalf.map((e, i) => item(e, `1-${i}`))}
        </ul>

        {(secondHalf.length > 0 || (!replaying && !isLive)) && (
          <>
            <h2 className="ce-h2">Second half</h2>
            <ul className="ce-feed">
              {secondHalf.map((e, i) => item(e, `2-${i}`))}
            </ul>
          </>
        )}
      </>
    )
  }

  return (
    <main className="ce-page">
      <style>{css}</style>

      {banner && (
        <div className="ce-goal" role="status" aria-live="assertive">
          <strong>GOAL!</strong>
          <span>
            {banner.player ? `${banner.player} · ` : ''}
            {clubOf(banner) ?? ''}
          </span>
        </div>
      )}

      <div className="ce-frame">
        <p className="ce-mark">Club Empire</p>

        {authLoading || loading ? (
          <p className="ce-lede">Loading the match.</p>
        ) : error ? (
          <>
            <h1 className="ce-title">Something is wrong.</h1>
            <p className="ce-lede">{error}</p>
          </>
        ) : (
          <>
            <p className="ce-meta">
              Round {round} &middot;{' '}
              {kickoff ? `${KICKOFF_FORMAT.format(new Date(kickoff))} WAT` : 'Date to be confirmed'}
            </p>

            <div className="ce-score">
              <span className={mine === 'home' ? 'ce-side mine' : 'ce-side'}>
                {homeName}
              </span>
              <span className="ce-nums">
                {isLive || isOver ? (
                  <>
                    {showHome}
                    <em>&ndash;</em>
                    {showAway}
                  </>
                ) : (
                  <em className="ce-vs">v</em>
                )}
              </span>
              <span className={mine === 'away' ? 'ce-side mine' : 'ce-side'}>
                {awayName}
              </span>
            </div>

            {isLive ? (
              <>
                <div className="ce-livebar">
                  <span className="ce-livetag">LIVE</span>
                  <span>{liveMinute}&rsquo;</span>
                  <button className={sound ? 'ce-sound on' : 'ce-sound'} onClick={toggleSound}>
                    {sound ? 'Sound on' : 'Sound off'}
                  </button>
                </div>

                <Pitch
                  prev={latest}
                  next={nextEvent}
                  prevAt={prevAt}
                  nextAt={nextAt}
                  now={now}
                  homeColor={homeKit}
                  awayColor={awayKit}
                />

                {recent.length > 0 && <ul className="ce-feed ce-recent">{recent.map((e, i) => item(e, `r-${i}`))}</ul>}

                {shown.length === 0 && <p className="ce-lede">The teams are coming out.</p>}

                {shown.length > 0 && (
                  <button className="ce-ghost ce-all" onClick={() => setShowAll((v) => !v)}>
                    {showAll ? 'Hide commentary' : 'Show all commentary'}
                  </button>
                )}

                {showAll && feed()}

                <p className="ce-lede">
                  Stats appear at full time.
                </p>
              </>
            ) : isOver ? (
              <>
                <div className="ce-controls">
                  {replaying ? (
                    <button className="ce-ghost" onClick={stopReplay}>
                      Skip to the end
                    </button>
                  ) : (
                    <button className="ce-ghost" onClick={startReplay}>
                      Watch it back
                    </button>
                  )}
                  {SPEEDS.map((x) => (
                    <button
                      key={x}
                      className={speed === x ? 'ce-speed on' : 'ce-speed'}
                      onClick={() => changeSpeed(x)}
                      aria-pressed={speed === x}
                    >
                      {x}&times;
                    </button>
                  ))}
                </div>

                {!replaying && (
                  <div className="ce-after">
                    {status === 'completed' && homeId && awayId && places[homeId] && places[awayId] ? (
                      <div className="ce-places">
                        {[
                          { id: homeId, name: homeName },
                          { id: awayId, name: awayName },
                        ].map((c) => (
                          <div key={c.id} className={club?.id === c.id ? 'ce-place ours' : 'ce-place'}>
                            <span className="ce-place-name">{c.name}</span>
                            <b>{ordinal(places[c.id].pos)}</b>
                            <span className="ce-place-pts">{places[c.id].pts} pts</span>
                          </div>
                        ))}
                      </div>
                    ) : status === 'live' ? (
                      <p className="ce-note">Updating the league table&hellip;</p>
                    ) : null}
                    {earned !== null && (
                      <p className={earned > 0 ? 'ce-earned' : 'ce-note'}>
                        {earned > 0 ? `+${earned.toLocaleString('en-GB')} coins earned` : 'No coins for a loss.'}
                      </p>
                    )}
                  </div>
                )}

                {replaying && (
                  <>
                    <Pitch
                      prev={latest}
                      next={nextEvent}
                      prevAt={prevAt}
                      nextAt={nextAt}
                      now={now}
                      homeColor={homeKit}
                      awayColor={awayKit}
                    />
                    {recent.length > 0 && (
                      <ul className="ce-feed ce-recent">{recent.map((e, i) => item(e, `r-${i}`))}</ul>
                    )}
                    <p className="ce-lede">
                      {shown.length} of {events.length} moments.
                    </p>
                  </>
                )}

                {events.length > 0 && !replaying && (
                  <>
                    <h2 className="ce-h2">Match stats</h2>
                    <table className="ce-stats">
                      <tbody>
                        {STAT_ROWS.map((row) => (
                          <tr key={row.key}>
                            <td className="num">{homeTally[row.key]}</td>
                            <th>{row.label}</th>
                            <td className="num">{awayTally[row.key]}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </>
                )}

                {!replaying && events.length > 0 && (
                  <>
                    <button className="ce-ghost ce-all" onClick={() => setShowAll((v) => !v)}>
                      {showAll ? 'Hide commentary' : 'Commentary'}
                    </button>
                    {showAll && feed()}
                  </>
                )}
              </>
            ) : awaitingKickoff ? (
              <p className="ce-lede">Kicking off. This page will update by itself.</p>
            ) : (
              <p className="ce-lede">This match has not been played yet.</p>
            )}

            <p className="ce-note">
              <a href="/fixtures">Back to fixtures</a>
            </p>
          </>
        )}
      </div>
    </main>
  )
}

// ---------------------------------------------------------------- helpers

function ordinal(n: number) {
  const v = n % 100
  if (v >= 11 && v <= 13) return `${n}th`
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
}

/**
 * A crowd roar, made on the phone itself (no sound file to download):
 * shaped noise that swells and fades over about three seconds.
 */
function roar(ctx: AudioContext) {
  const seconds = 3.2
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1

  const noise = ctx.createBufferSource()
  noise.buffer = buffer

  const band = ctx.createBiquadFilter()
  band.type = 'bandpass'
  band.frequency.value = 900
  band.Q.value = 0.6

  const low = ctx.createBiquadFilter()
  low.type = 'lowpass'
  low.frequency.value = 2400

  const gain = ctx.createGain()
  const t = ctx.currentTime
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(0.9, t + 0.35)
  gain.gain.setValueAtTime(0.9, t + 1.4)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds)

  noise.connect(band).connect(low).connect(gain).connect(ctx.destination)
  noise.start(t)
  noise.stop(t + seconds)
}

// ---------------------------------------------------------------- the pitch

interface PitchProps {
  prev: MatchEvent | null
  next: MatchEvent | null
  prevAt: number
  nextAt: number
  now: number
  homeColor: string
  awayColor: string
}

const W = 680
const H = 440
const MID_X = W / 2
const MID_Y = H / 2

/** 4-4-2 for the home side, attacking right. The away side is the mirror. */
const SHAPE: [number, number][] = [
  [40, 220],
  [130, 70], [130, 170], [130, 270], [130, 370],
  [255, 70], [255, 170], [255, 270], [255, 370],
  [360, 170], [360, 270],
]

/** Small seeded random, so the same moment always lands in the same spot. */
function seeded(seed: number) {
  let t = seed >>> 0
  return () => {
    t += 0x6d2b79f5
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r)
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

function keyOf(e: MatchEvent) {
  let h = 7
  const k = `${e.minute}|${e.type}|${e.player ?? ''}|${e.team ?? ''}`
  for (let i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) >>> 0
  return h
}

const clampN = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** Where on the pitch a moment happens. Home attacks to the right. */
function spot(e: MatchEvent | null): [number, number] {
  if (!e || e.team === null) return [MID_X, MID_Y]
  const rnd = seeded(keyOf(e))
  const right = e.team === 'home'
  const y = MID_Y + (rnd() - 0.5) * 160
  switch (e.type) {
    case 'goal':
    case 'own_goal':
    case 'penalty_goal':
      return [right ? W - 14 : 14, MID_Y + (rnd() - 0.5) * 30]
    case 'shot_saved':
    case 'shot_missed':
    case 'shot_blocked':
    case 'penalty_missed':
      return [right ? W - 85 : 85, y]
    case 'corner':
      return [right ? W - 12 : 12, rnd() < 0.5 ? 12 : H - 12]
    case 'offside':
      return [right ? W - 170 : 170, y]
    case 'attack':
      // build-up play in the other team's half
      return [right ? W - 230 : 230, y]
    case 'tackle':
      // the team that won the ball, in its own half
      return [right ? 200 : W - 200, y]
    case 'foul':
    case 'yellow_card':
    case 'red_card':
      // the team given the foul or card was defending, deep in its own half
      return [right ? 200 : W - 200, y]
    default:
      return [MID_X, MID_Y]
  }
}

/**
 * The ball follows the real events: it holds where the last moment happened,
 * builds up through midfield, and arrives at the next moment's spot just as
 * that moment appears on screen.
 */
function Pitch({ prev, next, prevAt, nextAt, now, homeColor, awayColor }: PitchProps) {
  const a = spot(prev)
  let ball: [number, number] = a

  const scored =
    prev !== null && ['goal', 'own_goal', 'penalty_goal'].includes(prev.type)
  let restart = false

  if (next && nextAt > prevAt) {
    const b = spot(next)
    const t = clampN((now - prevAt) / (nextAt - prevAt), 0, 1)
    const r = seeded(keyOf(next) + 17)
    const dir = next.team === 'home' ? 1 : next.team === 'away' ? -1 : 0
    const m: [number, number] = [MID_X + dir * 70, MID_Y + (r() - 0.5) * 200]
    if (scored && t >= 0.2 && t < 0.5) {
      // after a goal: everyone back to the centre for the restart
      ball = [MID_X, MID_Y]
      restart = true
    } else if (t < 0.2) ball = a
    else if (t < 0.6) {
      const from: [number, number] = scored ? [MID_X, MID_Y] : a
      const k = scored ? (t - 0.5) / 0.1 : (t - 0.2) / 0.4
      ball = [lerp(from[0], m[0], clampN(k, 0, 1)), lerp(from[1], m[1], clampN(k, 0, 1))]
    } else ball = [lerp(m[0], b[0], (t - 0.6) / 0.4), lerp(m[1], b[1], (t - 0.6) / 0.4)]
  }

  // a little life in the ball and the players, steady within each 1.6s step
  const wob = seeded(Math.floor(now / 1600))
  if (!restart) {
    ball = [
      clampN(ball[0] + (wob() - 0.5) * 16, 10, W - 10),
      clampN(ball[1] + (wob() - 0.5) * 16, 10, H - 10),
    ]
  }

  // both teams shift with the ball, keeping their shape (none at a restart)
  const shift = restart ? 0 : (ball[0] - MID_X) * 0.35

  function team(home: boolean) {
    return SHAPE.map(([x, y], i) => {
      const keeper = i === 0
      const bx = home ? x : W - x
      const jx = restart ? 0 : (wob() - 0.5) * 18
      const jy = restart ? 0 : (wob() - 0.5) * 18
      const px = clampN(bx + (keeper ? shift * 0.15 : shift) + jx, 16, W - 16)
      const py = clampN(y + (restart ? 0 : (ball[1] - MID_Y) * (keeper ? 0.2 : 0.25)) + jy, 16, H - 16)
      return (
        <g
          key={`${home ? 'h' : 'a'}${i}`}
          style={{ transform: `translate(${px}px, ${py}px)`, transition: 'transform 1.4s ease-in-out' }}
        >
          <circle r="11" fill={home ? homeColor : awayColor} stroke="#0B1712" strokeWidth="2.5" />
        </g>
      )
    })
  }

  return (
    <svg className="ce-pitch" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="The match, drawn from the live commentary">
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
      {team(true)}
      {team(false)}
      <g style={{ transform: `translate(${ball[0]}px, ${ball[1]}px)`, transition: 'transform 1s ease-in-out' }}>
        <circle r="7" fill="#FFFFFF" stroke="#0B1712" strokeWidth="2" />
      </g>
    </svg>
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

  min-height: 100dvh;
  background: var(--pitch);
  color: var(--cream);
  font-family: 'Barlow', system-ui, sans-serif;
  display: flex;
  justify-content: center;
  padding: 2rem 1.25rem 3rem;
}

.ce-frame { width: 100%; max-width: 30rem; }

.ce-mark {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  color: var(--muted);
  margin: 0 0 2rem;
}

.ce-meta {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.9rem;
  color: var(--muted);
  margin: 0 0 0.75rem;
}

.ce-score {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding-bottom: 1.25rem;
  border-bottom: 1px solid var(--rule);
  margin-bottom: 1.25rem;
}

.ce-side {
  flex: 1;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.3rem;
  line-height: 1.1;
}

.ce-side:last-child { text-align: right; }

.ce-side.mine { color: var(--lamp); }

.ce-nums {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 2.4rem;
  line-height: 1;
  flex: none;
  display: flex;
  align-items: center;
  gap: 0.3rem;
}

.ce-nums em { font-style: normal; color: var(--muted); }

.ce-vs { font-size: 1.4rem; }

.ce-controls { margin-bottom: 1.75rem; }

.ce-ghost {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1rem;
  background: transparent;
  color: var(--lamp);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0.55rem 1rem;
  cursor: pointer;
}

.ce-ghost:focus-visible { outline: 2px solid var(--lamp); outline-offset: 2px; }

.ce-h2 {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1rem;
  color: var(--lamp);
  margin: 0 0 0.5rem;
  padding-bottom: 0.35rem;
  border-bottom: 1px solid var(--rule);
}

.ce-feed { list-style: none; margin: 0 0 2rem; padding: 0; }

.ce-feed li {
  display: flex;
  gap: 0.75rem;
  padding: 0.6rem 0;
  border-bottom: 1px solid var(--rule);
  line-height: 1.5;
}

.ce-min {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  color: var(--muted);
  width: 2.2rem;
  flex: none;
}

.ce-text { flex: 1; font-size: 0.95rem; }

.ce-feed li.t-goal,
.ce-feed li.t-own_goal,
.ce-feed li.t-penalty_goal { background: var(--raised); }

.ce-feed li.t-goal .ce-min,
.ce-feed li.t-own_goal .ce-min,
.ce-feed li.t-penalty_goal .ce-min { color: var(--lamp); }

.ce-feed li.t-goal .ce-text,
.ce-feed li.t-own_goal .ce-text,
.ce-feed li.t-penalty_goal .ce-text { font-weight: 500; }

.ce-feed li.t-kickoff .ce-text,
.ce-feed li.t-half_time .ce-text,
.ce-feed li.t-full_time .ce-text { color: var(--muted); }

.ce-stats { width: 100%; border-collapse: collapse; margin-bottom: 2rem; }

.ce-stats td, .ce-stats th {
  padding: 0.5rem 0.3rem;
  border-bottom: 1px solid var(--rule);
}

.ce-stats th {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.9rem;
  color: var(--muted);
  text-align: center;
}

.ce-stats .num {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.2rem;
  width: 3rem;
}

.ce-stats td.num:first-child { text-align: left; }
.ce-stats td.num:last-child { text-align: right; }

.ce-lede { font-size: 0.95rem; color: var(--muted); margin: 0 0 1.5rem; }

.ce-note { margin: 1rem 0 0; font-size: 0.9rem; }

.ce-note a { color: var(--lamp); }
.ce-livebar {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  margin-bottom: 1rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.1rem;
}

.ce-livetag {
  background: #C0392B;
  color: #fff;
  font-size: 0.8rem;
  letter-spacing: 0.06em;
  padding: 0.15rem 0.45rem;
  border-radius: 2px;
}

.ce-latest {
  background: var(--raised);
  border-left: 2px solid var(--lamp);
  padding: 0.7rem 0.85rem;
  margin: 0 0 1.75rem;
  font-size: 0.95rem;
  line-height: 1.5;
}
.ce-controls { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }

.ce-speed {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  background: transparent;
  color: var(--muted);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0.5rem 0.7rem;
  cursor: pointer;
}

.ce-speed.on { color: var(--lamp); border-color: var(--lamp); }

.ce-club {
  display: inline-block;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.75rem;
  color: var(--muted);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0 0.35rem;
  margin-right: 0.45rem;
  vertical-align: 0.1em;
}

.ce-club.ours { color: var(--lamp); border-color: var(--lamp); }

.ce-feed li.ours { border-left: 2px solid var(--lamp); padding-left: 0.5rem; }

.ce-card {
  display: inline-block;
  width: 0.6rem;
  height: 0.85rem;
  border-radius: 1px;
  margin-right: 0.45rem;
  vertical-align: -0.05em;
}

.ce-card.yellow { background: #F2C12E; }
.ce-card.red { background: #D93A2B; }

@keyframes ce-goal-in {
  0% { transform: translate(-50%, -50%) scale(0.6); opacity: 0; }
  15% { transform: translate(-50%, -50%) scale(1.08); opacity: 1; }
  25% { transform: translate(-50%, -50%) scale(1); }
  85% { opacity: 1; }
  100% { opacity: 0; }
}

@keyframes ce-goal-pulse {
  0%, 100% { background: #1E8E4E; }
  50% { background: #2DBE6C; }
}

.ce-goal {
  position: fixed;
  left: 50%;
  top: 40%;
  z-index: 50;
  transform: translate(-50%, -50%);
  min-width: 16rem;
  max-width: 90vw;
  text-align: center;
  padding: 1.25rem 1.5rem;
  border-radius: 4px;
  background: #1E8E4E;
  color: #fff;
  box-shadow: 0 0 0 4px rgba(46, 190, 108, 0.35);
  animation: ce-goal-in 3.5s ease-out forwards, ce-goal-pulse 0.5s ease-in-out 6;
  pointer-events: none;
}

.ce-goal strong {
  display: block;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 3rem;
  letter-spacing: 0.04em;
  line-height: 1;
}

.ce-goal span { display: block; margin-top: 0.4rem; font-size: 1rem; }

@media (prefers-reduced-motion: reduce) {
  .ce-goal { animation: none; }
}
.ce-pitch {
  display: block;
  width: 100%;
  height: auto;
  border-radius: 4px;
  margin: 0 0 1rem;
}

.ce-all { margin: 0 0 1.25rem; }
.ce-recent { margin: 0 0 1rem; }

.ce-recent li:first-child { background: var(--raised); }
.ce-sound {
  margin-left: auto;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.85rem;
  background: transparent;
  color: var(--muted);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0.3rem 0.6rem;
  cursor: pointer;
}

.ce-sound.on { color: var(--lamp); border-color: var(--lamp); }

.ce-after { margin: 0 0 1.5rem; }

.ce-places { display: flex; flex-direction: column; gap: 0.35rem; margin: 0 0 0.75rem; }

.ce-place {
  display: flex;
  align-items: baseline;
  gap: 0.6rem;
  padding: 0.5rem 0.6rem;
  border: 1px solid var(--rule);
  border-radius: 2px;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
}

.ce-place.ours { border-color: var(--lamp); }

.ce-place-name { flex: 1; font-weight: 700; }

.ce-place b { font-size: 1.2rem; }

.ce-place-pts { color: var(--muted); font-weight: 600; min-width: 3.5rem; text-align: right; }

.ce-earned {
  margin: 0;
  padding: 0.6rem 0.8rem;
  background: var(--raised);
  border-left: 2px solid #2E7D52;
  font-weight: 500;
}
`
