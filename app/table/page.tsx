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
  formByClub, formLabel, FORM_COLOUR, type Result, type PlayedMatch,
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

  return (
    <main className="tb-page">
      <style>{css}</style>

      <div className="ce-frame">
        <p className="ce-mark">Tactix FM</p>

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
        ) : view === 'board' ? (
          <>
            <div className="ce-switch" role="tablist">
              <button role="tab" aria-selected={false} onClick={() => setView('league')}>League</button>
              <button role="tab" aria-selected className="on">Leaderboard</button>
            </div>

            <h1 className="ce-title">Leaderboard</h1>

            <div className="ce-switch small" role="tablist">
              <button role="tab" aria-selected={who === 'players'} className={who === 'players' ? 'on' : ''} onClick={() => setWho('players')}>
                Players
              </button>
              <button role="tab" aria-selected={who === 'managers'} className={who === 'managers' ? 'on' : ''} onClick={() => setWho('managers')}>
                Managers
              </button>
            </div>

            {who === 'players' ? (
              <>
                <p className="ce-lede">
                  Your league, season {board?.seasonNumber ?? ''}. Counted after every match.
                </p>
                <div className="ce-switch small" role="tablist">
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
                {boardError ? (
                  <p className="ce-lede">{boardError}</p>
                ) : !board ? (
                  <p className="ce-lede">Loading the leaderboard.</p>
                ) : board.leaders[stat].length === 0 ? (
                  <p className="ce-lede">Nobody yet. The first match of the season fills this in.</p>
                ) : (
                  <table className="ce-table board">
                    <thead>
                      <tr>
                        <th className="num">#</th>
                        <th>Player</th>
                        <th className="num">Apps</th>
                        <th className="num pts">{stat === 'goals' ? 'Goals' : stat === 'assists' ? 'Assists' : 'Clean'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {board.leaders[stat].map((r, i) => (
                        <tr key={`${r.name}-${r.club}-${i}`} className={r.mine ? 'mine' : ''}>
                          <td className="num pos">{i + 1}</td>
                          <td className="club">
                            <span className="dot" style={{ background: r.badge ?? '#26372D' }} />
                            {r.name}
                            <span className="ce-tag">{r.club}</span>
                          </td>
                          <td className="num">{r.apps}</td>
                          <td className="num pts">{r.count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            ) : (
            <>
            <p className="ce-lede">
              Every manager in the game.{' '}
              {boardTab === 'season'
                ? `Season ${board?.seasonNumber ?? ''}, by points per game so every division counts the same.`
                : 'Every season played: titles, then promotions, then top-three finishes.'}
            </p>

            <div className="ce-switch small" role="tablist">
              <button
                role="tab"
                aria-selected={boardTab === 'season'}
                className={boardTab === 'season' ? 'on' : ''}
                onClick={() => setBoardTab('season')}
              >
                This season
              </button>
              <button
                role="tab"
                aria-selected={boardTab === 'allTime'}
                className={boardTab === 'allTime' ? 'on' : ''}
                onClick={() => setBoardTab('allTime')}
              >
                All time
              </button>
            </div>

            {boardError ? (
              <p className="ce-lede">{boardError}</p>
            ) : !board ? (
              <p className="ce-lede">Loading the leaderboard.</p>
            ) : boardTab === 'season' ? (
              <table className="ce-table board">
                <thead>
                  <tr>
                    <th className="num">#</th>
                    <th>Club</th>
                    <th className="num">P</th>
                    <th className="num">GD</th>
                    <th className="num pts">Per game</th>
                  </tr>
                </thead>
                <tbody>
                  {board.season.map((r, i) => (
                    <tr key={`${r.club}-${i}`} className={r.manager ? 'mine' : ''}>
                      <td className="num pos">{r.played > 0 ? i + 1 : '–'}</td>
                      <td className="club">
                        <span className="dot" style={{ background: r.badge ?? '#26372D' }} />
                        {r.club}
                        <span className="ce-tag">{r.tier}</span>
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
              <p className="ce-lede">No season has finished yet. The first rollover fills this in.</p>
            ) : (
              <table className="ce-table board">
                <thead>
                  <tr>
                    <th className="num">#</th>
                    <th>Club</th>
                    <th className="num" title="Titles">T</th>
                    <th className="num" title="Promotions">Up</th>
                    <th className="num" title="Top-three finishes">Top 3</th>
                    <th className="num pts">Per game</th>
                  </tr>
                </thead>
                <tbody>
                  {board.allTime.map((r, i) => (
                    <tr key={`${r.club}-${i}`} className={r.manager ? 'mine' : ''}>
                      <td className="num pos">{i + 1}</td>
                      <td className="club">
                        <span className="dot" style={{ background: r.badge ?? '#26372D' }} />
                        {r.club}
                        <span className="ce-tag">
                          {r.seasons} {r.seasons === 1 ? 'season' : 'seasons'}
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

            <p className="ce-note">
              The top three in every division are paid at the end of each season.
            </p>
            </>
            )}
          </>
        ) : (
          <>
            <div className="ce-switch" role="tablist">
              <button role="tab" aria-selected className="on">League</button>
              <button role="tab" aria-selected={false} onClick={() => setView('board')}>Leaderboard</button>
            </div>

            <h1 className="ce-title">{shown?.name ?? league.name}</h1>

            {leagues.length > 1 && (
              <p className="ce-pick">
                <label htmlFor="division">Division</label>
                <select
                  id="division"
                  value={showing ?? league.id}
                  onChange={(e) => setShowing(e.target.value)}
                >
                  {leagues.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                      {l.id === league.id ? ' (yours)' : ''}
                    </option>
                  ))}
                </select>
              </p>
            )}

            {/*
              The "New -- tap a club" banner is gone (chat 89). It was put
              here in chat 42 because nobody could find that a club name
              opens its squad; the Market and Offers redesign has since made
              bidding findable on its own, so the announcement had outlived
              itself. Tapping a club still does exactly what it did -- the
              link is on the club name in every row, a few lines below.
            */}
            <p className="ce-worth">
              <b>{tier || 'This division'}</b> pays {fmt(prize[0])} to the champions,{' '}
              {fmt(prize[1])} for second and {fmt(prize[2])} for third. Every place
              pays something, down to {fmt(prize[19])} for 20th. A win is worth{' '}
              {fmt(Math.round(3000 * scale))} coins, a draw {fmt(Math.round(1000 * scale))}.
            </p>

            <p className="ce-lede">
              {rule} AI clubs and new managers stay where they are this week.
              {!anyPlayed && ' No matches played yet.'}
            </p>

            {/*
              THE DESKTOP RAIL (chat 90). Two columns once there is room:
              the standings on the left, and on the right the things a
              manager reads the table FOR -- where he is, and what the
              season pays. Everything in it is already on this page; no new
              statistic, query or rule.

              It is desktop only. On a phone the rule and the prize line
              already sit above the table, and the mobile layout was signed
              off as it stands.
            */}
            <div className="tb-split">
            <div className="tb-main">
            {/*
              SAY THAT IT SWIPES (chat 91). The standings are 480px wide
              and a phone shows about 328 of them, so goal difference and
              form sit off the right edge with nothing to suggest they are
              there. Ola found the same thing on the leaderboard and had to
              zoom out to read it.

              Only below 60rem, where the box actually overflows: above
              that the whole table fits and the line would be a lie.
            */}
            {/*
              WHAT THE BADGE MEANS, TO WHOEVER IS READING (Ola, 14 November).
              Directly above the standings, not under them and not behind a
              tap: a reader who sees "New Manager" in the table has the
              reason in view without scrolling past the table first.

              It appears only when the displayed table actually contains
              such a club, so a division of established managers carries no
              paragraph explaining something it does not show.

              It says what is kept as well as what is lost. "Prizes" on its
              own reads as though the coins had stopped, and they have not:
              match earnings are paid per win and per draw exactly as usual,
              and since 114 the prize itself is reduced, not withheld.
            */}
            {/*
              AND WHAT A NEW MANAGER IS NOW PAID (114). This paragraph used to
              say such a club could not "receive end-of-season league prizes
              this season", which was true and was a cliff: a squad registered
              four hours and fifty-two minutes after the first kickoff cost a
              whole prize. The prize is now paid in proportion to the fixtures
              the manager's own squad played. Promotion is unchanged -- that
              still waits for a full season -- so the two are no longer the
              same sentence.
            */}
            {anyIneligible && (
              <p className="tb-newmgr">
                Clubs marked &lsquo;New Manager&rsquo; joined after this season
                began. They play and earn match coins as usual, and their
                end-of-season prize is paid in proportion to the fixtures their
                own squad played. Promotion still waits for their first full
                season.
              </p>
            )}

            <p className="tb-swipe" aria-hidden="true">Swipe the table for goal difference and form &rarr;</p>
            <div className="ce-tablewrap">
            <table className={anyForfeits ? 'ce-table has-forfeits' : 'ce-table'}>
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
                  {/*
                    THE COLUMN ONLY EXISTS WHEN IT HAS TO, AND IT GOES
                    AFTER THE POINTS (chat 60).

                    A double forfeit is counted in P but is not a W, a D
                    or an L, so without this the row does not add up and a
                    manager is left working out where his missing match
                    went.

                    It sat between L and GD first, which is where it
                    belongs by meaning -- and on a 375px phone that cost
                    more than it was worth. The table's width is a fixed
                    floor, so the new column did not widen it: it packed
                    the others tighter, and the sticky club name swallowed
                    all but 4px of P. Widening the floor to fit fixed that
                    and pushed Pts off the edge instead. Trading a hidden
                    P for a hidden Pts is not a fix.

                    So it goes here, into the part of the row that already
                    needs a swipe to reach, beside Form. P W D L GD Pts sit
                    exactly where they sit today, at exactly today's
                    widths, forfeits or none.
                  */}
                  {anyForfeits && (
                    <th
                      className="num"
                      title="Forfeits: fixtures neither club could field a side for"
                    >
                      F
                    </th>
                  )}
                  {/* last five, newest on the right (chat 85) */}
                  <th className="formhead">Form</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const pos = i + 1
                  const mine = club?.id === r.clubId
                  // THE ZONE IS MARKED, NOT JUST THE CLUB (chat 42, Ola:
                  // "nothing beside top 3 clubs"). Every club in a promotion
                  // or relegation place gets the edge; one that cannot take it
                  // -- an AI club, or a manager who joined this week -- gets a
                  // faded one, so the places are visible and the rule is still
                  // honest.
                  const up = anyPlayed && canGoUp && pos <= PROMOTED
                  // No relegation marks (chat 42, Ola): going down is in the
                  // line above the table, and a red edge on the bottom rows
                  // said nothing a manager wanted to look at.
                  const down = false && canGoDown && pos > rows.length - RELEGATED
                  const faded = up && !r.eligible
                  const gd = r.goalsFor - r.goalsAgainst

                  return (
                    <tr
                      key={r.clubId}
                      className={[
                        mine ? 'mine' : '',
                        up ? 'up' : '',
                        down ? 'down' : '',
                        faded ? 'faded' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      <td className="num pos">{anyPlayed ? pos : '–'}</td>
                      <td className="club">
                        <span
                          className="dot"
                          style={{ background: r.badge ?? '#26372D' }}
                        />
                        {/* every club opens (chat 42): its squad, and an offer
                            for any man in it */}
                        <a className="ce-clublink" href={`/club/${r.clubId}`}>
                          {r.name}
                        </a>
                        {/* AFTER THE NAME (Ola, 14 November: it must read
                            "OBI New Manager", not "New Manager OBI"). It had
                            been moved in front of the name; this puts it back
                            where it was, with the wrapping rule below that
                            goes with it. */}
                        {r.human && !r.eligible && (
                          <span className="ce-tag">New Manager</span>
                        )}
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
                      {anyForfeits && <td className="num">{r.forfeited}</td>}
                      {/*
                        A club with fewer than five shows what it has; one
                        with none shows nothing at all rather than five
                        empty boxes pretending to be a record.
                      */}
                      <td className="formcell">
                        <span className="ce-form" aria-label={formLabel(form.get(r.clubId) ?? [])}>
                          {(form.get(r.clubId) ?? []).map((g, k) => (
                            <i
                              key={k}
                              aria-hidden="true"
                              style={{ background: FORM_COLOUR[g].bg, color: FORM_COLOUR[g].fg }}
                            >
                              {g}
                            </i>
                          ))}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            </div>
            </div>{/* end of tb-main */}

            <aside className="tb-rail" aria-label="Your league at a glance">
              {(() => {
                const at = rows.findIndex((r) => r.clubId === club?.id)
                if (at < 0 || !anyPlayed) return null
                const me = rows[at]
                const gd = me.goalsFor - me.goalsAgainst
                const run = form.get(me.clubId) ?? []
                const above = at > 0 ? rows[at - 1] : null
                const drop = rows[rows.length - RELEGATED]
                return (
                  <>
                    <div className="tb-card lamp">
                      <p className="tb-cardh">YOUR POSITION</p>
                      <p className="tb-pos">
                        {at + 1}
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
                        <p className="tb-sub">
                          {me.points - drop.points} clear of the drop.
                        </p>
                      )}
                      {run.length > 0 && (
                        <p className="tb-form" aria-label={formLabel(run)}>
                          {run.map((g, k) => (
                            <i
                              key={k}
                              aria-hidden="true"
                              style={{ background: FORM_COLOUR[g].bg, color: FORM_COLOUR[g].fg }}
                            >
                              {g}
                            </i>
                          ))}
                        </p>
                      )}
                    </div>

                    {/*
                      WHAT THE SEASON PAYS, INCLUDING WHAT HIS OWN PLACE PAYS
                      (114). Every place from 1st to 20th is paid now, so the
                      card's job has changed: the top three are no longer the
                      only figures on it that can ever apply to the reader.
                      His own place is shown where it is not already in the
                      three above, which is the one line that makes the rest
                      of the table mean anything to him.

                      No new query: `at` is the index this rail is already
                      built from, and the amount is the same table the game
                      pays by.
                    */}
                    <div className="tb-card">
                      <p className="tb-cardh">WHAT THE SEASON PAYS</p>
                      <ul className="tb-pays">
                        <li><span>Champions</span><b className="gold">{fmt(prize[0])}</b></li>
                        <li><span>Second</span><b>{fmt(prize[1])}</b></li>
                        <li><span>Third</span><b>{fmt(prize[2])}</b></li>
                        {at >= 3 && at < prize.length && (
                          <li><span>{ordinal(at + 1)}, where you are</span><b>{fmt(prize[at])}</b></li>
                        )}
                        <li className="rule"><span>A win</span><b>{fmt(Math.round(3000 * scale))}</b></li>
                        <li><span>A draw</span><b>{fmt(Math.round(1000 * scale))}</b></li>
                      </ul>
                      <p className="tb-sub">
                        Every place from 1st to 20th is paid at the end of each
                        season, to managed clubs.
                        {!me.eligible && ' Yours is paid in proportion to the'
                          + ' fixtures your own squad has played.'}
                      </p>
                    </div>
                  </>
                )
              })()}
            </aside>
            </div>{/* end of tb-split */}

            {/* What the coloured edges mean (chat 42, Ola). Only managed clubs
                that are eligible are marked: an AI club top of the league does
                not go up, so it carries no mark. */}
            {anyPlayed && (
              <p className="ce-key">
                {canGoUp && (
                  <span className="ce-keyitem">
                    <i className="up" /> promotion
                  </span>
                )}
                <span className="ce-keyitem">
                  <i className="mine" /> your club
                </span>
                {canGoUp && (
                  <span className="ce-keyitem">
                    <i className="faded" /> place held by a club that cannot go up
                  </span>
                )}
              </p>
            )}

            {/* The paragraph that used to sit here spoke to one manager in
                the second person. It now speaks to everyone, once, above the
                table -- see `anyIneligible`. Saying it in both places would
                put the same sentence twice on one screen. */}

            <p className="ce-note">
              Level on points is split by goal difference, then goals scored.
            </p>

            {/*
              SAID IN WORDS, not left as a letter nobody can look up. The
              F column is the only thing on this page that needs
              explaining, and it appears for the first time in a season in
              which somebody has already had a bad surprise.
            */}
            {anyForfeits && (
              <p className="ce-note">
                <b>F</b> counts fixtures neither club could field a side for. They
                count as played, but as neither a win, a draw nor a loss, and
                neither club takes a point from one.
              </p>
            )}
          </>
        )}
      </div>
    </main>
  )
}

const css = `
/* League / Leaderboard, and This season / All time (chat 41) */
.ce-switch {
  display: flex;
  gap: 0.35rem;
  background: var(--raised);
  border: 1px solid var(--rule);
  border-radius: 999px;
  padding: 0.25rem;
  margin: 0 0 1.5rem;
}
.ce-switch button {
  flex: 1;
  background: none;
  border: 0;
  border-radius: 999px;
  color: var(--muted);
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 1rem;
  padding: 0.55rem 0.5rem;
  cursor: pointer;
}
.ce-switch button.on { background: var(--cream); color: #14100A; }
.ce-switch.small { margin-top: -0.5rem; }
.ce-switch.small button { font-size: 0.9rem; padding: 0.4rem 0.5rem; }

/*
  OUT OF THE PHONE PANEL (chat 89).

  app/globals.css caps body > main.ce-page at 30rem above 700px on purpose:
  the game sits in a rounded panel of phone width on a dark backdrop. That is
  right for most screens and wrong for a twenty-club table, and the page
  cannot widen itself out of it -- the cap is on the PARENT, so a max-width
  here loses. At 1280px this page measured 448px wide with a media query that
  looked like it was working.

  Dashboard (tx), Squad (sq), Market (mk) and Offers (of-page) each left the
  panel with a wrapper of their own. This is the table one. Everything inside
  is unchanged: only the root class differs, and the custom properties come
  with it.
*/
.tb-page {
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

/*
  ROOM FOR TWENTY CLUBS ON A DESKTOP (chat 85). The same cap Market, Squad
  and Offers each lifted in turn; on a phone it stays, because that is where
  the measure comes from.
*/
@media (min-width: 60rem) {
  .ce-frame { max-width: 64rem; }
  .ce-title { font-size: 2.6rem; }
}

/* ---- form: the last five, newest on the right (chat 85) -------------- */

.formhead {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.72rem;
  letter-spacing: 0.06em;
  color: var(--muted);
  text-align: left;
  padding-left: 0.6rem;
}

.formcell { padding-left: 0.6rem; white-space: nowrap; }

.ce-form { display: inline-flex; gap: 2px; }

.ce-form i {
  display: inline-block;
  width: 0.95rem;
  height: 0.95rem;
  line-height: 0.95rem;
  text-align: center;
  font-style: normal;
  font-size: 0.6rem;
  font-weight: 600;
  border-radius: 2px;
}

/*
  FORM STAYS, THE TABLE SCROLLS (chat 88, Ola: "do not hide form completely
  below 23rem... use a horizontally scrollable table container rather than
  making the entire page scroll sideways").

  The first version dropped the column on a small phone, which is the one
  thing a manager cannot then get at. So the table gets a box of its own to
  scroll inside, and the two columns that say WHICH CLUB THIS IS -- the
  position and the name -- are pinned to the left so they never leave while
  the numbers slide under them.
*/
.ce-tablewrap {
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
  /* the box scrolls, not the page */
  max-width: 100%;
}

/*
  THE COLUMNS KEEP THEIR WIDTH AND THE BOX SCROLLS (chat 88).
  Without a floor the table squeezed itself into the box instead of
  scrolling: at 360px the club column came out 71px wide, "Da Newbreed FC"
  wrapped onto three lines, and rows went from 44px to 108px -- twenty of
  those is an 1,800px scroll to read a league table.
*/
/*
  THE STANDINGS ONLY (chat 91). This floor was added so twenty clubs keep
  their column widths and the BOX scrolls instead of the table squeezing.
  Unscoped it also hit .ce-table.board, which forced the leaderboard to
  480px on a 360px phone -- the player column simply absorbed the slack
  (480 less 46, 46 and 58 is the 330px cell Ola had to zoom out to read)
  and the whole page scrolled sideways with it.
*/
.ce-table:not(.board) { min-width: 30rem; }

/*
  AND ONE COLUMN MORE NEEDS ONE COLUMN MORE OF ROOM (chat 60).

  The floor above is a FIXED 480px, so an extra column does not widen the
  table -- it packs the existing ones tighter inside the same 480px. The
  club column is sticky and sized to its own content, so it does not
  shrink with the rest; it simply overlaps further. Measured at 375px on
  the real page: with an extra column at 30rem, 22 of P's 26 pixels sat
  behind the club name.

  So the table is given the width the column costs. 32rem; 33rem and above
  measured no better, because the remaining 8px of overlap is the sticky
  cell being wider than its own header and is there today without any of
  this.

  The column itself was also moved to the far right, after Pts, so that
  this extra width is spent on the part of the row a manager already has
  to swipe to -- and P, W, D, L, GD and Pts stay exactly where they are
  today. Only when the column is drawn at all, which is never in a league
  with no forfeits.
*/
.ce-table:not(.board).has-forfeits { min-width: 32rem; }

/*
  The badge and the name stay on one line. The cell used to wrap, which was
  right when the column was being squeezed -- now that the box scrolls
  instead, wrapping only pushed the name under its own badge and made the
  row half as tall again.
*/
.ce-table:not(.board) .club { white-space: nowrap; flex-wrap: nowrap; }

.ce-table:not(.board) .pos,
.ce-table:not(.board) .club {
  position: sticky;
  z-index: 1;
  /* opaque, or the scrolling numbers show through the pinned columns */
  background: var(--pitch);
}

.ce-table:not(.board) .pos { left: 0; }
.ce-table:not(.board) .club { left: 2.1rem; }

.ce-table thead .num:first-child,
.ce-table thead th:nth-child(2) {
  position: sticky;
  z-index: 2;
  background: var(--pitch);
}

.ce-table thead .num:first-child { left: 0; }
.ce-table thead th:nth-child(2) { left: 2.1rem; }

/*
  A pinned cell carries its own background, so the highlight on the
  manager's row has to be repeated here or his name scrolls out of a gold
  row onto a plain one.
*/
tr.mine .pos,
tr.mine .club {
  background: linear-gradient(90deg, #22301C33, var(--raised));
}

/* a hairline so the pinned pair reads as held, not as part of the numbers */
.ce-table:not(.board) .club { box-shadow: 1px 0 0 #16221B; }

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

.ce-table td.pts { font-weight: 700; font-size: 1.15rem; }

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

/* ---- the desktop rail (chat 90) ---------------------------------- */

/*
  Below 60rem there is no rail: the phone layout was signed off as it is,
  and the rule and the prize line already sit above the table there.
*/
.tb-rail { display: none; }

@media (min-width: 60rem) {
  .tb-split { display: flex; align-items: flex-start; gap: 1.5rem; }
  .tb-main { flex: 999 1 38rem; min-width: 0; }
  .tb-rail { display: flex; flex: 1 1 17rem; min-width: 16rem; flex-direction: column; gap: 0.85rem; position: sticky; top: 1.5rem; }
  /* the prize line moves into the rail, so it is not said twice */
  .ce-worth { display: none; }
}

/*
  THE NEW-MANAGER EXPLANATION. Loud enough to be read rather than skimmed
  past -- a left edge in the same amber the prize line uses, on the raised
  panel colour -- and quiet enough that it is plainly a note about the
  table and not a warning about the reader's own club. It sits full width
  above the standings in both layouts, and carries the same bottom margin
  the swipe hint has, so nothing below it shifts when it appears.
*/
.tb-newmgr {
  margin: 0 0 0.6rem;
  padding: 0.55rem 0.7rem;
  border-left: 3px solid #E9A13B;
  border-radius: 4px;
  background: var(--raised);
  font-size: 0.85rem;
  line-height: 1.5;
  color: var(--cream);
}

/* the swipe hint: only where the table really is wider than the screen */
.tb-swipe {
  margin: 0 0 0.4rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 0.75rem;
  letter-spacing: 0.03em;
  color: var(--muted);
}

@media (min-width: 60rem) { .tb-swipe { display: none; } }

.tb-card {
  border: 1px solid var(--rule);
  border-radius: 10px;
  background: var(--raised);
  padding: 1rem 1.1rem;
}

.tb-card.lamp { border-color: var(--lamp); }

.tb-cardh {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.72rem;
  letter-spacing: 0.08em;
  color: var(--muted);
  margin: 0 0 0.6rem;
}

.tb-card.lamp .tb-cardh { color: var(--lamp); }

.tb-pos {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 2.6rem;
  line-height: 1;
  color: var(--lamp);
  margin: 0;
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
}

.tb-pos small { font-size: 0.8rem; font-weight: 400; color: var(--muted); }

.tb-line { margin: 0.55rem 0 0; font-size: 0.92rem; }

.tb-sub { margin: 0.4rem 0 0; font-size: 0.82rem; line-height: 1.45; color: var(--muted); }

.tb-form { display: flex; gap: 3px; margin: 0.75rem 0 0; padding-top: 0.7rem; border-top: 1px solid var(--rule); }

.tb-form i {
  width: 1.15rem; height: 1.15rem; line-height: 1.15rem;
  text-align: center; font-style: normal;
  font-size: 0.68rem; font-weight: 600; border-radius: 2px;
}

.tb-pays { list-style: none; margin: 0; padding: 0; font-size: 0.9rem; }

.tb-pays li { display: flex; justify-content: space-between; gap: 1rem; padding: 0.3rem 0; }

.tb-pays li.rule { border-top: 1px solid var(--rule); margin-top: 0.35rem; padding-top: 0.6rem; }

.tb-pays span { color: var(--muted); }

.tb-pays b.gold { color: var(--lamp); }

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

/* ===========================================================================
   POLISH (chat 42)
   The table said everything it needed to and looked like a spreadsheet. Now:
   your club on a gold-edged card, promotion and relegation marked down the
   left edge in colour, round club dots, points in gold, pill switches.
   Colour only -- the rows, the order and the rules are untouched.
=========================================================================== */
.ce-switch button { border-radius: 999px; }
.ce-tag { border-radius: 999px; padding: 0.1rem 0.5rem; }

/* the division picker, and what that division is worth (chat 42) */
.ce-pick {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  margin: 0 0 0.75rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 0.85rem;
  color: var(--muted);
}

.ce-pick select {
  flex: 1;
  min-width: 0;
  background: var(--raised);
  color: var(--cream);
  border: 1px solid var(--rule);
  border-radius: 999px;
  padding: 0.4rem 0.7rem;
  font-family: inherit;
  font-size: 0.9rem;
  font-weight: 600;
}

.ce-worth {
  margin: 0 0 0.9rem;
  padding: 0.6rem 0.75rem;
  background: linear-gradient(90deg, #3A2B1233, var(--raised));
  border: 1px solid #E9A13B33;
  border-radius: 12px;
  font-size: 0.88rem;
  line-height: 1.5;
  color: var(--cream);
}

.ce-worth b { color: var(--lamp); }



.ce-clublink { color: inherit; text-decoration: none; border-bottom: 1px dotted #3C4F44; }
.ce-clublink:hover, .ce-clublink:focus-visible { color: var(--lamp); }

.ce-table th {
  font-size: 0.72rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.ce-table td { border-bottom: 1px solid #1C2A22; }

.dot {
  width: 1.15rem;
  height: 1.15rem;
  border-radius: 999px;
  box-shadow: 0 0 0 2px #0B171280;
}

/* going up, going down: a coloured edge rather than a coloured number */
tr.up td:first-child { box-shadow: inset 3px 0 0 var(--up); }
tr.down td:first-child { box-shadow: inset 3px 0 0 var(--down); }

/* your own club, unmistakable */
tr.mine td {
  background: linear-gradient(90deg, #22301C33, var(--raised));
  border-bottom-color: #E9A13B33;
}
tr.mine td:first-child { box-shadow: inset 3px 0 0 var(--lamp); }
tr.mine .pts { color: var(--lamp); }

.ce-table .pts { color: var(--cream); }

/* IT MUST FIT THE PHONE (chat 42, Ola: "overflooding to right side"). The
   points column was pushed off the right edge: eight columns, roomier dots
   and a "New manager" pill. Everything tightens, the club name wraps, and
   nothing is cut off. */
.ce-table { table-layout: fixed; }
.ce-table th, .ce-table td { padding-left: 0.15rem; padding-right: 0.15rem; }
.ce-table td { font-size: 0.95rem; }
.ce-table .num { width: 1.6rem; }
.ce-table td.pts { width: 2rem; font-size: 1.05rem; }
.ce-table .pos { width: 1.3rem; }
/*
  nowrap since chat 88: the badge used to drop above the club name on a
  narrow phone, which was the right answer while the table squeezed itself
  to fit and the wrong one now that it scrolls inside its own box.
*/
.ce-table:not(.board) .club { min-width: 9.5rem; flex-wrap: nowrap; gap: 0.35rem; }

/*
  THE "NEW MANAGER" BADGE, WHOLE (chat 98, from Ola's screenshot).

  The club cell is sticky and the table is table-layout: fixed, so the cell
  cannot grow to suit its contents -- the badge ran past the column edge and
  the scrolling P/W/D/L columns painted over the end of it. Tiki-Taka FC read
  "New manage".

  Widening the column was the other option and is worse: it pushes six
  numeric columns further right on a 360px screen for the sake of two rows in
  the table. Ola's preference, and the right one, is to put the badge under
  the name where the horizontal room is not there.

  flex-basis: 100% is what guarantees UNDER rather than over. chat 88 turned
  wrapping off because the badge "used to drop above the club name" -- with
  plain flex-wrap the dot, the name and the badge are three items sharing a
  line box and the result depends on how they happen to fit. Giving the badge
  a whole line of its own takes that choice away: it comes after the name in
  the DOM, so it lands beneath it, every time.

  The indent lines it up with the name rather than the dot. Desktop is
  untouched -- the badge has room there and stays on the one line.
*/
@media (max-width: 59.99rem) {
  .ce-table:not(.board) .club { flex-wrap: wrap; row-gap: 0.15rem; }

  .ce-table:not(.board) .club .ce-tag {
    /*
      flex-basis 100% is what puts it on its own line; max-content is what
      stops it being STRETCHED to fill that line. Without the clamp the pill
      ran the whole width of the cell and, with the indent below, 16px past
      its right edge -- the same clipping in a new place.
    */
    flex: 0 0 100%;
    max-width: max-content;
    /* the dot (0.85rem) and the gap beside it, so the badge starts where the
       club name starts */
    margin-left: calc(0.85rem + 0.35rem);
    white-space: nowrap;
  }
}
.dot { width: 0.85rem; height: 0.85rem; box-shadow: none; }
.ce-tag { font-size: 0.62rem; padding: 0.05rem 0.4rem; }

/* the key to the coloured edges */
.ce-key {
  display: flex;
  flex-wrap: wrap;
  gap: 0.9rem;
  margin: 0.8rem 0 0;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 0.78rem;
  color: var(--muted);
}

.ce-keyitem { display: flex; align-items: center; gap: 0.35rem; }

.ce-keyitem i {
  width: 3px;
  height: 0.85rem;
  border-radius: 2px;
  display: block;
}
.ce-keyitem i.up { background: var(--up); }
.ce-keyitem i.down { background: var(--down); }
.ce-keyitem i.mine { background: var(--lamp); }
.ce-keyitem i.faded { background: var(--up); opacity: 0.3; }

/* The leaderboard has wider headings than the league table -- Apps, Goals,
   Per game -- and the fixed narrow columns cut them off at both edges
   (chat 42, Ola's screenshot). Its own widths, and the tag under the name. */
.ce-table.board .num { width: 2.9rem; }
.ce-table.board .pts { width: 3.6rem; font-size: 1rem; }
.ce-table.board th { font-size: 0.68rem; }
.ce-table.board td { font-size: 0.92rem; }
.ce-table.board .club { flex-wrap: wrap; gap: 0.3rem 0.4rem; }

/* your club keeps the gold name and the warm row; the left edge belongs to
   the zone now, so both can be seen at once (chat 42) */
tr.mine td:first-child { box-shadow: none; }
tr.mine.up td:first-child { box-shadow: inset 3px 0 0 var(--up); }
tr.mine.down td:first-child { box-shadow: inset 3px 0 0 var(--down); }
tr.faded td:first-child { opacity: 0.4; }
`
