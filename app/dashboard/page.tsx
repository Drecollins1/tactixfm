'use client'

/**
 * Club Empire — Dashboard  (/dashboard)
 *
 * The home screen once a manager is set up. Answers the four questions a
 * manager actually opens the app for: where am I in the table, who do I play
 * next, how have I been doing, and what have I got in the bank.
 */

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useManager } from '../../lib/useManager'

interface Fixture {
  id: string
  round: number | null
  kickoff: string | null
  atHome: boolean
  opponent: string
  us: number | null
  them: number | null
  outcome: 'W' | 'D' | 'L' | null
}

interface Data {
  manager: { username: string; coins: number; cash_balance: number }
  club: {
    name: string
    league_tier: string | null
    badge_color: string | null
    selected_formation: string | null
    selected_tactic: string | null
    squad_selected_at: string | null
  } | null
  league: { name: string } | null
  standing: {
    played: number
    won: number
    drawn: number
    lost: number
    goals_for: number
    goals_against: number
    points: number
  } | null
  position: number | null
  squadSize: number
  nextMatch: Fixture | null
  liveMatch: Fixture | null
  recent: Fixture[]
}

/**
 * Kickoffs are stored with a time zone, so show them on the league's clock
 * (WAT) rather than the manager's own. A manager in London opening the app
 * needs to see the time the match actually kicks off in the league, and the
 * label says so rather than leaving them to guess.
 */
const KICKOFF_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

function kickoffLabel(iso: string | null) {
  if (!iso) return 'Date to be confirmed'
  return `${KICKOFF_FORMAT.format(new Date(iso))} WAT`
}

export default function DashboardPage() {
  const { loading: authLoading, signedIn, signOut } = useManager({ requireAuth: true })

  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data: sess } = await supabase.auth.getSession()
    const token = sess.session?.access_token
    if (!token) return

    try {
      const res = await fetch('/api/dashboard', {
        headers: { Authorization: `Bearer ${token}` },
      })
      const body = await res.json()

      if (!body.ok) {
        setError(body.error ?? 'Could not load your dashboard.')
        return
      }
      setData(body as Data)
    } catch {
      setError('Could not reach the server. Check your connection.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!authLoading && signedIn) load()
  }, [authLoading, signedIn, load])

  if (authLoading || loading) {
    return (
      <main className="ce-page">
        <style>{css}</style>
        <div className="ce-frame">
          <p className="ce-mark">Club Empire</p>
          <p className="ce-lede">Loading your club.</p>
        </div>
      </main>
    )
  }

  if (error || !data) {
    return (
      <main className="ce-page">
        <style>{css}</style>
        <div className="ce-frame">
          <p className="ce-mark">Club Empire</p>
          <h1 className="ce-title">Something is wrong.</h1>
          <p className="ce-lede">{error ?? 'No data came back.'}</p>
        </div>
      </main>
    )
  }

  const { manager, club, league, standing, position, squadSize, nextMatch, liveMatch, recent } =
    data

  if (!club) {
    return (
      <main className="ce-page">
        <style>{css}</style>
        <div className="ce-frame">
          <p className="ce-mark">Club Empire</p>
          <h1 className="ce-title">No club yet.</h1>
          <p className="ce-lede">
            <a href="/signup">Claim a club</a> to get started.
          </p>
        </div>
      </main>
    )
  }

  const goalDiff = standing ? standing.goals_for - standing.goals_against : 0

  return (
    <main className="ce-page">
      <style>{css}</style>

      <div className="ce-frame">
        <p className="ce-mark">Club Empire</p>

        <header className="ce-head">
          <span
            className="ce-badge"
            style={{ background: club.badge_color ?? '#26372D' }}
          />
          <div>
            <h1 className="ce-title">{club.name}</h1>
            <p className="ce-sub">
              {league?.name ?? club.league_tier ?? 'Unplaced'} &middot;{' '}
              {manager.username}
            </p>
          </div>
        </header>

        {!club.squad_selected_at && (
          <p className="ce-callout">
            You have not picked your squad yet. <a href="/squad/select">Pick it now</a>.
          </p>
        )}

        <section className="ce-standing">
          <div className="ce-big">
            <strong>{position ?? '--'}</strong>
            <span>Position</span>
          </div>
          <div className="ce-big">
            <strong>{standing?.points ?? 0}</strong>
            <span>Points</span>
          </div>
          <div className="ce-big">
            <strong>
              {goalDiff > 0 ? '+' : ''}
              {goalDiff}
            </strong>
            <span>Goal diff</span>
          </div>
        </section>

        <dl className="ce-sheet">
          <div className="ce-row">
            <dt>Record</dt>
            <dd>
              {standing
                ? `${standing.won}W ${standing.drawn}D ${standing.lost}L`
                : 'No matches yet'}
            </dd>
          </div>
          <div className="ce-row">
            <dt>Played</dt>
            <dd>{standing?.played ?? 0}</dd>
          </div>
          <div className="ce-row">
            <dt>Squad</dt>
            <dd>{squadSize} players</dd>
          </div>
          <div className="ce-row">
            <dt>Tactic</dt>
            <dd>{club.selected_tactic ?? 'balanced'}</dd>
          </div>
          <div className="ce-row">
            <dt>Coins</dt>
            <dd>{manager.coins.toLocaleString()}</dd>
          </div>
        </dl>

        {liveMatch && (
          <a className="ce-livebox" href={`/match/${liveMatch.id}`}>
            <span className="ce-livetag">LIVE</span>
            <span className="ce-liveopp">
              {liveMatch.atHome ? 'H' : 'A'} &middot; {liveMatch.opponent}
            </span>
            <span className="ce-watch">Watch</span>
          </a>
        )}

        <h2 className="ce-h2">Next match</h2>
        {nextMatch ? (
          <div className="ce-fixture">
            <div className="ce-vs">
              <span className="ce-where">{nextMatch.atHome ? 'H' : 'A'}</span>
              <span className="ce-opp">{nextMatch.opponent}</span>
            </div>
            <p className="ce-when">
              Round {nextMatch.round} &middot; {kickoffLabel(nextMatch.kickoff)}
            </p>
          </div>
        ) : (
          <p className="ce-lede">No matches scheduled.</p>
        )}

        <h2 className="ce-h2">Recent results</h2>
        {recent.length === 0 ? (
          <p className="ce-lede">No matches played yet.</p>
        ) : (
          <ul className="ce-results">
            {recent.map((m) => (
              <li key={m.id}>
                <span className={`ce-outcome ${m.outcome ?? ''}`}>
                  {m.outcome ?? '-'}
                </span>
                <span className="ce-where">{m.atHome ? 'H' : 'A'}</span>
                <span className="ce-opp">{m.opponent}</span>
                <span className="ce-score">
                  {m.us}&ndash;{m.them}
                </span>
              </li>
            ))}
          </ul>
        )}

        <button className="ce-signout" onClick={signOut}>
          Sign out
        </button>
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

.ce-frame { width: 100%; max-width: 28rem; }

.ce-mark {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  color: var(--muted);
  margin: 0 0 2.5rem;
}

.ce-head { display: flex; align-items: center; gap: 0.9rem; margin-bottom: 2rem; }

.ce-badge {
  width: 3rem;
  height: 3rem;
  border-radius: 2px;
  border: 1px solid var(--rule);
  flex: none;
}

.ce-title {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: clamp(2rem, 9vw, 2.6rem);
  line-height: 1;
  margin: 0;
}

.ce-sub {
  margin: 0.25rem 0 0;
  font-size: 0.95rem;
  color: var(--muted);
}

.ce-lede { font-size: 1rem; line-height: 1.55; color: var(--muted); margin: 0 0 1.5rem; }

.ce-lede a, .ce-callout a { color: var(--lamp); }

.ce-callout {
  margin: 0 0 2rem;
  padding: 0.8rem 0.9rem;
  background: var(--raised);
  border-left: 2px solid var(--lamp);
  font-size: 0.95rem;
  line-height: 1.5;
}

.ce-standing {
  display: flex;
  gap: 1rem;
  padding: 1.25rem 0;
  border-top: 1px solid var(--rule);
  border-bottom: 1px solid var(--rule);
  margin-bottom: 1.5rem;
}

.ce-big { flex: 1; display: flex; flex-direction: column; }

.ce-big strong {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 2.6rem;
  line-height: 1;
}

.ce-big span {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.85rem;
  color: var(--muted);
  margin-top: 0.3rem;
}

.ce-sheet { margin: 0 0 2.5rem; }

.ce-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 1rem;
  padding: 0.7rem 0;
  border-bottom: 1px solid var(--rule);
}

