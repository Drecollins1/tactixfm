'use client'
/**
 * Tactix FM — League table  (/table)
 *
 * Reads straight from Supabase in the browser. clubs, league_clubs, leagues
 * and matches all have public read policies, and a league table is public
 * information anyway -- no need to route it through the server.
 *
 * Promotion and relegation shading follows the real rollover rules (chat 39):
 *   - only clubs with a manager can move; AI clubs never do
 *   - a manager only moves if their own squad was in place before the
 *     season's first kickoff -- otherwise they are marked "New Manager"
 *   - Bronze has no relegation, Elite has no promotion
 * Before any match is played, positions show as a dash: the order is then
 * only alphabetical and means nothing.
 */

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useManager } from '../../lib/useManager'
import {
  formByClub, formLabel, type Result, type PlayedMatch,
} from '../../lib/leagueForm'
import { PRIZE_BRONZE, fullPrize, tierScale } from '../../lib/prizes'

/** One player on a leaders' list: goals, assists or clean sheets (chat 41). */
interface Leader {
  name: string
  position: string
  club: string
  badge: string | null
  mine: boolean
  apps: number
  count: number
}

/** One manager on the leaderboard, this season (chat 41). */
interface SeasonRow {
  manager: boolean
  club: string
  badge: string | null
  tier: string
  played: number
  points: number
  ppg: number
  gd: number
}

