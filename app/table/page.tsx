'use client'

/**
 * Club Empire — League table  (/table)
 *
 * Reads straight from Supabase in the browser. clubs, league_clubs, leagues
 * and matches all have public read policies, and a league table is public
 * information anyway -- no need to route it through the server.
 *
 * Promotion and relegation shading follows the real rollover rules (chat 39):
 *   - only clubs with a manager can move; AI clubs never do
 *   - a manager only moves if their own squad was in place before the
 *     season's first kickoff -- otherwise they are marked "New manager"
 *   - Bronze has no relegation, Elite has no promotion
 * Before any match is played, positions show as a dash: the order is then
 * only alphabetical and means nothing.
 */

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useManager } from '../../lib/useManager'

const PROMOTED = 3
const RELEGATED = 3

interface Row {
  clubId: string
  name: string
  badge: string | null
  human: boolean
  eligible: boolean
  played: number
  won: number
  drawn: number
  lost: number
  goalsFor: number
  goalsAgainst: number
  points: number
}

export default function TablePage() {
  const { loading: authLoading, signedIn, club, league } = useManager({
    requireAuth: true,
  })

  const [loading, setLoading] = useState(true)
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (leagueId: string) => {
    try {
      const { data: standings, error: standErr } = await supabase
        .from('league_clubs')
        .select('club_id, played, won, drawn, lost, goals_for, goals_against, points')
        .eq('league_id', leagueId)

      if (standErr) {
        setError(`Could not load the table: ${standErr.message}`)
        return
      }

      if (!standings || standings.length === 0) {
        setRows([])
        return
      }

      const [{ data: clubs, error: clubErr }, { data: first }] = await Promise.all([
        supabase
          .from('clubs')
          .select('id, name, badge_color, claimed_by, squad_selected_at')
          .in('id', standings.map((s) => s.club_id)),
        supabase
          .from('matches')
          .select('match_date')
          .eq('league_id', leagueId)
          .order('match_date', { ascending: true })
          .limit(1)
          .maybeSingle(),
      ])

      if (clubErr) {
        setError(`Could not load the clubs: ${clubErr.message}`)
        return
      }

      const firstKickoff = first?.match_date ? new Date(first.match_date).getTime() : Infinity
      const byId = new Map(clubs?.map((c) => [c.id, c]) ?? [])

      const built: Row[] = standings.map((s) => {
        const c = byId.get(s.club_id)
        const human = Boolean(c?.claimed_by)
        const picked = c?.squad_selected_at ? new Date(c.squad_selected_at).getTime() : null
        return {
          clubId: s.club_id,
          name: c?.name ?? 'Unknown club',
          badge: c?.badge_color ?? null,
          human,
          eligible: human && picked !== null && picked <= firstKickoff,
          played: s.played ?? 0,
          won: s.won ?? 0,
          drawn: s.drawn ?? 0,
          lost: s.lost ?? 0,
          goalsFor: s.goals_for ?? 0,
          goalsAgainst: s.goals_against ?? 0,
          points: s.points ?? 0,
        }
      })

      built.sort((a, b) => {
        if (b.points !== a.points) return b.points - a.points
        const aGd = a.goalsFor - a.goalsAgainst
        const bGd = b.goalsFor - b.goalsAgainst
        if (bGd !== aGd) return bGd - aGd
        if (b.goalsFor !== a.goalsFor) return b.goalsFor - a.goalsFor
        return a.name.localeCompare(b.name)
      })

      setRows(built)
    } catch {
      setError('Could not reach the server. Check your connection.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (authLoading || !signedIn) return
    if (!league) {
      setLoading(false)
      return
    }
    load(league.id)
  }, [authLoading, signedIn, league, load])

  const tier = league?.tier ?? ''
  const canGoUp = tier !== 'Elite'
  const canGoDown = tier !== 'Bronze'
  const anyPlayed = rows.some((r) => r.played > 0)

  const rule = !canGoDown
    ? `Managed clubs in the top ${PROMOTED} go up on Sunday. Nobody goes down from Bronze.`
    : !canGoUp
      ? `Managed clubs in the bottom ${RELEGATED} go down on Sunday. Elite is the top.`
      : `Managed clubs in the top ${PROMOTED} go up on Sunday; the bottom ${RELEGATED} go down.`

  return (
    <main className="ce-page">
      <style>{css}</style>

      <div className="ce-frame">
        <p className="ce-mark">Club Empire</p>

        {authLoading || loading ? (
          <p className="ce-lede">Loading the table.</p>
        ) : error ? (
          <>
            <h1 className="ce-title">Something is wrong.</h1>
            <p className="ce-lede">{error}</p>
          </>
        ) : !league ? (
          <>
            <h1 className="ce-title">No league.</h1>
            <p className="ce-lede">
              Your club is not in a league yet. <a href="/signup">Claim a club</a>{' '}
              to join one.
            </p>
          </>
        ) : (
          <>
            <h1 className="ce-title">{league.name}</h1>
            <p className="ce-lede">
              {rule} AI clubs and new managers stay where they are this week.
              {!anyPlayed && ' No matches played yet.'}
            </p>

            <table className="ce-table">
              <thead>
                <tr>
                  <th className="num">#</th>
                  <th>Club</th>
                  <th className="num">P</th>
                  <th className="num">W</th>
                  <th className="num">D</th>
                  <th className="num">L</th>
                  <th className="num">GD</th>
                  <th className="num pts">Pts</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const pos = i + 1
                  const mine = club?.id === r.clubId
                  const up = anyPlayed && canGoUp && r.eligible && pos <= PROMOTED
                  const down =
                    anyPlayed && canGoDown && r.eligible && pos > rows.length - RELEGATED
                  const gd = r.goalsFor - r.goalsAgainst

                  return (
                    <tr
                      key={r.clubId}
                      className={[mine ? 'mine' : '', up ? 'up' : '', down ? 'down' : '']
                        .filter(Boolean)
                        .join(' ')}
                    >
                      <td className="num pos">{anyPlayed ? pos : '–'}</td>
                      <td className="club">
                        <span
                          className="dot"
                          style={{ background: r.badge ?? '#26372D' }}
                        />
                        {r.name}
                        {r.human && !r.eligible && <span className="ce-tag">New manager</span>}
                      </td>
                      <td className="num">{r.played}</td>
                      <td className="num">{r.won}</td>
                      <td className="num">{r.drawn}</td>
                      <td className="num">{r.lost}</td>
                      <td className="num">
                        {gd > 0 ? '+' : ''}
                        {gd}
                      </td>
                      <td className="num pts">{r.points}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>

            <p className="ce-note">
              Level on points is split by goal difference, then goals scored.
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
  --up:     #2E7D52;
  --down:   #7A3B2E;

  min-height: 100dvh;
  background: var(--pitch);
  color: var(--cream);
  font-family: 'Barlow', system-ui, sans-serif;
  display: flex;
  justify-content: center;
  padding: 2rem 1rem 3rem;
}

.ce-frame { width: 100%; max-width: 34rem; }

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
  margin: 0 0 0.6rem;
}

.ce-lede {
  font-size: 0.95rem;
  line-height: 1.5;
  color: var(--muted);
  margin: 0 0 1.75rem;
}

.ce-lede a { color: var(--lamp); }

.ce-table {
  width: 100%;
  border-collapse: collapse;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
}

.ce-table th {
  font-weight: 600;
  font-size: 0.8rem;
  color: var(--muted);
  text-align: left;
  padding: 0 0.3rem 0.5rem;
  border-bottom: 1px solid var(--rule);
}

.ce-table td {
  padding: 0.6rem 0.3rem;
  border-bottom: 1px solid var(--rule);
  font-size: 1rem;
}

.ce-table .num { text-align: right; width: 2.1rem; }
.ce-table th.num { text-align: right; }

.ce-table .pts { font-weight: 700; font-size: 1.15rem; }

.ce-table .pos { color: var(--muted); font-weight: 600; }

.ce-table .club {
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.dot {
  width: 0.7rem;
  height: 0.7rem;
  border-radius: 1px;
  flex: none;
  border: 1px solid var(--rule);
}

tr.up .pos { color: var(--up); }
tr.down .pos { color: var(--down); }

tr.mine {
  background: var(--raised);
}

tr.mine .club { color: var(--lamp); font-weight: 700; }

.ce-note {
  margin: 1.25rem 0 0;
  font-size: 0.85rem;
  line-height: 1.5;
  color: var(--muted);
}
.ce-tag {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.7rem;
  color: var(--muted);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0.05rem 0.3rem;
  white-space: nowrap;
}
`