.ce-row dt {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.95rem;
  color: var(--muted);
}

.ce-row dd {
  margin: 0;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.1rem;
  text-align: right;
}

.ce-h2 {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.1rem;
  color: var(--muted);
  margin: 0 0 0.75rem;
}

.ce-fixture {
  padding: 1rem 0 1.25rem;
  border-top: 1px solid var(--rule);
  border-bottom: 1px solid var(--rule);
  margin-bottom: 2.5rem;
}

.ce-vs { display: flex; align-items: baseline; gap: 0.7rem; }

.ce-where {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.85rem;
  color: var(--lamp);
  border: 1px solid var(--rule);
  padding: 0.05rem 0.4rem;
  border-radius: 2px;
  flex: none;
}

.ce-opp {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.5rem;
  flex: 1;
}

.ce-when { margin: 0.4rem 0 0; font-size: 0.9rem; color: var(--muted); }

.ce-livebox {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  margin: 0 0 1.75rem;
  padding: 0.85rem 1rem;
  background: var(--raised);
  border-left: 2px solid #C0392B;
  color: var(--cream);
  text-decoration: none;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
}

.ce-livetag {
  background: #C0392B;
  color: #fff;
  font-size: 0.8rem;
  letter-spacing: 0.06em;
  padding: 0.15rem 0.45rem;
  border-radius: 2px;
}

.ce-liveopp { flex: 1; font-size: 1.1rem; }

.ce-watch { color: var(--lamp); }

.ce-signout {
  display: block;
  margin: 2.5rem auto 0;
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

.ce-results { list-style: none; margin: 0; padding: 0; }

.ce-results li {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  padding: 0.65rem 0;
  border-bottom: 1px solid var(--rule);
}

.ce-outcome {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.9rem;
  width: 1.6rem;
  height: 1.6rem;
  display: grid;
  place-items: center;
  border-radius: 2px;
  background: var(--rule);
  flex: none;
}

.ce-outcome.W { background: #2E7D52; color: #EDE7D9; }
.ce-outcome.D { background: #4A5A50; color: #EDE7D9; }
.ce-outcome.L { background: #7A3B2E; color: #EDE7D9; }

.ce-results .ce-opp { font-size: 1.05rem; }

.ce-score {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.1rem;
}
`
