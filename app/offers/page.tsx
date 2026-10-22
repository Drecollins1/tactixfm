'use client'

/**
 * Tactix FM — offers  (/offers)
 *
 * Bids you have made, and bids you have received (chat 42). A manager gets 24
 * hours to answer; after that the offer dies on its own.
 *
 * The rules are the database's: respond_offer refuses an expired offer, one
 * that is not yours, and one already answered. Nothing on this page decides
 * anything.
 *
 * WHAT CHANGED (chat 68, 69). Everything you can see is in
 * components/OfferList, so the same markup can be shown with controlled test
 * data at /dev/offers rather than by making a real offer to a real manager;
 * the loading and the six actions are in lib/useOffers, so the Market screen
 * can carry Offers as a tab without a second copy of either. This page is now
 * the shell, and it stays because the inbox links straight to it.
 *
 * The screen was wrong in three ways before that, all of them one omission:
 * GET /api/offers never sent swap_player_id. A swap therefore read as a plain
 * cash bid, the fee was shown without saying which way it travelled, and
 * Accept committed a deal it had described a third of.
 */

import OfferList from '../../components/OfferList'
import { useManager } from '../../lib/useManager'
import { useOffers } from '../../lib/useOffers'

const fmt = (n: number) => n.toLocaleString('en-GB')

export default function OffersPage() {
  const { loading: authLoading, signedIn, manager } = useManager({ requireAuth: true })
  const offers = useOffers(!authLoading && signedIn)

  return (
    <main className="ce-page">
      <style>{css}</style>
      <div className="ce-frame">
        <p className="ce-top">
          <a href="/market">&larr; Back to the market</a>
        </p>
        <h1 className="ce-title">Offers</h1>
        <p className="ce-lede">
          You have {fmt(manager?.coins ?? 0)} coins. An offer nobody answers dies after a day.
        </p>

        {offers.notice && <p className="ce-said">{offers.notice}</p>}

        {offers.loading ? (
          <p className="ce-lede">Loading.</p>
        ) : (
          <OfferList
            clubId={offers.clubId}
            received={offers.received}
            made={offers.made}
            coins={Number(manager?.coins ?? 0)}
            busy={offers.busy}
            onAct={(id, action, amount) => void offers.act(id, action, amount)}
          />
        )}
      </div>
    </main>
  )
}

const css = `
.ce-page {
  min-height: 100dvh;
  background: #050A08;
  color: #EAF2EC;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  display: flex;
  justify-content: center;
  padding: 1.5rem 1rem 2.5rem;
  letter-spacing: .1px;
}

/* was 30rem, which on a desktop was a phone column adrift in the middle of
   the window (chat 68) */
.ce-frame { width: 100%; max-width: 78rem; }

.ce-top { margin: 0 0 1rem; font-size: 0.95rem; }
.ce-top a { color: #A7BCB0; text-decoration: none; }
.ce-top a:hover { color: #EAF2EC; }

.ce-title { font-weight: 700; font-size: clamp(2rem, 8vw, 2.6rem); line-height: 1; margin: 0 0 0.5rem; }
.ce-lede { font-size: 0.95rem; color: #A7BCB0; margin: 0 0 1.5rem; }

.ce-said {
  margin: 0 0 1.25rem;
  padding: 0.7rem 0.85rem;
  border: 1px solid rgba(233, 161, 59, 0.4);
  border-radius: 0.75rem;
  background: rgba(233, 161, 59, 0.08);
  font-size: 0.92rem;
}
`