/** One manager on the leaderboard, all time (chat 41). */
interface AllTimeRow {
  manager: boolean
  club: string
  badge: string | null
  tier: string
  seasons: number
  titles: number
  promotions: number
  topThree: number
  ppg: number
}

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
  /**
   * FIXTURES NEITHER CLUB COULD FIELD A SIDE FOR (chat 60). Counted in
   * `played` but never a win, draw or loss, so that a double forfeit
   * cannot be read as a goalless draw -- which means played, won, drawn
   * and lost no longer add up on their own, and the F column below is
   * what makes the row honest again:
   *
   *   played = won + drawn + lost + forfeited
   *
   * Nought for every club in the game today, which is why the column is
   * drawn only when some club in the league has one.
   */
  forfeited: number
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
  /**
   * HOW EACH CLUB HAS BEEN GOING (chat 85).
   *
   * It cannot come from `league_clubs`, which is already added up: a club on
   * 39 points might have won its last four or lost them. So the matches are
   * read as well, and the run is worked out in lib/leagueForm.
   */
  const [form, setForm] = useState<Map<string, Result[]>>(new Map())
  const [error, setError] = useState<string | null>(null)

  /**
   * THE LEADERBOARD (chat 41, from Dare; Ola chose both tabs). Every manager in
   * the game, this season and all time. Loaded only when someone asks for it.
   */
  const [view, setView] = useState<'league' | 'board'>('league')
  const [boardTab, setBoardTab] = useState<'season' | 'allTime'>('season')
  /** players first: what Dare asked for; managers second (chat 41) */
  const [who, setWho] = useState<'players' | 'managers'>('players')
  const [stat, setStat] = useState<'goals' | 'assists' | 'cleanSheets'>('goals')
  const [board, setBoard] = useState<{
    season: SeasonRow[]
    allTime: AllTimeRow[]
    seasonNumber: number | null
    leaders: { goals: Leader[]; assists: Leader[]; cleanSheets: Leader[] }
  } | null>(null)
  const [boardError, setBoardError] = useState<string | null>(null)

  const loadBoard = useCallback(async () => {
    setBoardError(null)
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) {
        setBoardError('Your session has expired. Sign in again.')
        return
      }
      const res = await fetch('/api/leaderboard', { headers: { Authorization: `Bearer ${token}` } })
      const body = await res.json()
      if (!body.ok) {
        setBoardError(body.error ?? 'Could not load the leaderboard.')
        return
      }
      setBoard({
        season: body.season ?? [],
        allTime: body.allTime ?? [],
        seasonNumber: body.seasonNumber ?? null,
        leaders: body.leaders ?? { goals: [], assists: [], cleanSheets: [] },
      })
    } catch {
      setBoardError('Could not reach the server. Try again.')
    }
  }, [])

  useEffect(() => {
    if (view === 'board' && !board) void loadBoard()
  }, [view, board, loadBoard])

  /**
   * LOOK AT ANY DIVISION (chat 42, from a Bronze manager: "I want to dey see
   * other divisions oo. Am very sure there should be something attractive in
   * other divisions").
   *
   * He is right that nothing showed a manager what he is climbing towards.
   * Every league can now be opened from a dropdown, and above each table is
   * what that division pays: the title, second, third, and what a win is worth
   * there. The numbers come from the same scale the game pays by.
   */
  const [leagues, setLeagues] = useState<{ id: string; name: string; tier: string }[]>([])
  const [showing, setShowing] = useState<string | null>(null)

  useEffect(() => {
    if (authLoading || !signedIn) return
    let gone = false
    supabase
      .from('leagues')
      .select('id, name, tier')
      .then(({ data }) => {
        if (gone || !data) return
        const order = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Elite']
        setLeagues(
          [...data].sort(
            (a, b) =>
              order.indexOf(String(a.tier)) - order.indexOf(String(b.tier)) ||
              String(a.name).localeCompare(String(b.name)),
          ) as { id: string; name: string; tier: string }[],
        )
      })
    return () => {
      gone = true
    }
  }, [authLoading, signedIn])

  const load = useCallback(async (leagueId: string) => {
    try {
      const { data: standings, error: standErr } = await supabase
        .from('league_clubs')
        .select('club_id, played, won, drawn, lost, forfeited, goals_for, goals_against, points')
        .eq('league_id', leagueId)

      if (standErr) {
        setError(`Could not load the table: ${standErr.message}`)
        return
      }

      if (!standings || standings.length === 0) {
        setRows([])
        return
      }

      /**
       * THE SEASON’S FIRST KICKOFF, NOT THIS DIVISION’S.
       *
       * This read the first fixture of the league being displayed, and
       * for five of the six divisions that is the same moment. It is not
       * the same moment for a division CREATED MID-SEASON. Bronze League
       * 2 was opened on 13 November, four days into season 13; its first
       * fixture is 13 November 13:00, while the season began on 9
       * November at 09:00.
       *
       * Agba Fc picked its squad on 13 November at 11:24 -- after the
       * season started, before its own division kicked off. So this page
       * called it eligible and showed no badge, while the rollover, which
       * compares against the first fixture of the SEASON
       * (lib/rollover.ts, `firstKickoff`), has it ineligible and will not
       * promote it. (Since 114 it is paid a prize: the place it finishes in,
       * in proportion to the fixtures its own squad played. The badge still
       * means what it meant for promotion, which is why it is still shown.)
       *
       * The page was wrong, not the rule. This asks the same question the
       * rollover asks, so the badge now tells a manager what is actually
       * going to happen to him. Nothing about promotion, prizes or match
       * earnings changes -- only whether the page admits to it.
       *
       * If the league has no season (it always does; this is belt and
       * braces) the old reading is used rather than nothing.
       */
      const [{ data: clubs, error: clubErr }, { data: leagueRow }] = await Promise.all([
        supabase
          .from('clubs')
          .select('id, name, badge_color, claimed_by, squad_selected_at')
          .in('id', standings.map((s) => s.club_id)),
        supabase
          .from('leagues')
          .select('season_id')
          .eq('id', leagueId)
          .maybeSingle(),
      ])

      const firstQuery = supabase
        .from('matches')
        .select('match_date')
        .order('match_date', { ascending: true })
        .limit(1)
      const { data: first } = await (leagueRow?.season_id
        ? firstQuery.eq('season_id', leagueRow.season_id)
        : firstQuery.eq('league_id', leagueId)
      ).maybeSingle()

      if (clubErr) {
        setError(`Could not load the clubs: ${clubErr.message}`)
        return
      }

      /**
       * EVERY COMPLETED MATCH IN THE LEAGUE, PAGED (chat 86, Ola: "ensure
       * the query returns sufficient data rather than relying on a fixed
       * row limit that could omit relevant results").
       *
       * A fixed limit is a guess about how matches are spread across
       * rounds, and a wrong guess silently shortens somebody's form. This
       * pages until the rows run out instead. A twenty-club double round
       * robin is 380 rows, so it is one request in practice -- but it stays
       * right for a bigger league.
       *
       * Friendlies cannot appear: 054 gives them a null league_id, so a
       * query scoped to this league has already excluded them. Unplayed
       * matches cannot either: the status filter is completed.
       */
      const played: PlayedMatch[] = []
      for (let page = 0; ; page++) {
        const { data: chunk, error: chunkErr } = await supabase
          .from('matches')
          .select('home_club_id, away_club_id, home_score, away_score, match_date, forfeit, awarded_home, awarded_away')
          .eq('league_id', leagueId)
          .eq('status', 'completed')
          .order('match_date', { ascending: false })
          .range(page * 1000, page * 1000 + 999)

        // form is a decoration: if it cannot be read, the table still stands
        if (chunkErr || !chunk || chunk.length === 0) break
        for (const m of chunk) {
          played.push({
            homeClubId: m.home_club_id as string,
            awayClubId: m.away_club_id as string,
            homeScore: m.home_score as number | null,
            awayScore: m.away_score as number | null,
            at: m.match_date as string,
            // a fixture neither club could field a side for shows as F, and
            // an abandoned one follows the score it was AWARDED (chat 60)
            forfeit: (m.forfeit ?? null) as 'home' | 'away' | 'both' | null,
            awardedHome: (m.awarded_home ?? null) as number | null,
            awardedAway: (m.awarded_away ?? null) as number | null,
          })
        }
        if (chunk.length < 1000) break
      }
      setForm(formByClub(played))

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
          forfeited: s.forfeited ?? 0,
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
    load(showing ?? league.id)
  }, [authLoading, signedIn, league, showing, load])

  const shown = leagues.find((l) => l.id === (showing ?? league?.id)) ?? league
  const tier = shown?.tier ?? ''
  const canGoUp = tier !== 'Elite'
  const canGoDown = tier !== 'Bronze'
  const anyPlayed = rows.some((r) => r.played > 0)
  /**
   * Is there a forfeit in this league at all? If not, the F column is not
   * drawn and the table is identical to the one on screen today -- which
   * is the whole reason it is conditional rather than always there taking
   * up width on a phone for a number that is always nought.
   */
  const anyForfeits = rows.some((r) => r.forfeited > 0)

  /**
   * DOES THE TABLE IN FRONT OF THIS READER CONTAIN A NEW MANAGER?
   *
   * It did address the one manager it affected, under the table, in the
   * second person. That left everybody else looking at a badge with no
   * explanation anywhere on the page -- including the managers who can
   * see a new manager sitting in a promotion place and cannot tell why
   * the place is faded. The explanation is now ONE sentence shown to
   * everyone, above the table, whenever the table being displayed has
   * such a club in it; the owner-only paragraph is gone, so nothing is
   * said twice.
   *
   * `rows` is the displayed table, so switching to another division asks
   * the question again of that division.
   *
   * No new calculation: `eligible` is the same field the badge and the
   * faded promotion mark already use, set where the rows are built from
   * squad_selected_at against the season's first kickoff.
   */
  const anyIneligible = rows.some((r) => r.human && !r.eligible)

  /**
   * What a division is worth, and what each place in it pays. BOTH COME FROM
   * lib/prizes.ts (114), which is the same table apply_ageing pays from.
   *
   * They used to be written out here as well -- `SCALE` and
   * `[40000, 25000, 15000]` -- so this page promised figures from its own
   * copy of them. One table, read by the payer and by the promise.
   */
  const scale = tierScale(tier)
  const prize = PRIZE_BRONZE.map((_, i) => fullPrize(i + 1, tier))
  const fmt = (n: number) => n.toLocaleString('en-GB')
  /** 1st, 2nd, 3rd, 4th ... 11th, 12th, 13th ... 21st. */
  const ordinal = (n: number) => {
    const last = n % 100
    const suffix = last >= 11 && last <= 13 ? 'th'
      : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th'
    return `${n}${suffix}`
  }

  const rule = !canGoDown
    ? `Managed clubs in the top ${PROMOTED} go up on Sunday. Nobody goes down from Bronze.`
    : !canGoUp
      ? `Managed clubs in the bottom ${RELEGATED} go down on Sunday. Elite is the top.`
      : `Managed clubs in the top ${PROMOTED} go up on Sunday; the bottom ${RELEGATED} go down.`


  /**
   * A run of results as the small coloured squares (chat 85), drawn with the
   * same W/D/L/F chips as every other screen. A club with fewer than five
   * shows what it has; one with none shows nothing at all rather than five
   * empty boxes pretending to be a record.
   */
  const formChips = (run: Result[], cls = 'tb-form') => (
    <span className={cls} aria-label={formLabel(run)}>
      {run.map((g, k) => (
        <i key={k} aria-hidden="true" className={`txg-res ${g}`}>{g}</i>
      ))}
    </span>
  )

  /** League | Leaderboard, top right on both views. */
  const viewTabs = (
    <div className="txg-seg" role="tablist" aria-label="Table or leaderboard">
      <button role="tab" aria-selected={view === 'league'} className={view === 'league' ? 'on' : ''} onClick={() => setView('league')}>
        League
      </button>
      <button role="tab" aria-selected={view === 'board'} className={view === 'board' ? 'on' : ''} onClick={() => setView('board')}>
        Leaderboard
      </button>
    </div>
  )

  // ---------------------------------------------------- nothing to show yet
  if (authLoading || loading || error || !league) {
    return (
      <main className="txg tb">
        <style>{css}</style>
        <header className="txg-head">
          <div>
            <h1 className="txg-title">
              {authLoading || loading ? 'League table' : error ? 'Something is wrong.' : 'No league.'}
            </h1>
          </div>
        </header>
        <section className="txg-card tb-alone">
          {authLoading || loading ? (
            <p className="tb-quiet">Loading the table.</p>
          ) : error ? (
            <p className="tb-quiet">{error}</p>
          ) : (
            <p className="tb-quiet">
              Your club is not in a league yet. <a href="/signup">Claim a club</a> to join one.
            </p>
          )}
        </section>
      </main>
    )
  }

  // ------------------------------------------------------------ leaderboard
  if (view === 'board') {
    const lede = who === 'players'
      ? `Your league, season ${board?.seasonNumber ?? ''}. Counted after every match.`
      : boardTab === 'season'
        ? `Every manager in the game. Season ${board?.seasonNumber ?? ''}, by points per game so every division counts the same.`
        : 'Every manager in the game. Every season played: titles, then promotions, then top-three finishes.'

    return (
      <main className="txg tb">
        <style>{css}</style>
        <header className="txg-head">
          <div className="tb-headtext">
            <h1 className="txg-title">Leaderboard</h1>
            <p className="txg-sub">{lede}</p>
          </div>
          <div className="txg-headside">{viewTabs}</div>
        </header>

        <div className="tb-body">
          <section className="txg-card tb-card" aria-label="Leaderboard">
            <div className="tb-tools">
              <div className="txg-seg small" role="tablist" aria-label="Players or managers">
                <button role="tab" aria-selected={who === 'players'} className={who === 'players' ? 'on' : ''} onClick={() => setWho('players')}>
                  Players
                </button>
                <button role="tab" aria-selected={who === 'managers'} className={who === 'managers' ? 'on' : ''} onClick={() => setWho('managers')}>
                  Managers
                </button>
              </div>
              {who === 'players' ? (
                <div className="txg-seg small" role="tablist" aria-label="Which list">
                  {([
                    ['goals', 'Goals'],
                    ['assists', 'Assists'],
                    ['cleanSheets', 'Clean sheets'],
                  ] as const).map(([k, label]) => (
                    <button key={k} role="tab" aria-selected={stat === k} className={stat === k ? 'on' : ''} onClick={() => setStat(k)}>
                      {label}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="txg-seg small" role="tablist" aria-label="Which seasons">
                  <button role="tab" aria-selected={boardTab === 'season'} className={boardTab === 'season' ? 'on' : ''} onClick={() => setBoardTab('season')}>
                    This season
                  </button>
                  <button role="tab" aria-selected={boardTab === 'allTime'} className={boardTab === 'allTime' ? 'on' : ''} onClick={() => setBoardTab('allTime')}>
                    All time
                  </button>
                </div>
              )}
            </div>

            <div className="tb-scroll">
              {boardError ? (
                <p className="tb-quiet">{boardError}</p>
              ) : !board ? (
                <p className="tb-quiet">Loading the leaderboard.</p>
              ) : who === 'players' ? (
                board.leaders[stat].length === 0 ? (
                  <p className="tb-quiet">Nobody yet. The first match of the season fills this in.</p>
                ) : (
                  <table className="tb-table board">
                    <thead>
                      <tr>
                        <th className="num pos">#</th>
                        <th className="club">Player</th>
                        <th className="num">Apps</th>
                        <th className="num pts wide">{stat === 'goals' ? 'Goals' : stat === 'assists' ? 'Assists' : 'Clean'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {board.leaders[stat].map((r, i) => (
                        <tr key={`${r.name}-${r.club}-${i}`} className={r.mine ? 'mine' : ''}>
                          <td className="num pos">{i + 1}</td>
                          <td className="club">
                            <span className="tb-name">
                              <span className="tb-dot" style={{ background: r.badge ?? '#34334D' }} />
                              <span className="tb-text">{r.name}</span>
                              <span className="tb-tag">{r.club}</span>
                            </span>
                          </td>
                          <td className="num">{r.apps}</td>
                          <td className="num pts">{r.count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )
              ) : boardTab === 'season' ? (
                <table className="tb-table board">
                  <thead>
                    <tr>
                      <th className="num pos">#</th>
                      <th className="club">Club</th>
                      <th className="num">P</th>
                      <th className="num">GD</th>
                      <th className="num pts wide">Per game</th>
                    </tr>
                  </thead>
                  <tbody>
                    {board.season.map((r, i) => (
                      <tr key={`${r.club}-${i}`} className={r.manager ? 'mine' : ''}>
                        <td className="num pos">{r.played > 0 ? i + 1 : '–'}</td>
                        <td className="club">
                          <span className="tb-name">
                            <span className="tb-dot" style={{ background: r.badge ?? '#34334D' }} />
                            <span className="tb-text">{r.club}</span>
                            <span className="tb-tag">{r.tier}</span>
                          </span>
                        </td>
                        <td className="num">{r.played}</td>
                        <td className="num">
                          {r.gd > 0 ? '+' : ''}
                          {r.gd}
                        </td>
                        <td className="num pts">{r.ppg.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : board.allTime.length === 0 ? (
                <p className="tb-quiet">No season has finished yet. The first rollover fills this in.</p>
              ) : (
                <table className="tb-table board">
                  <thead>
                    <tr>
                      <th className="num pos">#</th>
                      <th className="club">Club</th>
                      <th className="num" title="Titles">T</th>
                      <th className="num" title="Promotions">Up</th>
                      <th className="num wide" title="Top-three finishes">Top 3</th>
                      <th className="num pts wide">Per game</th>
                    </tr>
                  </thead>
                  <tbody>
                    {board.allTime.map((r, i) => (
                      <tr key={`${r.club}-${i}`} className={r.manager ? 'mine' : ''}>
                        <td className="num pos">{i + 1}</td>
                        <td className="club">
                          <span className="tb-name">
                            <span className="tb-dot" style={{ background: r.badge ?? '#34334D' }} />
                            <span className="tb-text">{r.club}</span>
                            <span className="tb-tag">
                              {r.seasons} {r.seasons === 1 ? 'season' : 'seasons'}
                            </span>
                          </span>
                        </td>
                        <td className="num">{r.titles}</td>
                        <td className="num">{r.promotions}</td>
                        <td className="num">{r.topThree}</td>
                        <td className="num pts">{r.ppg.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>

          <aside className="tb-side" aria-label="How the leaderboard counts">
            <div className="txg-card">
              <p className="txg-lab">How it counts</p>
              {who === 'players' ? (
                <p className="tb-sub">
                  Goals, assists and clean sheets for every player in your league this season,
                  added up after each match. Your own players are highlighted.
                </p>
              ) : (
                <p className="tb-sub">
                  {boardTab === 'season'
                    ? 'Points per game, so a manager in Bronze and one in Elite are measured the same way.'
                    : 'Titles first, then promotions, then top-three finishes. Points per game settles the rest.'}
                </p>
              )}
            </div>
            <div className="txg-card">
              <p className="txg-lab">What the season pays</p>
              <p className="tb-sub">The top three in every division are paid at the end of each season.</p>
            </div>
          </aside>
        </div>
      </main>
    )
  }

  // ------------------------------------------------------------ the league
  const at = rows.findIndex((r) => r.clubId === club?.id)
  const me = at >= 0 && anyPlayed ? rows[at] : null

  return (
    <main className="txg tb">
      <style>{css}</style>

      <header className="txg-head">
        <div className="tb-headtext">
          <h1 className="txg-title">{shown?.name ?? league.name}</h1>
          <p className="txg-sub">
            {rule} AI clubs and new managers stay where they are this week.
            {!anyPlayed && ' No matches played yet.'}
          </p>
        </div>
        <div className="txg-headside">
          {leagues.length > 1 && (
            <label className="tb-pick">
              <span>Division</span>
              <select value={showing ?? league.id} onChange={(e) => setShowing(e.target.value)}>
                {leagues.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                    {l.id === league.id ? ' (yours)' : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
          {viewTabs}
        </div>
      </header>

      <div className="tb-body">
        <section className="txg-card tb-card" aria-label="League table">
          {/*
            WHAT THE BADGE MEANS, TO WHOEVER IS READING (Ola, 14 November).
            Directly above the standings, not under them and not behind a
            tap, and only when the displayed table actually has such a club.
            It says what is kept as well as what is lost: match coins as
            usual, and since 114 a prize in proportion to the fixtures the
            manager's own squad played. Promotion still waits.
          */}
          {anyIneligible && (
            <p className="tb-newmgr">
              Clubs marked <b>New manager</b> joined after this season began. They play and
              earn match coins as usual, and their end-of-season prize is paid in proportion
              to the fixtures their own squad played. Promotion still waits for their first
              full season.
            </p>
          )}

          <div className="tb-scroll">
            <table className={anyForfeits ? 'tb-table league has-forfeits' : 'tb-table league'}>
              <thead>
                <tr>
                  <th className="num pos">Pos</th>
                  <th className="club">Club</th>
                  <th className="num">P</th>
                  <th className="num">W</th>
                  <th className="num">D</th>
                  <th className="num">L</th>
                  <th className="num">GF</th>
                  <th className="num">GA</th>
                  <th className="num">GD</th>
                  <th className="num pts">Pts</th>
                  {/*
                    THE F COLUMN ONLY EXISTS WHEN IT HAS TO, AND IT GOES AFTER
                    THE POINTS (chat 60). A double forfeit is counted in P but
                    is not a W, a D or an L; without it the row does not add up.
                  */}
                  {anyForfeits && (
                    <th className="num" title="Forfeits: fixtures neither club could field a side for">F</th>
                  )}
                  {/* last five, newest on the right (chat 85) */}
                  <th className="formhead">Form</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const pos = i + 1
                  const mine = club?.id === r.clubId
                  // THE ZONE IS MARKED, NOT JUST THE CLUB (chat 42, Ola). Every
                  // club in a promotion place gets the edge; one that cannot
                  // take it -- an AI club, or a manager who joined this week --
                  // gets a faded one, so the places are visible and the rule is
                  // still honest. No relegation marks (chat 42, Ola): going down
                  // is said in the line under the title.
                  const up = anyPlayed && canGoUp && pos <= PROMOTED
                  const faded = up && !r.eligible
                  const gd = r.goalsFor - r.goalsAgainst

                  return (
                    <tr
                      key={r.clubId}
                      className={[mine ? 'mine' : '', up ? 'up' : '', faded ? 'faded' : '']
                        .filter(Boolean)
                        .join(' ')}
                    >
                      <td className="num pos">{anyPlayed ? pos : '–'}</td>
                      <td className="club">
                        <span className="tb-name">
                          <span className="tb-dot" style={{ background: r.badge ?? '#34334D' }} />
                          {/* every club opens (chat 42): its squad, and an
                              offer for any man in it */}
                          <a className="tb-text tb-clublink" href={`/club/${r.clubId}`}>
                            {r.name}
                          </a>
                          {/* AFTER THE NAME (Ola, 14 November): "OBI New
                              Manager", not "New Manager OBI". */}
                          {r.human && !r.eligible && <span className="tb-tag">New manager</span>}
                        </span>
                      </td>
                      <td className="num">{r.played}</td>
                      <td className="num">{r.won}</td>
                      <td className="num">{r.drawn}</td>
                      <td className="num">{r.lost}</td>
                      <td className="num">{r.goalsFor}</td>
                      <td className="num">{r.goalsAgainst}</td>
                      <td className="num">
                        {gd > 0 ? '+' : ''}
                        {gd}
                      </td>
                      <td className="num pts">{r.points}</td>
                      {anyForfeits && <td className="num">{r.forfeited}</td>}
                      <td className="formcell">{formChips(form.get(r.clubId) ?? [])}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* What the coloured edges mean (chat 42, Ola). Only managed clubs
              that are eligible are marked: an AI club top of the league does
              not go up, so its edge is faded. */}
          {anyPlayed && (
            <p className="tb-key">
              {canGoUp && (
                <span><i className="up" /> Promotion</span>
              )}
              <span><i className="mine" /> Your club</span>
              {canGoUp && (
                <span><i className="faded" /> Place held by a club that cannot go up</span>
              )}
            </p>
          )}
        </section>

        {/*
          THE RAIL (chat 90): the things a manager reads the table FOR --
          where he is, and what the season pays. Everything in it was already
          on this page; no new statistic, query or rule.
        */}
        <aside className="tb-side" aria-label="Your league at a glance">
          {me && (() => {
            const gd = me.goalsFor - me.goalsAgainst
            const run = form.get(me.clubId) ?? []
            const above = at > 0 ? rows[at - 1] : null
            const drop = rows[rows.length - RELEGATED]
            return (
              <div className="txg-card tb-me">
                <p className="txg-lab">Your position</p>
                <p className="tb-pos">
                  {ordinal(at + 1)}
                  <small>of {rows.length}</small>
                </p>
                <p className="tb-line">
                  {me.points} points &middot; {gd > 0 ? '+' : ''}{gd} goal difference
                </p>
                {above && (
                  <p className="tb-sub">
                    {above.points - me.points === 0
                      ? `Level with ${above.name} above you.`
                      : `${above.points - me.points} ${
                          above.points - me.points === 1 ? 'point' : 'points'
                        } off ${above.name}.`}
                  </p>
                )}
                {canGoDown && drop && me.points > drop.points && (
                  <p className="tb-sub">{me.points - drop.points} clear of the drop.</p>
                )}
                {run.length > 0 && formChips(run, 'tb-form big')}
              </div>
            )
          })()}

          {/*
            WHAT THE SEASON PAYS, INCLUDING WHAT HIS OWN PLACE PAYS (114).
            Every place from 1st to 20th is paid, so his own place is shown
            where it is not already one of the three above. The amounts are
            the same table the game pays by (lib/prizes.ts).
          */}
          <div className="txg-card">
            <p className="txg-lab">What {tier || 'this division'} pays</p>
            <ul className="tb-pays">
              <li><span>Champions</span><b className="gold">{fmt(prize[0])}</b></li>
              <li><span>Second</span><b>{fmt(prize[1])}</b></li>
              <li><span>Third</span><b>{fmt(prize[2])}</b></li>
              {me && at >= 3 && at < prize.length && (
                <li className="you"><span>{ordinal(at + 1)}, where you are</span><b>{fmt(prize[at])}</b></li>
              )}
              <li><span>20th</span><b>{fmt(prize[19])}</b></li>
              <li className="rule"><span>A win</span><b>{fmt(Math.round(3000 * scale))}</b></li>
              <li><span>A draw</span><b>{fmt(Math.round(1000 * scale))}</b></li>
            </ul>
            <p className="tb-sub">
              Every place from 1st to 20th is paid at the end of each season, to managed clubs.
              {me && !me.eligible && ' Yours is paid in proportion to the fixtures your own squad has played.'}
            </p>
          </div>

          <p className="tb-notes">
            Level on points is split by goal difference, then goals scored.
            {/* SAID IN WORDS, not left as a letter nobody can look up. */}
            {anyForfeits && (
              <>
                {' '}<b>F</b> counts fixtures neither club could field a side for. They count as
                played, but as neither a win, a draw nor a loss, and neither club takes a point
                from one.
              </>
            )}
          </p>
        </aside>
      </div>
    </main>
  )
}

const css = `
/* ==========================================================================
   League table, Night, landscape (December 2026). The standings fill the
   left and scroll inside their card; where you are and what the season pays
   sit on the right. The leaderboard uses the same frame.
   ========================================================================== */
main.tb { height: 100dvh; display: flex; flex-direction: column; gap: .75rem; }
main.tb .txg-head { margin-bottom: 0; flex: none; }
.tb-headtext { min-width: 0; }
.tb-headtext .txg-sub { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; line-height: 1.3; }
main.tb .txg-headside { flex: none; flex-wrap: nowrap; }
.tb-body { flex: 1; min-height: 14rem; display: grid; grid-template-columns: minmax(0, 1fr) minmax(14rem, 19rem); gap: .75rem; }

.tb-pick { display: flex; align-items: center; gap: .4rem; font-size: .8125rem; color: var(--tx-muted); }
.tb-pick select {
  min-height: 2.5rem; max-width: 13rem; padding: 0 .6rem; border-radius: .625rem; border: 1px solid var(--tx-rule);
  background: var(--tx-sunk); color: var(--tx-text); font: 600 .875rem var(--tx-body);
}

/* ------------------------------------------------------------ the card */
.tb-card { min-height: 0; display: flex; flex-direction: column; padding: .625rem .625rem .5rem; }
.tb-scroll { flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; }
.tb-tools { display: flex; flex-wrap: wrap; gap: .5rem; padding: .25rem .25rem .625rem; }
.txg-seg.small > button { min-height: 2rem; padding: 0 .75rem; font-size: .8125rem; }
.tb-quiet { margin: .5rem .5rem; color: var(--tx-muted); font-size: .9375rem; }
.tb-newmgr {
  flex: none; margin: 0 0 .5rem; padding: .45rem .7rem; border-radius: .5rem;
  background: var(--tx-sunk); color: var(--tx-muted); font-size: .75rem; line-height: 1.4;
}
.tb-newmgr b { color: var(--tx-text); font-weight: 600; }

.tb-table { width: 100%; border-collapse: separate; border-spacing: 0 1px; table-layout: fixed; font-size: .875rem; }
.tb-table th {
  position: sticky; top: 0; z-index: 1; background: var(--tx-panel);
  height: 1.625rem; padding: 0 .3rem; font: 600 .75rem/1 var(--tx-body); color: var(--tx-muted); text-align: left;
}
.tb-table td { height: 1.5rem; padding: 0 .3rem; white-space: nowrap; font-variant-numeric: tabular-nums; }
.tb-table th.num, .tb-table td.num { width: 2.6rem; text-align: center; }
.tb-table th.wide, .tb-table td.wide { width: 4.25rem; }
.tb-table th.pos, .tb-table td.pos { width: 2.75rem; padding-left: .75rem; text-align: left; font-weight: 700; }
.tb-table th.pts { width: 3.25rem; }
.tb-table td.pts { font-weight: 700; }
.tb-table th.pts.wide { width: 4.75rem; }
.tb-table th.formhead { width: 8.75rem; padding-left: .5rem; }
.tb-table td.formcell { padding-left: .5rem; }
.tb-table td:first-child { border-radius: .375rem 0 0 .375rem; }
.tb-table td:last-child { border-radius: 0 .375rem .375rem 0; }
.tb-table tbody tr:nth-child(odd) td { background: var(--tx-panel2); }
.tb-table tbody tr.up td { background: #1E3553; }
.tb-table tbody tr.up td:first-child { box-shadow: inset 3px 0 0 var(--tx-good); }
.tb-table tbody tr.up.faded td { background: rgba(30, 53, 83, .45); }
.tb-table tbody tr.up.faded td:first-child { box-shadow: inset 3px 0 0 rgba(124, 196, 250, .35); }
.tb-table tbody tr.mine td { background: #3A2C6B; }
.tb-table tbody tr.mine td.pos { color: var(--tx-accent); }
.tb-table tbody tr.mine .tb-text { font-weight: 700; }
.tb-table tbody tr:hover td { background: #2E2452; }

.tb-name { display: flex; align-items: center; gap: .5rem; min-width: 0; }
.tb-dot { flex: none; width: .625rem; height: .625rem; border-radius: 50%; box-shadow: 0 0 0 1px rgba(255, 255, 255, .15); }
.tb-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-weight: 500; }
main.tb a.tb-clublink { color: var(--tx-text); text-decoration: none; }
main.tb a.tb-clublink:hover { color: var(--tx-accent); text-decoration: underline; }
.tb-tag {
  flex: none; font: 700 .625rem/1 var(--tx-cond); letter-spacing: .05em; text-transform: uppercase;
  padding: .2rem .35rem; border-radius: .25rem; background: var(--tx-sunk); color: var(--tx-muted);
}

.tb-form { display: inline-flex; gap: .2rem; vertical-align: middle; }
.tb-form .txg-res { width: 1.25rem; height: 1.125rem; border-radius: .25rem; font-size: .6875rem; font-style: normal; }
.tb-form.big { margin-top: .25rem; }
.tb-form.big .txg-res { width: 1.625rem; height: 1.5rem; font-size: .8125rem; }

.tb-key { flex: none; display: flex; flex-wrap: wrap; gap: .4rem 1.25rem; margin: 0; padding: .5rem .75rem 0; font-size: .8125rem; color: var(--tx-muted); }
.tb-key span { display: inline-flex; align-items: center; gap: .4rem; }
.tb-key i { width: .75rem; height: .75rem; border-radius: .2rem; }
.tb-key i.up { background: #1E3553; box-shadow: inset 3px 0 0 var(--tx-good); }
.tb-key i.mine { background: #3A2C6B; }
.tb-key i.faded { background: rgba(30, 53, 83, .45); box-shadow: inset 3px 0 0 rgba(124, 196, 250, .35); }

/* ------------------------------------------------------------ the rail */
.tb-side { min-height: 0; overflow-y: auto; overscroll-behavior: contain; display: flex; flex-direction: column; gap: .75rem; }
.tb-side > .txg-card { flex: none; display: flex; flex-direction: column; gap: .4rem; }
.tb-me { border-color: rgba(167, 139, 250, .45); }
.tb-pos { margin: .1rem 0 0; font: 700 2.25rem/1 var(--tx-cond); }
.tb-pos small { margin-left: .4rem; font: 500 .875rem var(--tx-body); color: var(--tx-muted); }
.tb-line { margin: 0; font-size: .9375rem; font-weight: 600; }
.tb-sub { margin: 0; font-size: .8125rem; line-height: 1.45; color: var(--tx-muted); }
.tb-pays { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .3rem; }
.tb-pays li { display: flex; justify-content: space-between; gap: .75rem; font-size: .875rem; }
.tb-pays li span { color: #D4D2E6; }
.tb-pays li b { font-weight: 700; font-variant-numeric: tabular-nums; }
.tb-pays li b.gold { color: var(--tx-coin); }
.tb-pays li.you { padding: .2rem .4rem; margin: 0 -.4rem; border-radius: .375rem; background: var(--tx-on); }
.tb-pays li.rule { margin-top: .3rem; padding-top: .45rem; border-top: 1px solid var(--tx-rule); }
.tb-notes { margin: 0; padding: 0 .25rem; font-size: .75rem; line-height: 1.45; color: var(--tx-muted); }
.tb-notes b { color: var(--tx-text); }

.tb-alone { max-width: 28rem; }

/* A short phone held sideways: the rem is small there, so rows get a little taller for a thumb. */
@media (max-height: 480px) {
  .tb-table td { height: 1.75rem; }
  .tb-newmgr { padding: .3rem .6rem; font-size: .6875rem; line-height: 1.3; }
}

/* A desktop window narrower than a phone held sideways: one column, and the
   standings swipe sideways rather than squeeze. */
@media (max-width: 720px) {
  main.tb { height: auto; min-height: 100dvh; }
  main.tb .txg-head { flex-wrap: wrap; }
  .tb-headtext .txg-sub { white-space: normal; }
  .tb-body { grid-template-columns: minmax(0, 1fr); }
  .tb-side { overflow: visible; }
  .tb-scroll { overflow-x: auto; }
  .tb-table.league { min-width: 40rem; }
}
`
