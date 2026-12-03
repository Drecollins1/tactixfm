'use client'
/**
 * Tactix FM — what your squad costs  (113)
 *
 * THE STANDING FIGURE, as against the pop-up's one match. The approved rule
 * is a full season in which the bill is SHOWN everywhere before a coin is
 * taken, and "everywhere" has to include the place a manager looks when he is
 * not being shown a statement: what he pays per match, over how many men.
 *
 * IT NEVER GUESSES. Every number comes from /api/finances, which gets them
 * from the database's own functions, so the figure on the screen and the
 * figure that will be charged cannot drift apart.
 *
 * WHILE WAGES ARE OFF it says so first, in a sentence, and the bill is
 * presented as what it will cost rather than what it costs. A manager
 * budgeting against a number he is not being charged is the mistake this
 * card exists to prevent.
 *
 * HARDSHIP IS PRIVATE, which is approved: this is the manager's own screen,
 * nothing about it appears in the league table, and no other manager's screen
 * says anything about it.
 *
 * AND THE BORROWED PLAYER IS EXPLAINED IN WORDS, with the one action that
 * clears it. Relief covers a club's own players; a borrowed man was the
 * manager's choice and he can send him back early. Telling him he is
 * ineligible without telling him why, or without offering the way out, is the
 * thing the approval specifically asked not to happen.
 */

import type { FinanceStatement } from './MatchFinances'

export interface WagesCardProps {
  charging: boolean
  coins: number
  bill: number
  squadCount: number
  ownBill: number
  thresholdBill: number
  debt: number
  protectedNow: boolean
  entryBlock: string | null
  borrowed: { playerId: string; playerName: string; loanId: string | null } | null
  /** the last few settled statements, newest first (113) */
  recent?: FinanceStatement[]
  /** open one of them again, as history */
  onOpen?: (statementId: string) => void
  /** offered only when a borrowed player is what stands in the way */
  onReturn?: (loanId: string) => void
  busy?: boolean
}

const coins = (v: number) => v.toLocaleString('en-GB')

const RESULT: Record<string, string> = {
  win: 'Won', draw: 'Drew', loss: 'Lost', forfeit: 'Forfeited',
}

