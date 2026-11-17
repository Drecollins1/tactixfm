/**
 * Tactix FM — the front door  (/)
 *
 * This used to print every club in the database as a bare list: a debugging
 * page that had quietly become the first thing anyone clicking the link would
 * see (chat 40).
 *
 * It is a door with proof: what the game is, one way in, and then the leagues
 * actually running and the matches actually played, so it is plainly alive
 * without claiming anything it cannot back up. No club list, no manager names,
 * nothing about anybody's account.
 *
 * It SELLS the game and does not disclaim it. An earlier draft ended with
 * "there is no real money in Tactix FM", which answered a question nobody
 * had asked, planted the idea rather than removing it, and made a public
 * promise Ola has no intention of keeping -- a real-money layer is coming
 * before real users arrive.
 */

import { supabase } from '../lib/supabase'
import { supabaseAdmin } from '../lib/supabaseAdmin'
import ConfirmBanner from './ConfirmBanner'
import SignedInRedirect from '../components/SignedInRedirect'

// the numbers may be a minute stale; nobody is watching them that closely
export const revalidate = 60

interface Result {
  id: string
  home: string
  away: string
  /** the score shown: the AWARDED one where a fixture was not played out */
  homeScore: number
  awayScore: number
  /**
   * A FIXTURE THAT WAS NOT PLAYED OUT (chat 60). The front page is the one
   * screen somebody reads without being signed in, so a 3-0 with nobody
   * having scored it needs a word beside it here most of all. Null on
   * every result in the game today.
   */
  forfeit?: 'home' | 'away' | 'both' | null
}

