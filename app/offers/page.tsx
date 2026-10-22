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
 * components/OfferList -- the shell as well as the cards -- so the same
 * markup can be shown with controlled test data at /dev/offers rather than by
 * making a real offer to a real manager. The loading and the six actions are
 * in lib/useOffers, so the Market screen can carry Offers as a tab without a
 * second copy of either. This page is the session and nothing else, and it
 * stays because the inbox links straight to it.
 *
 * The wrapper is `of-page`, not the house `ce-page`. app/globals.css caps
 * `body > main.ce-page` at 30rem above 700px on purpose -- the game sits in a
 * panel of phone width on a desktop -- and that cap is on the parent, so it
 * beat this page's own max-width and left the two columns 448px wide on a
 * 1340px screen. Dashboard, Squad and Market each escape the panel the same
 * way.
 */

import OfferList, { offerCss } from '../../components/OfferList'
import { useManager } from '../../lib/useManager'
import { useOffers } from '../../lib/useOffers'

const fmt = (n: number) => n.toLocaleString('en-GB')

export default function OffersPage() {
  const { loading: authLoading, signedIn, manager } = useManager({ requireAuth: true })
  const offers = useOffers(!authLoading && signedIn)

  return (
    <main className="of-page">
      <style>{offerCss}</style>
      <div className="of-frame">
        <p className="of-back">
          <a href="/market">&larr; Back to the market</a>
        </p>
        <h1 className="of-title">Offers</h1>
        <p className="of-lede">
          You have {fmt(manager?.coins ?? 0)} coins. An offer nobody answers dies after a day.
        </p>

        {offers.notice && <p className="of-said">{offers.notice}</p>}

        {offers.loading ? (
          <p className="of-lede">Loading.</p>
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
