'use client'

/**
 * Tactix FM — what you are playing for  (/look-around, League)
 *
 * A manager's week is a table he is climbing and a list of kick-offs he has
 * to be there for. Both are here, for the invented division Demo City play
 * in: ten clubs, sixteen matches gone, and a run of fixtures that start
 * today.
 *
 * It is written out rather than mounting /table, which is a signed-in page
 * built around a real season's standings, archives and promotion rules. The
 * shape of what is shown is the same -- position, played, won, drawn, lost,
 * goal difference, points, and the manager's own club picked out -- because
 * that is what a league table is; the data is invented and says so.
 */

import { CLUB, TABLE, RESULTS, FIXTURES, type Row } from './demo'

const points = (r: Row) => r.won * 3 + r.drawn
const diff = (r: Row) => r.for - r.against

export default function DemoLeague({ onSeeMatch }: { onSeeMatch: () => void }) {
  const table = [...TABLE].sort(
    (a, b) => points(b) - points(a) || diff(b) - diff(a) || b.for - a.for,
  )
  const next = FIXTURES.find((f) => f.next)

  return (
    <section className="lk-area">
      <h2>League</h2>
      <p className="lk-say">
        Six matches a day and a whole season inside a week. Win and you climb;
        finish high enough and you go up a division. <b>{CLUB}</b> are fourth,
        five points off the top with six to play — which is the position most
        of a league spends its week in.
      </p>

      <div className="lk-card">
        <h3>Division 2 &middot; after 16 matches</h3>
        <table className="lk-table">
          <thead>
            <tr>
              <th className="n">#</th>
              <th>Club</th>
              <th className="n">P</th>
              <th className="n">W</th>
              <th className="n">D</th>
              <th className="n">L</th>
              <th className="n">GD</th>
              <th className="n pts">Pts</th>
            </tr>
          </thead>
          <tbody>
            {table.map((r, i) => (
              <tr key={r.club} className={r.mine ? 'mine' : undefined}>
                <td className="n">{i + 1}</td>
                <td className="club">{r.club}</td>
                <td className="n">{r.played}</td>
                <td className="n">{r.won}</td>
                <td className="n">{r.drawn}</td>
                <td className="n">{r.lost}</td>
                <td className="n">{diff(r) > 0 ? `+${diff(r)}` : diff(r)}</td>
                <td className="n pts">{points(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="lk-note">
          The top two go up. The bottom two go down. Everything in this table
          is invented for the demo.
        </p>
      </div>

      <div className="lk-card">
        <h3>Recent results</h3>
        <ul className="lk-results">
          {RESULTS.map((r, i) => (
            <li key={i}>
              <span className={`side${r.home === CLUB ? ' mine' : ''}`}>{r.home}</span>
              <b>{r.homeScore}&ndash;{r.awayScore}</b>
              <span className={`side right${r.away === CLUB ? ' mine' : ''}`}>{r.away}</span>
              <i>{r.when}</i>
            </li>
          ))}
        </ul>
      </div>

      <div className="lk-card">
        <h3>Coming up</h3>
        <ul className="lk-results">
          {FIXTURES.map((f, i) => (
            <li key={i}>
              <span className={`side${f.home === CLUB ? ' mine' : ''}`}>{f.home}</span>
              <b className="v">v</b>
              <span className={`side right${f.away === CLUB ? ' mine' : ''}`}>{f.away}</span>
              <i>{f.when}</i>
            </li>
          ))}
        </ul>
        {next && (
          <p className="lk-note">
            {next.home} v {next.away} is the one playing right now.{' '}
            <button type="button" className="lk-link" onClick={onSeeMatch}>
              Go and watch it
            </button>
            .
          </p>
        )}
      </div>
    </section>
  )
}
