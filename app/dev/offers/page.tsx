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
 * It reads nothing and writes nothing. The rows below are invented, the clubs
 * are invented, and `onAct` is deliberately not passed, so every button is
 * inert: there is no code path from this page to the database. It follows
 * /dev/pitch, which exists for the same reason.
 */

import OfferList from '../../../components/OfferList'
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

export default function DevOffersPage() {
  return (
    <main className="dv">
      <style>{css}</style>
      <div className="dv-frame">
        <p className="dv-flag">Development only &middot; invented data &middot; every button is inert</p>
        <h1 className="dv-title">Offers</h1>
        <p className="dv-lede">You have 410,177 coins. An offer nobody answers dies after a day.</p>
        <OfferList clubId={ME} received={RECEIVED} made={MADE} coins={410177} />
      </div>
    </main>
  )
}

const css = `
.dv {
  min-height: 100dvh; background: #050A08; color: #EAF2EC;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  display: flex; justify-content: center; padding: 1.5rem 1rem 2.5rem; letter-spacing: .1px;
}
.dv-frame { width: 100%; max-width: 78rem; }
.dv-flag {
  margin: 0 0 1rem; padding: 0.55rem 0.8rem; border-radius: 0.7rem;
  background: rgba(233,161,59,.1); border: 1px solid rgba(233,161,59,.4);
  color: #F0C572; font-size: 0.85rem; font-weight: 600;
}
.dv-title { font-weight: 700; font-size: clamp(2rem, 8vw, 2.6rem); line-height: 1; margin: 0 0 .5rem; }
.dv-lede { font-size: 0.95rem; color: #A7BCB0; margin: 0 0 1.5rem; }
`