async function snapshot(): Promise<{
  leagues: number
  clubs: number
  managers: number
  played: number
  results: Result[]
}> {
  const empty = { leagues: 0, clubs: 0, managers: 0, played: 0, results: [] }

  try {
    const [leagues, clubs, managers, archived, notYetArchived, recent, recentArchived] =
      await Promise.all([
      supabase.from('leagues').select('id', { count: 'exact', head: true }),
      supabase.from('clubs').select('id', { count: 'exact', head: true }),
      supabase.from('clubs').select('id', { count: 'exact', head: true }).not('claimed_by', 'is', null),
      // MATCHES PLAYED, ACROSS BOTH TABLES.
      //
      // This used to count `matches` alone, and `matches` is not where the
      // history lives. The season rollover archives every league match and
      // deletes it as it goes, so the morning after a rollover this page
      // said "3 matches played" -- the three friendlies that were all that
      // was left -- having said 1,903 the night before.
      //
      // So: the archive, plus the completed matches that have not been
      // archived yet. The two cannot overlap, because the drain deletes
      // each row in the same step that archives it; `sim/after-the-gate.ts`
      // asserts that disjointness after every rollover rather than leaving
      // it as an assumption here.
      //
      // Friendlies are left out on purpose. The archive does not keep them
      // -- it has no is_friendly column -- so counting the live ones would
      // make the total jump by the number of friendlies and then drop back
      // at the next rollover. League matches only, and the figure can then
      // only ever climb.
      // Counted through the SERVICE ROLE, not the anon client the rest of
      // this function uses, because `match_archive` has no public read
      // policy: to anon it is not an error, it is a count of zero. Read it
      // with `supabase` here and this page says "0 matches played" and then
      // hides its whole proof block, which is worse than the bug being
      // fixed. The alternative was an RLS policy opening the archive to the
      // public, which is a database change; this is a code change, and it
      // keeps the archive closed.
      //
      // This is a server component, so the key never reaches a browser.
      //
      // THE LINE THIS COMMENT USED TO DRAW, AND WHY IT MOVED (chat 59).
      // It said: keep the admin client to this ONE head-count, because the
      // only safe thing to ask a client that bypasses RLS for, on a page
      // served to strangers, is a number with no rows attached. That was
      // right about the danger and too strict about the remedy -- LATEST
      // RESULTS below had the identical bug and could not be fixed under
      // it. The rule now is narrower and holds the same ground: the admin
      // client may be asked for a count, or for the five columns this page
      // already prints in public from `matches` through the anon client --
      // two club names, two scores and a date. Nothing is published that
      // was not published already; only the table it is read from changed.
      supabaseAdmin.from('match_archive').select('id', { count: 'exact', head: true }),
      supabase
        .from('matches')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'completed')
        .eq('is_friendly', false),
      /**
       * LATEST RESULTS, FROM BOTH TABLES, for the same reason the count is.
       *
       * This read `matches` alone and inherited the whole of the bug above:
       * the rollover archives every league match and deletes it, so the
       * morning after one this list held whatever friendlies happened to be
       * lying about -- three of them, in season 11 -- and after a rollover
       * with no friendlies it would have held nothing at all. The number
       * directly above it said 1,903. Nobody caught it because it heals as
       * the new season is played.
       *
       * Six from each side and six kept after merging: the newest six
       * overall cannot contain more than six from either table, so asking
       * for six of each is enough however the rollover falls between them.
       *
       * FRIENDLIES ARE LEFT OUT HERE TOO, which they were not before. The
       * count above excludes them, so a list that included them would show
       * matches that are not among the matches it claims were played. They
       * are also the one kind that cannot survive a rollover -- the archive
       * has no is_friendly column and does not keep them -- so including
       * them is what made the list look right until the night it did not.
       */
      supabase
        .from('matches')
        .select('id, home_club_id, away_club_id, home_score, away_score, match_date, forfeit, awarded_home, awarded_away')
        .eq('status', 'completed')
        .eq('is_friendly', false)
        .order('match_date', { ascending: false })
        .limit(6),
      supabaseAdmin
        .from('match_archive')
        .select('id, home_name, away_name, home_score, away_score, played_at, forfeit, awarded_home, awarded_away')
        .order('played_at', { ascending: false })
        .limit(6),
    ])

    const rows = recent.data ?? []
    const ids = Array.from(
      new Set(rows.flatMap((m) => [m.home_club_id, m.away_club_id])),
    )

    /**
     * Only the live rows need this. The archive carries `home_name` and
     * `away_name` as they stood on the day, which is the better answer as
     * well as the cheaper one: a club that has since been renamed, or
     * handed to a new manager who renamed it, keeps the name it played
     * under rather than borrowing today's.
     */
    const names = new Map<string, string>()
    if (ids.length > 0) {
      const { data: clubRows } = await supabase.from('clubs').select('id, name').in('id', ids)
      for (const c of clubRows ?? []) names.set(c.id as string, c.name as string)
    }

    /** both tables, newest first, six kept */
    const merged: (Result & { at: number })[] = [
      // the AWARDED score where there is one: a match abandoned at 2-1 is
      // a 3-0 in the table, and the front page must agree with the table
      ...rows.map((m) => ({
        id: m.id as string,
        home: names.get(m.home_club_id as string) ?? '',
        away: names.get(m.away_club_id as string) ?? '',
        homeScore: Number(m.awarded_home ?? m.home_score ?? 0),
        awayScore: Number(m.awarded_away ?? m.away_score ?? 0),
        forfeit: (m.forfeit ?? null) as 'home' | 'away' | 'both' | null,
        at: new Date(String(m.match_date)).getTime(),
      })),
      ...(recentArchived.data ?? []).map((m) => ({
        id: m.id as string,
        home: String(m.home_name ?? ''),
        away: String(m.away_name ?? ''),
        homeScore: Number(m.awarded_home ?? m.home_score ?? 0),
        awayScore: Number(m.awarded_away ?? m.away_score ?? 0),
        forfeit: (m.forfeit ?? null) as 'home' | 'away' | 'both' | null,
        at: new Date(String(m.played_at)).getTime(),
      })),
    ]
      .filter((r) => r.home && r.away && Number.isFinite(r.at))
      .sort((a, b) => b.at - a.at)
      .slice(0, 6)

    return {
      leagues: leagues.count ?? 0,
      clubs: clubs.count ?? 0,
      managers: managers.count ?? 0,
      played: (archived.count ?? 0) + (notYetArchived.count ?? 0),
      // `at` was only ever for the sort; it does not belong in the shape the
      // page renders.
      results: merged.map(({ at: _at, ...r }) => r),
    }
  } catch {
    // the door still opens even if nothing can be counted
    return empty
  }
}

