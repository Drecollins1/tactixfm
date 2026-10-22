'use client'

/**
 * Tactix FM — the offers screen, on its own (development only)
 *
 * Ola, chat 68: "Test the actual UI using controlled test data without
 * creating or accepting real offers in production."
 *
 * An offer only appears on the real screen when another club has actually bid
 * for one of your men, which made the one part of the transfer system that
 * handles money impossible to look at on purpose -- and is how a swap came to
 * read as a cash bid for months without anyone noticing. This feeds the real
 * component the seven shapes a deal can take, side by side.
 *
 * IT USES THE REAL SHELL. The first version of this page had a wrapper of its
 * own, so the two-column layout looked right here while the live page was
 * still 448px wide: app/globals.css caps body > main.ce-page at 30rem above
 * 700px and the real page was still wearing that class. A fixtures page that
 * does not render what the real page renders tests nothing worth knowing.
 *
 * It reads nothing and writes nothing. The rows below are invented, the clubs
 * are invented, and `onAct` is deliberately not passed, so every button is
 * inert: there is no code path from this page to the database. It follows
 * /dev/pitch, which exists for the same reason.
 */

import OfferList, { offerCss } from '../../../components/OfferList'
import type { OfferRow, DealPlayer } from '../../../lib/offerDeal'

const ME = 'club-me'
const THEM = 'club-them'
const SOON = new Date(Date.now() + 6 * 3600_000).toISOString()

const man = (name: string, position: string, rating: number, profile: string): DealPlayer =>
  ({ name, position, overall_rating: rating, profile })

const MINE_A = man('J. Diallo', 'CB', 72, 'Stopper')
const MINE_B = man('K. Adeyemi', 'CAM', 66, 'Playmaker')
const THEIRS_A = man('O. Mensah', 'RW', 78, 'Winger')
const THEIRS_B = man('B. Owusu', 'CDM', 74, 'Ball-Winner')

/** `buyer` is the club that made the offer. */
function row(id: string, o: {
  buyer: 'me' | 'them'
  fee: number
  counter?: number | null
  swap?: boolean
  status?: string
  rounds?: number
  message?: string | null
}): OfferRow {
  const iAmBuyer = o.buyer === 'me'
  return {
    id,
    fee: o.fee,
    counter_fee: o.counter ?? null,
    rounds: o.rounds ?? (o.counter != null ? 1 : 0),
    status: o.status ?? (o.counter != null ? 'countered' : 'pending'),
    message: o.message ?? null,
    expires_at: SOON,
    from_club_id: iAmBuyer ? ME : THEM,
    to_club_id: iAmBuyer ? THEM : ME,
    fromClub: iAmBuyer ? 'Da Newbreed FC' : 'Lusaka FC',
    toClub: iAmBuyer ? 'Lusaka FC' : 'Da Newbreed FC',
    // the man bid for always belongs to to_club_id
    player: iAmBuyer ? THEIRS_A : MINE_A,
    swapPlayer: o.swap ? (iAmBuyer ? MINE_B : THEIRS_B) : null,
  }
}

const RECEIVED: OfferRow[] = [
  // 1. plain cash for one of mine
  row('r1', { buyer: 'them', fee: 64541, message: 'We would like to take him off your hands.' }),
  // 2. a swap with nothing either way
  row('r2', { buyer: 'them', fee: 0, swap: true }),
  // 3. a swap where they top it up
  row('r3', { buyer: 'them', fee: 20000, swap: true }),
  // 4. a swap where THEY want ME to pay to get rid of him
  row('r4', { buyer: 'them', fee: -15000, swap: true }),
  // 5. one I have already countered: mine to wait on, not to answer
  row('r5', { buyer: 'them', fee: 50000, counter: 90000 }),
]

const MADE: OfferRow[] = [
  // 6. my bid, countered upwards, and beyond what I can afford
  row('m1', { buyer: 'me', fee: 206950, counter: 480000 }),
  // 7. my swap bid, still waiting
  row('m2', { buyer: 'me', fee: 20000, swap: true, status: 'pending' }),
]

export default function DevOffers() {
  return (
    <main className="of-page">
      <style>{offerCss}</style>
      <div className="of-frame">
        <p className="of-said">
          Development only &middot; invented data &middot; every button is inert
        </p>
        <h1 className="of-title">Offers</h1>
        <p className="of-lede">You have 410,177 coins. An offer nobody answers dies after a day.</p>
        <OfferList clubId={ME} received={RECEIVED} made={MADE} coins={410177} />
      </div>
    </main>
  )
}
