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
/* THE SHELL LIVES HERE TOO (chat 69).

   app/globals.css caps body > main.ce-page at 30rem above 700px on
   purpose: "the game sits in a rounded panel of phone width in the middle of
   a dark backdrop". That is right for most screens and wrong for this one,
   which is two columns of deals -- and it beat the page's own max-width,
   because the cap is on the PARENT. Dashboard, Squad and Market each escape
   the panel with a wrapper of their own; this is the offers one.

   It sits in the component rather than in the page so that /dev/offers
   renders the same shell. The first version of that fixtures page had a
   wrapper of its own, which is exactly why the local test passed while the
   live page was still 448px wide. */
.of-page {
  min-height: 100dvh; background: #050A08; color: #EAF2EC;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  display: flex; justify-content: center;
  padding: 1.5rem 1rem 2.5rem; letter-spacing: .1px;
}
.of-frame { width: 100%; max-width: 78rem; }
.of-back { margin: 0 0 1rem; font-size: 0.95rem; }
.of-back a { color: #A7BCB0; text-decoration: none; }
.of-back a:hover { color: #EAF2EC; }
.of-title { font-weight: 700; font-size: clamp(2rem, 8vw, 2.6rem); line-height: 1; margin: 0 0 0.5rem; }
.of-lede { font-size: 0.95rem; color: #A7BCB0; margin: 0 0 1.5rem; }
.of-said {
  margin: 0 0 1.25rem; padding: 0.7rem 0.85rem;
  border: 1px solid rgba(233, 161, 59, 0.4); border-radius: 0.75rem;
  background: rgba(233, 161, 59, 0.08); font-size: 0.92rem;
}

/* Two columns where there is room, one where there is not. The old screen
   was a 30rem column centred in a 1340px window with 900px of nothing
   either side (chat 68). */
.of-cols { display: flex; flex-wrap: wrap; gap: 20px; align-items: flex-start; }
.of-col { flex: 1 1 420px; min-width: 0; }

.of-h2 { margin: 0 0 10px; font-size: 17px; font-weight: 700; }
.of-empty { margin: 0; font-size: 14px; color: #A7BCB0; }
.of-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.of-list > li {
  padding: 14px; border-radius: 15px; background: #0B1411;
  border: 1px solid rgba(255,255,255,.085);
}
.of-list > li.waiting { opacity: .82; }

.of-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.of-way {
  display: inline-flex; align-items: center; padding: 4px 10px; border-radius: 999px;
  font-size: 12.5px; font-weight: 600; letter-spacing: .1px;
}
.of-way.in { background: rgba(75,208,122,.15); color: #8EE8AC; }
.of-way.out { background: rgba(233,180,76,.15); color: #F0C572; }
.of-way.none { background: rgba(255,255,255,.07); color: #A7BCB0; }
.of-clock { flex: none; font-size: 13px; color: #A7BCB0; }

.of-head { margin: 10px 0 0; font-size: 15.5px; line-height: 1.4; }

.of-moves { list-style: none; margin: 9px 0 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.of-moves li { font-size: 14px; line-height: 1.4; color: #D4E0D8; }
.of-moves i { font-style: normal; color: #A7BCB0; }

.of-fee { margin: 11px 0 0; font-size: 24px; font-weight: 700; line-height: 1; }
.of-fee.in { color: #E9B44C; }
.of-fee.out { color: #F0C572; }
.of-fee.none { font-size: 14px; font-weight: 500; color: #A7BCB0; }
.of-fee small { display: block; margin-top: 4px; font-size: 13px; font-weight: 500; color: #A7BCB0; }

.of-said { margin: 9px 0 0; font-size: 14px; line-height: 1.45; color: #D4E0D8; }
.of-note { margin: 9px 0 0; font-size: 13.5px; color: #A7BCB0; }

.of-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 13px; }
.of-go, .of-pill {
  min-height: 48px; padding: 0 16px; border-radius: 12px; font-size: 15.5px;
  font-family: inherit; cursor: pointer;
}
.of-go {
  flex: 1 1 auto; border: 1px solid rgba(75,208,122,.5);
  background: rgba(75,208,122,.17); color: #8EE8AC; font-weight: 700;
}
.of-pill {
  border: 1px solid rgba(255,255,255,.16); background: transparent;
  color: #A7BCB0; font-weight: 600;
}
.of-go[disabled], .of-pill[disabled] { opacity: .5; cursor: default; }

/* Accept shows the whole deal before it commits any of it. */
.of-confirm {
  margin-top: 13px; padding: 12px; border-radius: 13px;
  background: #11170F; border: 1px solid rgba(233,180,76,.4);
}
.of-sure { margin: 0; font-size: 15px; line-height: 1.45; }
.of-short { margin: 8px 0 0; font-size: 13.5px; color: #E29C8A; }
.of-confirm .of-actions { margin-top: 12px; }

.of-form { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 13px; }
.of-label { font-size: 13px; color: #A7BCB0; }
.of-form input {
  flex: 1 1 110px; min-width: 0; min-height: 48px; padding: 0 12px;
  border-radius: 12px; border: 1px solid rgba(255,255,255,.18);
  background: #050A08; color: #EAF2EC; font-family: inherit; font-size: 16px;
}
`
