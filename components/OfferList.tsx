'use client'

/**
 * Tactix FM — the offers, drawn.
 *
 * Split out of app/offers/page.tsx so the same markup can be shown with
 * controlled test data at /dev/offers, without a server, a session, or a real
 * offer in anybody's inbox (Ola, chat 68: "Test the actual UI using
 * controlled test data without creating or accepting real offers in
 * production"). The page keeps the session, the fetching and the actions;
 * everything you can see lives here.
 *
 * Three things this fixes, all of them the same bug wearing different hats:
 *
 *   - a swap used to read as a cash bid, because the man going the other way
 *     was never fetched and never shown;
 *   - the fee was printed without saying which way it travelled, so a
 *     seller-paid balance read as money coming in;
 *   - Accept committed the whole deal after showing you a third of it.
 *
 * readDeal() in lib/offerDeal.ts answers all four questions -- who leaves,
 * who arrives, how much, which way -- and is tested on its own in
 * sim/offer-deal.ts. Nothing about the transaction itself changed: the same
 * six actions go to the same endpoint, and respond_offer still decides.
 */

import { useState } from 'react'
import { readDeal, timeLeft } from '../lib/offerDeal'
import type { OfferRow } from '../lib/offerDeal'

const fmt = (n: number) => n.toLocaleString('en-GB')

export interface OfferListProps {
  clubId: string
  received: OfferRow[]
  made: OfferRow[]
  coins: number
  busy?: boolean
  /** left out on the fixtures page, where nothing is meant to happen */
  onAct?: (offerId: string, action: string, amount?: number) => void
}

