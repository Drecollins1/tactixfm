'use client'

/**
 * Club Empire — Match  (/match/[id])
 *
 * The scoreline, the commentary, and the stats.
 *
 * A finished match shows its commentary in full straight away -- someone
 * opening a result from three days ago wants to read it, not sit through it.
 * "Watch it back" replays the same events one at a time, five seconds apart,
 * which is the pace the live ticker will use.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import { supabase } from '../../../lib/supabase'
import { useManager } from '../../../lib/useManager'

const TICK_MS = 5000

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
  const [events, setEvents] = useState<MatchEvent[]>([])
  const [stats, setStats] = useState<{ home: SideStats; away: SideStats } | null>(null)

  // how many events are on screen. null means "all of them".
  const [revealed, setRevealed] = useState<number | null>(null)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)

  const load = useCallback(async () => {
    if (!matchId) return

    try {
      const { data: match, error: matchErr } = await supabase
        .from('matches')
        .select(
          'id, round, match_date, status, home_club_id, away_club_id, home_score, away_score, commentary, match_stats',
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
      setEvents((match.commentary ?? []) as MatchEvent[])
      setStats((match.match_stats ?? null) as { home: SideStats; away: SideStats } | null)
    } catch {
      setError('Could not reach the server. Check your connection.')
    } finally {
      setLoading(false)
    }
  }, [matchId])

  useEffect(() => {
    if (!authLoading && signedIn) load()
  }, [authLoading, signedIn, load])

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

  const replaying = revealed !== null
  const shown = replaying ? events.slice(0, revealed ?? 0) : events

  // a running score, so a replayed goal changes the scoreline as it lands
  // own goals and penalties count too, and they are credited to the side
  // that benefits -- which is how the engine reports them
  const GOAL_TYPES = ['goal', 'own_goal', 'penalty_goal']

  const liveHome = replaying
    ? shown.filter((e) => GOAL_TYPES.includes(e.type) && e.team === 'home').length
    : homeScore
  const liveAway = replaying
    ? shown.filter((e) => GOAL_TYPES.includes(e.type) && e.team === 'away').length
    : awayScore

  // Split on the half-time whistle, not on minute 45. First-half stoppage
  // time is played as minutes 46 onward, so splitting by minute number puts
  // those events -- and the whistle itself -- in the wrong half.
  const breakAt = shown.findIndex((e) => e.type === 'half_time')
  const firstHalf = breakAt >= 0 ? shown.slice(0, breakAt + 1) : shown
  const secondHalf = breakAt >= 0 ? shown.slice(breakAt + 1) : []

  const mine = club?.id && homeId ? (club.id === homeId ? 'home' : 'away') : null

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
                {status === 'completed' || replaying ? (
                  <>
                    {liveHome ?? 0}
                    <em>&ndash;</em>
                    {liveAway ?? 0}
                  </>
                ) : (
                  <em className="ce-vs">v</em>
                )}
              </span>
              <span className={mine === 'away' ? 'ce-side mine' : 'ce-side'}>
                {awayName}
              </span>
            </div>

            {status !== 'completed' ? (
              <p className="ce-lede">
                This match has not been played yet.
              </p>
            ) : (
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
                    <h2 className="ce-h2">First half</h2>
                    <ul className="ce-feed">
                      {firstHalf.map((e, i) => (
                        <li key={`1-${i}`} className={`t-${e.type}`}>
                          <span className="ce-min">{e.minute}&rsquo;</span>
                          <span className="ce-text">{e.commentary}</span>
                        </li>
                      ))}
                    </ul>

                    {(secondHalf.length > 0 || !replaying) && (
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

                    {replaying && (
                      <p className="ce-lede">
                        {shown.length} of {events.length} moments.
                      </p>
                    )}
                  </>
                )}

                {stats && (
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
`
