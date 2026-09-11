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
 * back" replays it one moment at a time.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import { supabase } from '../../../lib/supabase'
import { useManager } from '../../../lib/useManager'

const TICK_MS = 5000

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
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)

  const load = useCallback(async () => {
    if (!matchId) return

    try {
      const { data: match, error: matchErr } = await supabase
        .from('matches')
        .select(
          'id, round, match_date, status, home_club_id, away_club_id, home_score, away_score, commentary, match_stats, full_time_at',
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
        .select('id, name')
        .in('id', [match.home_club_id, match.away_club_id])

      const nameOf = new Map((clubs ?? []).map((c) => [c.id, c.name]))

      setHomeId(match.home_club_id)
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

  // tick the clock once a second while something is happening
  useEffect(() => {
    if (!isLive && !awaitingKickoff) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [isLive, awaitingKickoff])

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

  function startReplay() {
    if (timer.current) clearInterval(timer.current)
    setRevealed(0)
    timer.current = setInterval(() => {
      setRevealed((n) => {
        const next = (n ?? 0) + 1
        if (next >= events.length) {
          if (timer.current) clearInterval(timer.current)
          return null // finished: show everything
        }
        return next
      })
    }, TICK_MS)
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

  const latest = isLive && shown.length > 0 ? shown[shown.length - 1] : null

  // Split on the half-time whistle, not on minute 45. First-half stoppage
  // time is played as minutes 46 onward, so splitting by minute number puts
  // those events -- and the whistle itself -- in the wrong half.
  const breakAt = shown.findIndex((e) => e.type === 'half_time')
  const firstHalf = breakAt >= 0 ? shown.slice(0, breakAt + 1) : shown
  const secondHalf = breakAt >= 0 ? shown.slice(breakAt + 1) : []

  const mine = club?.id && homeId ? (club.id === homeId ? 'home' : 'away') : null

  function feed() {
    return (
      <>
        <h2 className="ce-h2">First half</h2>
        <ul className="ce-feed">
          {firstHalf.map((e, i) => (
            <li key={`1-${i}`} className={`t-${e.type}`}>
              <span className="ce-min">{e.minute}&rsquo;</span>
              <span className="ce-text">{e.commentary}</span>
            </li>
          ))}
        </ul>

        {(secondHalf.length > 0 || (!replaying && !isLive)) && (
          <>
            <h2 className="ce-h2">Second half</h2>
            <ul className="ce-feed">
              {secondHalf.map((e, i) => (
                <li key={`2-${i}`} className={`t-${e.type}`}>
                  <span className="ce-min">{e.minute}&rsquo;</span>
                  <span className="ce-text">{e.commentary}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </>
    )
  }

  return (
    <main className="ce-page">
      <style>{css}</style>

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
                </div>

                {latest && <p className="ce-latest">{latest.commentary}</p>}

                {shown.length === 0 ? (
                  <p className="ce-lede">The teams are coming out.</p>
                ) : (
                  feed()
                )}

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
                </div>

                {events.length === 0 ? (
                  <p className="ce-lede">No commentary was recorded.</p>
                ) : (
                  <>
                    {feed()}
                    {replaying && (
                      <p className="ce-lede">
                        {shown.length} of {events.length} moments.
                      </p>
                    )}
                  </>
                )}

                {stats && !replaying && (
                  <>
                    <h2 className="ce-h2">Match stats</h2>
                    <table className="ce-stats">
                      <tbody>
                        {STAT_ROWS.map((row) => (
                          <tr key={row.key}>
                            <td className="num">{stats.home?.[row.key] ?? 0}</td>
                            <th>{row.label}</th>
                            <td className="num">{stats.away?.[row.key] ?? 0}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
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
`