export default function OfferList({
  clubId, received, made, coins, busy = false, onAct,
}: OfferListProps) {
  const [countering, setCountering] = useState<string | null>(null)
  const [counter, setCounter] = useState('')
  const [confirming, setConfirming] = useState<string | null>(null)

  const act = (id: string, action: string, amount?: number) => {
    setConfirming(null)
    setCountering(null)
    setCounter('')
    onAct?.(id, action, amount)
  }

  /** the money chip: one glance says which way the coins go */
  function Way({ way }: { way: 'to-me' | 'from-me' | 'none' }) {
    if (way === 'none') return <span className="of-way none">No coins either way</span>
    return way === 'to-me'
      ? <span className="of-way in">Money comes to you</span>
      : <span className="of-way out">Money leaves you</span>
  }

  function Deal({ o }: { o: OfferRow }) {
    const d = readDeal(o, clubId)
    return (
      <>
        <p className="of-head">{d.headline}</p>
        {d.isSwap && (
          <ul className="of-moves">
            {d.out && <li><i aria-hidden>&#8599;</i> <b>{d.out.name}</b> leaves for {d.them}</li>}
            {d.in && <li><i aria-hidden>&#8600;</i> <b>{d.in.name}</b> joins you</li>}
          </ul>
        )}
      </>
    )
  }

  function Money({ o }: { o: OfferRow }) {
    const d = readDeal(o, clubId)
    if (d.money === 'none') return <p className="of-fee none">Nothing changes hands</p>
    return (
      <p className={`of-fee ${d.money === 'to-me' ? 'in' : 'out'}`}>
        {fmt(d.amount)}
        <small>{d.money === 'to-me' ? 'coins to you' : 'coins from you'}
          {d.countered ? ' · after your haggling' : ''}</small>
      </p>
    )
  }

  /** Accept and Pay both go through this: the whole deal, then a commit. */
  function Confirm({ o, action, label }: { o: OfferRow; action: string; label: string }) {
    const d = readDeal(o, clubId)
    const short = d.money === 'from-me' && d.amount > coins
    return (
      <div className="of-confirm">
        <p className="of-sure">{d.confirm}</p>
        {short && (
          <p className="of-short">
            You hold {fmt(coins)}. That is {fmt(d.amount - coins)} short.
          </p>
        )}
        <div className="of-actions">
          <button
            type="button" className="of-go"
            disabled={busy || short}
            onClick={() => act(o.id, action)}
          >
            {label}
          </button>
          <button type="button" className="of-pill" onClick={() => setConfirming(null)}>
            Not yet
          </button>
        </div>
      </div>
    )
  }

  function Haggle({ o, action, label }: { o: OfferRow; action: string; label: string }) {
    return (
      <div className="of-form">
        <label className="of-label" htmlFor={`c-${o.id}`}>Coins</label>
        <input
          id={`c-${o.id}`}
          inputMode="numeric"
          value={counter}
          onChange={(e) => setCounter(e.target.value.replace(/[^0-9]/g, ''))}
        />
        <button
          type="button" className="of-go" disabled={busy}
          onClick={() => act(o.id, action, Number(counter))}
        >
          {label}
        </button>
        <button type="button" className="of-pill" onClick={() => setCountering(null)}>Cancel</button>
      </div>
    )
  }

  return (
    <div className="of-cols">
      <style>{offerCss}</style>

      <section className="of-col">
        <h2 className="of-h2">For your players</h2>
        {received.length === 0 ? (
          <p className="of-empty">Nobody has bid for your men.</p>
        ) : (
          <ul className="of-list">
            {received.map((o) => {
              const d = readDeal(o, clubId)
              return (
                <li key={o.id} className={o.status === 'countered' ? 'waiting' : undefined}>
                  <div className="of-top">
                    <Way way={d.money} />
                    <span className="of-clock">
                      {o.status === 'countered' ? 'waiting on them' : timeLeft(o.expires_at)}
                    </span>
                  </div>
                  <Deal o={o} />
                  <Money o={o} />
                  {o.message && <p className="of-said">&ldquo;{o.message}&rdquo;</p>}

                  {o.status === 'countered' ? (
                    <p className="of-note">You asked for {fmt(Number(o.counter_fee))}. It is with them now.</p>
                  ) : confirming === o.id ? (
                    <Confirm o={o} action="accept" label="Yes, do the deal" />
                  ) : countering === o.id ? (
                    <Haggle o={o} action="counter" label="Ask for it" />
                  ) : (
                    <div className="of-actions">
                      <button type="button" className="of-go" disabled={busy}
                        onClick={() => setConfirming(o.id)}>Accept</button>
                      {(o.rounds ?? 0) < 3 && (
                        <button type="button" className="of-pill" disabled={busy}
                          onClick={() => { setCountering(o.id); setCounter(String(Math.round(Math.abs(o.fee) * 1.3))) }}>
                          Ask for more
                        </button>
                      )}
                      <button type="button" className="of-pill" disabled={busy}
                        onClick={() => act(o.id, 'reject')}>Reject</button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section className="of-col">
        <h2 className="of-h2">Your offers</h2>
        {made.length === 0 ? (
          <p className="of-empty">You have no offers out.</p>
        ) : (
          <ul className="of-list">
            {made.map((o) => {
              const d = readDeal(o, clubId)
              return (
                <li key={o.id}>
                  <div className="of-top">
                    <Way way={d.money} />
                    <span className="of-clock">
                      {timeLeft(o.expires_at)}
                      {(o.rounds ?? 0) >= 3 ? ' · no more haggling' : ''}
                    </span>
                  </div>
                  <Deal o={o} />
                  <Money o={o} />
                  {o.status === 'countered'
                    ? <p className="of-note">They want {fmt(Number(o.counter_fee))}.</p>
                    : <p className="of-note">Waiting for an answer.</p>}

                  {confirming === o.id ? (
                    <Confirm o={o} action="pay" label={`Pay ${fmt(Math.abs(Number(o.counter_fee ?? o.fee)))}`} />
                  ) : countering === o.id ? (
                    <Haggle o={o} action="raise" label="Offer it" />
                  ) : (
                    <div className="of-actions">
                      {o.status === 'countered' && (
                        <button type="button" className="of-go" disabled={busy}
                          onClick={() => setConfirming(o.id)}>Pay {fmt(Math.abs(Number(o.counter_fee)))}</button>
                      )}
                      {o.status === 'countered' && (o.rounds ?? 0) < 3 && (
                        <button type="button" className="of-pill" disabled={busy}
                          onClick={() => { setCountering(o.id); setCounter(String(Math.abs(o.fee))) }}>
                          New offer
                        </button>
                      )}
                      <button type="button" className="of-pill" disabled={busy}
                        onClick={() => act(o.id, 'withdraw')}>Withdraw</button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}

/** exported so a page can style its own shell before the list mounts */
export const offerCss = `
/* THE SHELL LIVES HERE TOO (chat 69), so /dev/offers renders the same one.
   Night, December 2026: the landscape game's palette, sizes in rem so the
   list scales with the page it is in. */
.of-page {
  min-height: 100dvh; color: var(--tx-text, #F1F0F7);
  font-family: var(--tx-body, 'Barlow', system-ui, sans-serif);
  padding: 1.1rem 1.4rem 1.4rem;
}
.of-frame { width: 100%; max-width: 78rem; }
.of-back { margin: 0 0 .75rem; font-size: .875rem; }
.of-back a { color: #C4B5FD; text-decoration: none; }
.of-back a:hover { color: #DDD6FE; }
.of-title { font: 700 1.625rem/1 var(--tx-cond, 'Barlow Semi Condensed', system-ui, sans-serif); margin: 0 0 .35rem; }
.of-lede { font-size: .875rem; color: var(--tx-muted, #ABA9C3); margin: 0 0 1rem; }

/* Two columns where there is room, one where there is not. */
.of-cols { display: flex; flex-wrap: wrap; gap: .75rem 1rem; align-items: flex-start; }
.of-col { flex: 1 1 22rem; min-width: 0; }

.of-h2 { margin: .25rem 0 .5rem; font: 700 .8125rem/1 var(--tx-cond, 'Barlow Semi Condensed', system-ui, sans-serif); letter-spacing: .08em; text-transform: uppercase; color: var(--tx-muted, #ABA9C3); }
.of-empty { margin: 0; font-size: .875rem; color: var(--tx-muted, #ABA9C3); }
.of-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .5rem; }
.of-list > li {
  padding: .75rem .875rem; border-radius: .875rem; background: var(--tx-panel2, #25243B);
  border: 1px solid var(--tx-rule, #34334D);
}
.of-list > li.waiting { opacity: .82; }

.of-top { display: flex; align-items: center; justify-content: space-between; gap: .625rem; }
.of-way {
  display: inline-flex; align-items: center; padding: .25rem .6rem; border-radius: 999px;
  font-size: .78rem; font-weight: 600;
}
.of-way.in { background: rgba(124, 196, 250, .15); color: var(--tx-good, #7CC4FA); }
.of-way.out { background: rgba(251, 146, 60, .15); color: var(--tx-low, #FB923C); }
.of-way.none { background: var(--tx-sunk, #141327); color: var(--tx-muted, #ABA9C3); }
.of-clock { flex: none; font-size: .8125rem; color: var(--tx-muted, #ABA9C3); }

.of-head { margin: .55rem 0 0; font-size: .95rem; line-height: 1.4; }

.of-moves { list-style: none; margin: .5rem 0 0; padding: 0; display: flex; flex-direction: column; gap: .25rem; }
.of-moves li { font-size: .875rem; line-height: 1.4; color: #D4D2E6; }
.of-moves i { font-style: normal; color: var(--tx-muted, #ABA9C3); }

.of-fee { margin: .65rem 0 0; font: 700 1.5rem/1 var(--tx-body, 'Barlow', system-ui, sans-serif); }
.of-fee.in { color: var(--tx-coin, #FACC15); }
.of-fee.out { color: var(--tx-low, #FB923C); }
.of-fee.none { font-size: .875rem; font-weight: 500; color: var(--tx-muted, #ABA9C3); }
.of-fee small { display: block; margin-top: .25rem; font-size: .8125rem; font-weight: 500; color: var(--tx-muted, #ABA9C3); }

.of-said { margin: .5rem 0 0; padding: .55rem .7rem; border-radius: .625rem; background: var(--tx-on, #2E2452); font-size: .875rem; line-height: 1.45; color: #DDD6FE; }
.of-note { margin: .5rem 0 0; font-size: .84rem; color: var(--tx-muted, #ABA9C3); }

.of-actions { display: flex; flex-wrap: wrap; gap: .5rem; margin-top: .75rem; }
.of-go, .of-pill {
  min-height: 2.75rem; padding: 0 1rem; border-radius: .625rem; font-size: .9375rem;
  font-family: inherit; cursor: pointer;
}
.of-go { flex: 1 1 auto; border: 0; background: var(--tx-cta, linear-gradient(90deg, #D6246E, #8B3DF0)); color: #FFFFFF; font-weight: 700; }
.of-pill { border: 1px solid var(--tx-rule, #34334D); background: var(--tx-panel, #1B1A2E); color: var(--tx-text, #F1F0F7); font-weight: 600; }
.of-pill:hover { background: var(--tx-on, #2E2452); }
.of-go[disabled], .of-pill[disabled] { opacity: .5; cursor: default; }

/* Accept shows the whole deal before it commits any of it. */
.of-confirm {
  margin-top: .75rem; padding: .75rem; border-radius: .75rem;
  background: var(--tx-sunk, #141327); border: 1px solid rgba(251, 146, 60, .45);
}
.of-sure { margin: 0; font-size: .9375rem; line-height: 1.45; }
.of-short { margin: .5rem 0 0; font-size: .84rem; color: var(--tx-low, #FB923C); }
.of-confirm .of-actions { margin-top: .75rem; }

.of-form { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; margin-top: .75rem; }
.of-label { font-size: .8125rem; color: var(--tx-muted, #ABA9C3); }
.of-form input {
  flex: 1 1 7rem; min-width: 0; min-height: 2.75rem; padding: 0 .75rem;
  border-radius: .625rem; border: 1px solid var(--tx-rule, #34334D);
  background: var(--tx-sunk, #141327); color: var(--tx-text, #F1F0F7); font-family: inherit; font-size: 1rem;
}
`