export default function WagesCard(p: WagesCardProps) {
  const matchesCovered = p.bill > 0 ? Math.floor(p.coins / p.bill) : null

  return (
    <section className="wg-card" aria-label="Wages">
      <h2 className="wg-h">Wages</h2>

      {!p.charging && (
        <p className="wg-banner">
          Wages are not being taken yet. This is what your squad will cost
          once they start.
        </p>
      )}

      <dl className="wg-rows">
        <div>
          <dt>{p.charging ? 'Every league match' : 'Will cost, every league match'}</dt>
          <dd>{coins(p.bill)}</dd>
        </div>
        <div>
          <dt>Players paid</dt>
          <dd>{p.squadCount}</dd>
        </div>
        {p.ownBill !== p.bill && (
          <div>
            <dt>Of that, players on loan to you</dt>
            <dd>{coins(p.bill - p.ownBill)}</dd>
          </div>
        )}
        <div>
          <dt>Your coins</dt>
          <dd>{coins(p.coins)}</dd>
        </div>
        {matchesCovered !== null && (
          <div>
            <dt>Matches your coins would cover</dt>
            <dd>{matchesCovered}</dd>
          </div>
        )}
        {p.debt > 0 && (
          <div className="wg-owed">
            <dt>Wages owed</dt>
            <dd>{coins(p.debt)}</dd>
          </div>
        )}
      </dl>

      {p.charging && p.protectedNow && (
        <div className="wg-note help">
          <strong>Your club is being helped.</strong> While your coins are
          short, your own players&apos; wages are covered up to whatever a
          match earns, so a defeat adds nothing to what you owe. You can still
          sell, lend and send loans back. Buying, borrowing and promoting are
          closed until you owe nothing and have {coins(3 * p.thresholdBill)}{' '}
          coins — three matches&apos; wages — in hand.
        </div>
      )}

      {p.charging && !p.protectedNow && p.debt > 0
        && p.entryBlock === 'BORROWED_PLAYER' && p.borrowed && (
        <div className="wg-note warn">
          <strong>You have a player here on loan.</strong> That help is for a
          club&apos;s own players, so while {p.borrowed.playerName} is in your
          squad it is not open to you — you took his wages on, and you can
          hand them back.
          {p.borrowed.loanId && p.onReturn && (
            <button type="button" className="wg-btn" disabled={p.busy}
              onClick={() => p.onReturn?.(p.borrowed!.loanId as string)}>
              Send {p.borrowed.playerName} back early
            </button>
          )}
          <span className="wg-small">
            Sending him back early does not refund the fee.
          </span>
        </div>
      )}

      {p.charging && !p.protectedNow && p.debt > 0
        && p.entryBlock !== 'BORROWED_PLAYER' && (
        <div className="wg-note warn">
          You owe {coins(p.debt)} in wages. Any coins that come in — a sale, a
          loan fee, a transfer, prize money, or what is left of a match fee
          after wages — go against it first. Until it is clear you cannot buy,
          borrow or promote a player, though you can sell, lend and swap for
          somebody cheaper.
        </div>
      )}

      {/**
        * RECENT MATCH FINANCES (113). The route has always returned these;
        * until now nothing showed them, so a manager who closed the pop-up
        * had no way back to the figures. Each row reopens the full
        * statement, marked as history so it says the balances are as they
        * stood then.
        */}
      {p.recent && p.recent.length > 0 && (
        <div className="wg-hist">
          <h3 className="wg-h3">Recent match finances</h3>
          <ul>
            {p.recent.map((s) => (
              <li key={s.id}>
                <button type="button" className="wg-histrow"
                  onClick={() => p.onOpen?.(s.id)}>
                  <span className="wg-hw">
                    {RESULT[s.result ?? ''] ?? 'Played'}{' '}
                    {s.home ? 'v' : 'at'} {s.opponent}
                  </span>
                  <span className="wg-hd">
                    {s.mode === 'preview'
                      ? `${coins(s.bill)} (not taken)`
                      : `−${coins(s.wagesPaid ?? 0)}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="wg-link">
        <a href="/guide#wages">How wages work</a>
      </p>

      {/* Night, December 2026: the game is dark everywhere now, so the
          light-scheme variant has gone with the old palette. */}
      <style>{`
.wg-card { padding: .875rem .875rem .75rem; border-radius: .875rem; background: var(--tx-sunk, #141327);
  color: var(--tx-text, #F1F0F7); }
.wg-h { margin: 0 0 .5rem; font: 700 .8125rem/1 'Barlow Semi Condensed', system-ui, sans-serif;
  letter-spacing: .08em; text-transform: uppercase; color: var(--tx-muted, #ABA9C3); }
.wg-banner { margin: 0 0 .625rem; padding: .55rem .7rem; border-radius: .625rem;
  background: var(--tx-on, #2E2452); color: #DDD6FE; font-size: .85rem; line-height: 1.35; }
.wg-rows { margin: 0; display: grid; gap: 1px; }
.wg-rows > div { display: flex; justify-content: space-between; gap: .625rem;
  padding: .45rem 0; border-bottom: 1px solid var(--tx-rule, #34334D); }
.wg-rows > div:last-child { border-bottom: 0; }
.wg-rows dt { margin: 0; font-size: .86rem; color: var(--tx-muted, #ABA9C3); }
.wg-rows dd { margin: 0; font-weight: 600; font-variant-numeric: tabular-nums; }
.wg-rows .wg-owed dt, .wg-rows .wg-owed dd { color: var(--tx-low, #FB923C); }
.wg-note { margin: .7rem 0 0; padding: .625rem .7rem; border-radius: .625rem;
  font-size: .84rem; line-height: 1.4; }
.wg-note.help { background: rgba(124, 196, 250, .12); color: #BFE3FD; }
.wg-note.warn { background: rgba(251, 146, 60, .12); color: #FED7AA; }
.wg-note strong { display: block; margin-bottom: .2rem; }
.wg-btn { display: block; margin: .625rem 0 .4rem; min-height: 2.75rem;
  padding: 0 1rem; border: 0; border-radius: .625rem; background: var(--tx-hi, #7C3AED);
  color: #fff; font-size: .9rem; font-weight: 600; cursor: pointer; }
.wg-small { display: block; font-size: .76rem; opacity: .75; }
.wg-hist { margin-top: .75rem; padding-top: .625rem; border-top: 1px solid var(--tx-rule, #34334D); }
.wg-h3 { margin: 0 0 .4rem; font-size: .84rem; color: var(--tx-muted, #ABA9C3); font-weight: 600; }
.wg-hist ul { list-style: none; margin: 0; padding: 0; }
.wg-histrow { width: 100%; display: flex; justify-content: space-between;
  gap: .625rem; align-items: center; min-height: 2.5rem; padding: 0 .25rem; border: 0;
  border-radius: .5rem; background: transparent; color: inherit; font: inherit; cursor: pointer;
  text-align: left; }
.wg-histrow:hover { background: var(--tx-panel2, #25243B); }
.wg-histrow:focus-visible { outline: 2px solid var(--tx-accent, #A78BFA); outline-offset: 2px; }
.wg-hw { font-size: .85rem; overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap; }
.wg-hd { font-size: .85rem; font-variant-numeric: tabular-nums;
  color: var(--tx-muted, #ABA9C3); white-space: nowrap; }
.wg-link { margin: .625rem 0 0; font-size: .82rem; }
.wg-link a { color: #C4B5FD; }
      `}</style>
    </section>
  )
}