export default async function Home() {
  const { leagues, clubs, managers, played, results } = await snapshot()
  const n = (x: number) => x.toLocaleString('en-GB')

  return (
    <main className="ce-page">
      <style>{css}</style>

      <div className="ce-frame">
        <p className="ce-mark">Tactix FM</p>

        {/* Supabase sends people here after they click the link in their
            email, with the answer hidden after a # that only the browser can
            read. Without this the page said nothing at all and a confirmed
            manager had no idea it had worked (chat 40). */}
        <ConfirmBanner />

        {/* already signed in on this phone: straight to the club (chat 42) */}
        <SignedInRedirect />

        <h1 className="ce-title">
          Take a club.
          <br />
          Win the league.
        </h1>

        <p className="ce-lede">
          Take over a club, pick your eleven and choose your shape and your
          tactic. Then watch your match play out live in six minutes — and change
          it while it runs.
        </p>

        <ul className="ce-points">
          <li>
            <b>A full season every week.</b> Six matches a day, kicking off
            morning to night.
          </li>
          <li>
            <b>Manage it as it happens.</b> Switch tactic, change shape, bring
            on a substitute — mid-match, against a manager doing the same.
          </li>
          <li>
            <b>Win and build.</b> Win to earn coins, sign better players, and go
            up a division.
          </li>
        </ul>

        <div className="ce-doors">
          <a className="ce-go" href="/signup">
            Take over a club
          </a>
          {/*
            THE DOOR FOR SOMEBODY NOT READY TO HAND OVER AN EMAIL (Ola, 17
            November). A demo club, a match already kicking off and the four
            screens a manager lives in, with no login or signup in between.
            Secondary on purpose: taking over a club is what this page is
            for, and the preview is how somebody decides they want one.
          */}
          <a className="ce-alt" href="/look-around">
            Have a look around
          </a>
        </div>

        <p className="ce-already">
          Already have one? <a href="/login">Sign in</a>.
        </p>

        {played > 0 && (
          <>
            <div className="ce-proof">
              <div>
                <b>{n(leagues)}</b>
                <span>{leagues === 1 ? 'league' : 'leagues'} running</span>
              </div>
              <div>
                <b>{n(managers)}</b>
                <span>{managers === 1 ? 'club managed' : 'clubs managed'}</span>
              </div>
              <div>
                <b>{n(played)}</b>
                <span>matches played</span>
              </div>
            </div>

            {results.length > 0 && (
              <section className="ce-latest">
                {/*
                  "league", because the list no longer holds friendlies and
                  the heading should say so rather than leave a manager
                  wondering where his friendly went (Ola, chat 59).
                */}
                <h2>Latest league results</h2>
                <ul>
                  {results.map((r) => (
                    <li key={r.id}>
                      <span className="ce-home">{r.home}</span>
                      <span className="ce-score">
                        {r.homeScore}&ndash;{r.awayScore}
                        {/*
                          A 3-0 nobody scored, or a 0-0 that is not a draw.
                          Three letters rather than a sentence, because this
                          list is six lines on a phone -- but the title
                          carries the whole of it for anyone who taps or
                          hovers (chat 60).
                        */}
                        {r.forfeit && (
                          <small
                            className="ce-awarded"
                            title={
                              r.forfeit === 'both'
                                ? 'Neither club could field a side. No points to either, and this is not a draw.'
                                : 'Awarded: one club could not field a side.'
                            }
                          >
                            {r.forfeit === 'both' ? 'n/p' : 'awd'}
                          </small>
                        )}
                      </span>
                      <span className="ce-away">{r.away}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}

        <p className="ce-foot">
          Tactix FM is free to play.
          {clubs > 0 && ` ${n(clubs)} clubs in the world so far.`}
        </p>
      </div>
    </main>
  )
}

const css = `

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
  margin: 0 0 3rem;
}

.ce-title {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: clamp(2.6rem, 12vw, 3.4rem);
  line-height: 0.95;
  letter-spacing: -0.01em;
  margin: 0 0 1rem;
}

.ce-lede {
  font-size: 1.02rem;
  line-height: 1.55;
  color: var(--muted);
  margin: 0 0 2.25rem;
  max-width: 38ch;
}

.ce-points {
  list-style: none;
  margin: 0 0 2.25rem;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
}

.ce-points li {
  font-size: 0.95rem;
  line-height: 1.5;
  color: var(--muted);
  padding-left: 0.9rem;
  border-left: 2px solid var(--rule);
}

.ce-points b {
  color: var(--cream);
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 1.02rem;
}

.ce-doors { display: flex; gap: 0.6rem; }

/*
  TWO DOORS, AND THE FIRST ONE STAYS THE BIGGER. Side by side they fit a
  desktop; on a phone "Take over a club" wraps to two lines beside a
  secondary that does not, which reads as the smaller of the two. So under
  30rem they stack, full width, in the order they matter.
*/
@media (max-width: 30rem) {
  .ce-doors { flex-direction: column; }
  .ce-alt { flex: 1; }
}

/* what happened when you clicked the link in your email (chat 40) */
.ce-banner {
  margin: 0 0 2rem;
  padding: 0.85rem 1rem;
  background: var(--raised);
  border: 1px solid var(--rule);
  border-left: 2px solid var(--lamp);
  border-radius: 4px;
  font-size: 0.92rem;
  line-height: 1.5;
  color: var(--muted);
}
.ce-banner.good { border-left-color: #2E7D52; }
.ce-banner b { color: var(--cream); font-weight: 600; }
.ce-banner a {
  display: inline-block;
  margin-left: 0.4rem;
  color: var(--lamp);
  font-weight: 600;
}

.ce-already {
  margin: 1rem 0 0;
  font-size: 0.9rem;
  color: var(--muted);
}
.ce-already a { color: var(--lamp); }

.ce-go {
  flex: 1;
  background: var(--lamp);
  color: #14100A;
  border: 0;
  border-radius: 2px;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.2rem;
  padding: 0.95rem 1rem;
  text-align: center;
  text-decoration: none;
}

.ce-alt {
  flex: none;
  background: transparent;
  color: var(--cream);
  border: 1px solid var(--rule);
  border-radius: 2px;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.2rem;
  padding: 0.95rem 1.4rem;
  text-align: center;
  text-decoration: none;
}

.ce-go:focus-visible, .ce-alt:focus-visible { outline: 2px solid var(--cream); outline-offset: 3px; }

.ce-proof {
  display: flex;
  gap: 0.6rem;
  margin: 2.75rem 0 0;
  padding-top: 1.5rem;
  border-top: 1px solid var(--rule);
}

.ce-proof div { flex: 1; }

.ce-proof b {
  display: block;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.7rem;
  line-height: 1.1;
  color: var(--lamp);
}

.ce-proof span {
  font-size: 0.78rem;
  line-height: 1.3;
  color: var(--muted);
  display: block;
  margin-top: 0.15rem;
}

.ce-latest { margin-top: 2.25rem; }

.ce-latest h2 {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.78rem;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
  margin: 0 0 0.5rem;
}

.ce-latest ul { list-style: none; margin: 0; padding: 0; }

.ce-latest li {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.5rem 0;
  border-bottom: 1px solid var(--rule);
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.95rem;
}

.ce-latest li:last-child { border-bottom: 0; }

.ce-home { flex: 1; text-align: right; min-width: 0; }
.ce-away { flex: 1; min-width: 0; }

/* the tag beside an awarded score. Quiet: it is a footnote, not a result. */
.ce-awarded {
  margin-left: 0.3rem;
  font-size: 0.65rem;
  font-weight: 600;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  color: #9A8F7C;
  cursor: help;
}

.ce-score {
  flex: none;
  color: var(--lamp);
  font-weight: 700;
  padding: 0.05rem 0.45rem;
  background: var(--raised);
  border-radius: 3px;
}

.ce-foot {
  margin: 2.5rem 0 0;
  font-size: 0.85rem;
  line-height: 1.55;
  color: var(--muted);
}
`
