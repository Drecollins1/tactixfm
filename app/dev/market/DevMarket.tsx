'use client'

/**
 * Tactix FM — the market screen, on its own (development only)
 *
 * The same component the live /market renders, filled with a slice of the
 * real game read on 22 October: six of the Elite pool, six of Da Newbreed's
 * squad, and the transfer rows behind them. Real names and real figures,
 * because a screen about money is worth judging on figures that behave like
 * the ones managers will see -- but nothing here is fetched and nothing can
 * be bought: `onDeal`, `onOffer` and `offers` are all left out, so every
 * button is inert and there is no path from this page to the database.
 *
 * It exists because the one screen that spends coins could otherwise only be
 * looked at by spending them.
 */

import MarketScreen from '../../../components/MarketScreen'
import type { PoolPlayer, SquadPlayer, Stat, OtherPlayer, OfferedPlayer, ShortlistMan } from '../../../components/MarketScreen'
import type { Move } from '../../../lib/playerHistory'

const CLUB = 'Da Newbreed FC'

const POOL: PoolPlayer[] = [
  { id: 'p1', name: 'L. Afolabi', age: 33, position: 'CB', overall_rating: 97, potential_rating: 99, price: 569500, is_star: true, profile: 'Stopper' },
  { id: 'p2', name: 'S. Babatunde', age: 30, position: 'RW', overall_rating: 96, potential_rating: 98, price: 780000, is_star: true, profile: 'Winger' },
  { id: 'p3', name: 'W. Diallo', age: 34, position: 'CB', overall_rating: 92, potential_rating: 92, price: 0, is_star: false, profile: 'Stopper' },
  { id: 'p4', name: 'A. Toure', age: 27, position: 'CB', overall_rating: 87, potential_rating: 89, price: 380000, is_star: false, profile: 'Stopper' },
  { id: 'p5', name: 'B. Owusu', age: 36, position: 'CDM', overall_rating: 87, potential_rating: 87, price: 152000, is_star: false, profile: 'Ball-Winner' },
  { id: 'p6', name: 'Y. Dembele', age: 26, position: 'GK', overall_rating: 86, potential_rating: 86, price: 346500, is_star: false, profile: 'Shot-Stopper' },
]

const SQUAD: SquadPlayer[] = [
  { id: 's1', name: 'S. Adjei', age: 33, position: 'LM', overall_rating: 96, potential_rating: 96, squad_role: 'Starting XI', value: 0, profile: 'Playmaker' },
  { id: 's2', name: 'A. Babatunde', age: 27, position: 'LW', overall_rating: 93, potential_rating: 93, squad_role: 'Starting XI', value: 460500, profile: 'Complete Forward' },
  { id: 's3', name: 'F. Okafor', age: 24, position: 'RB', overall_rating: 85, potential_rating: 88, squad_role: 'Starting XI', value: 221000, profile: 'Full-Back (Attacking)' },
  { id: 's4', name: 'K. Okonkwo', age: 23, position: 'CAM', overall_rating: 85, potential_rating: 90, squad_role: 'Starting XI', value: 221000, profile: 'Playmaker' },
  { id: 's5', name: 'T. Diallo', age: 21, position: 'LB', overall_rating: 80, potential_rating: 88, squad_role: 'Starting XI', value: 161000, profile: 'Full-Back (Attacking)' },
  { id: 's6', name: 'Y. Dlamini', age: 30, position: 'ST', overall_rating: 80, potential_rating: 80, squad_role: 'Bench', value: 126000, profile: 'Poacher' },
]

const move = (o: Partial<Move> & { at: string }): Move => ({
  kind: 'buy', fromClub: null, toClub: null, fee: 0, swapWith: null, ...o,
})

const HISTORY: Record<string, Move[]> = {
  s1: [move({ at: '2026-10-18T09:00:00Z', toClub: CLUB, fee: 0 })],
  s2: [move({ at: '2026-10-15T00:00:00Z', kind: 'star', toClub: CLUB, fee: 568000 })],
  // the live reunion: swapped in from Durban Rovers, L. Asante going back
  s3: [move({ at: '2026-10-18T22:11:26Z', kind: 'swap', fromClub: 'Durban Rovers', toClub: CLUB, fee: 298600, swapWith: 'L. Asante' })],
  // Two clubs deep, and the first of them has since been dissolved. Until
  // 071 this comment was aspirational: the row had no name to fall back on,
  // so a deleted club read as the free-agent pool. Now the name survives the
  // deletion and the id does not, which is what `gone` means.
  s4: [
    move({ at: '2026-09-28T00:00:00Z', fromClub: null, toClub: 'Durban FC', toGone: true, fee: 64000 }),
    move({ at: '2026-10-15T00:00:00Z', kind: 'swap', fromClub: 'Durban FC', fromGone: true, toClub: CLUB, fee: 210500, swapWith: 'N. Keita' }),
  ],
  s5: [move({ at: '2026-10-11T00:00:00Z', kind: 'swap', fromClub: 'Jos City', toClub: CLUB, fee: 87050, swapWith: 'J. Diallo' })],
  s6: [move({ at: '2026-09-28T00:00:00Z', kind: 'star', toClub: CLUB, fee: 202000 })],
  // a free agent somebody let go, which is what the pool will look like once
  // histories survive a rollover
  p4: [
    move({ at: '2026-09-20T00:00:00Z', toClub: 'Lagos United', fee: 120000 }),
    move({ at: '2026-10-12T00:00:00Z', kind: 'sell', fromClub: 'Lagos United', toClub: null, fee: 84000 }),
  ],
}

const STATS: Record<string, Stat> = {
  s1: { apps: 19, goals: 3, assists: 5, freshness: 81, injuredFor: 0 },
  s2: { apps: 19, goals: 13, assists: 2, freshness: 83, injuredFor: 0 },
  s3: { apps: 19, goals: 0, assists: 0, freshness: 86, injuredFor: 0 },
  s4: { apps: 13, goals: 6, assists: 3, freshness: 89, injuredFor: 0 },
  s5: { apps: 19, goals: 0, assists: 1, freshness: 86, injuredFor: 0 },
  s6: { apps: 3, goals: 0, assists: 0, freshness: 94, injuredFor: 2 },
}

/**
 * And the league's other squads, read the same day. One of them already has
 * a live bid against him, so the "Bid in" state can be seen without making
 * one.
 */
const other = (o: Partial<OtherPlayer> & { id: string; name: string; position: string; overall_rating: number; clubName: string }): OtherPlayer => ({
  age: 26, potential_rating: o.overall_rating, profile: null, squad_role: 'Starting XI',
  injured_for: 0, clubId: 'club-' + o.clubName.toLowerCase().replace(/[^a-z]/g, ''),
  managed: false, worth: null, bid: null, ...o,
})

const OTHERS: OtherPlayer[] = [
  other({ id: 'o1', name: 'S. Diallo', position: 'CAM', overall_rating: 90, potential_rating: 92, age: 27, clubName: 'Nairobi City', worth: 500000 }),
  other({ id: 'o2', name: 'S. Okafor', position: 'RB', overall_rating: 89, age: 29, clubName: 'Warri Dynamos', worth: 456000 }),
  other({ id: 'o3', name: 'B. Khumalo', position: 'CDM', overall_rating: 89, age: 31, clubName: 'Uyo Kings', squad_role: 'Bench', worth: 456000 }),
  other({ id: 'o4', name: 'N. Khumalo', position: 'CB', overall_rating: 88, age: 24, clubName: 'Kumasi Pillars', squad_role: 'Reserve', worth: 416500 }),
  other({ id: 'o5', name: 'O. Asante', position: 'CM', overall_rating: 88, age: 28, clubName: 'Kumasi Pillars', worth: 291500 }),
  // a live bid of mine, so the button says so instead of inviting a second one
  other({ id: 'o6', name: 'C. Asante', position: 'GK', overall_rating: 89, age: 28, clubName: 'Drey Fc', managed: true, worth: 480000,
    bid: { fee: 206950, counterFee: 480000, status: 'countered', expiresAt: new Date(Date.now() + 14 * 3600_000).toISOString() } }),
  // the man you sold four days ago, now at the club you play next
  other({ id: 'o7', name: 'L. Asante', position: 'CB', overall_rating: 66, age: 23, clubName: 'Durban Rovers', managed: true, worth: 54000 }),
  // and one his manager has said is NOT FOR SALE (108): the words stand
  // where the offer button is, because there is nothing to try
  other({ id: 'o8', name: 'K. Mokoena', position: 'ST', overall_rating: 87, age: 26, clubName: 'Harbour Rangers', managed: true, worth: 392000,
    notForSale: true }),
  /**
   * 112: AND THREE HIS MANAGER HAS OFFERED FOR LOAN. The row keeps the
   * action it always had and gains a second one -- "Request loan", stacked
   * under it in the same 112px column, so the name keeps its width on a
   * phone.
   *
   *   o9   the plain case
   *   o10  one already bid for, so the stack is "Bid in" over "Request
   *        loan": a standing bid stops another BID and says nothing about
   *        borrowing him, which is the 111 lesson said once more
   *   o11  offered AND marked not for sale, which is the row that must NOT
   *        show the loan button: a marked man cannot be loaned either, so
   *        "Not for sale" still stands alone where the actions go
   */
  other({ id: 'o9', name: 'R. Owusu', position: 'LM', overall_rating: 81, age: 25, clubName: 'Kumasi Pillars', managed: true, worth: 212000,
    loanListed: true }),
  other({ id: 'o10', name: 'F. Ndlovu', position: 'CM', overall_rating: 79, age: 23, clubName: 'Durban Rovers', managed: true, worth: 198000,
    loanListed: true,
    bid: { fee: 150000, counterFee: null, status: 'pending', expiresAt: new Date(Date.now() + 9 * 3600_000).toISOString() } }),
  other({ id: 'o11', name: 'P. Zulu', position: 'RB', overall_rating: 77, age: 28, clubName: 'Harbour Rangers', managed: true, worth: 141000,
    loanListed: true, notForSale: true }),
]

/**
 * 112: THE SHOP WINDOW — a different list from the one above, and that is
 * the point.
 *
 * The Loan chip does not filter "At other clubs"; it replaces it with this,
 * which crosses every league and tier. So these men are deliberately from
 * divisions this manager is not in: a loan is not tier-bound, a purchase is.
 *
 * `listedMore` is set on the screen below with a total two higher than this
 * list, so the "Show more" the real paging produces can be looked at.
 */
const LISTED: OfferedPlayer[] = [
  { id: 'w1', name: 'E. Obeng', age: 27, position: 'CB', overall_rating: 72,
    potential_rating: 74, squad_role: 'Bench', no_fee: false, cap: 20000,
    clubId: 'c2', clubName: 'Da Newbreed FC', tier: 'Bronze',
    league: 'Bronze League 1', human: true, asked: null },
  { id: 'w2', name: 'M. Sowah', age: 21, position: 'RW', overall_rating: 66,
    potential_rating: 80, squad_role: 'Reserve', no_fee: true, cap: 12000,
    clubId: 'c1', clubName: 'Lusaka Warriors', tier: 'Elite',
    league: 'Elite League 1', human: true, asked: null },
  { id: 'w3', name: 'J. Banda', age: 30, position: 'GK', overall_rating: 69,
    potential_rating: 69, squad_role: 'Bench', no_fee: false, cap: 15000,
    clubId: 'c5', clubName: 'Harare Kings', tier: 'Platinum',
    league: 'Platinum League 1', human: false, asked: null },
  /* and one already asked for, so the row says so instead of asking twice */
  { id: 'w4', name: 'T. Mwansa', age: 24, position: 'CM', overall_rating: 70,
    potential_rating: 75, squad_role: 'Reserve', no_fee: false, cap: 17500,
    clubId: 'c2', clubName: 'Da Newbreed FC', tier: 'Bronze',
    league: 'Bronze League 1', human: true, asked: { id: 'x', fee: 5000 } },
]

/**
 * A SHORTLIST WITH EVERY STATE ON IT (108), so the half can be looked at on
 * a phone without a database: one to sign now, one his club have refused,
 * one open to offers, one already bid for, one in another tier's pool, one
 * who has become yours, and one who has left the game.
 */
const SHORTLIST: ShortlistMan[] = [
  { id: 'o8', name: 'K. Mokoena', age: 26, position: 'ST', overall_rating: 87, potential_rating: 89,
    profile: 'Poacher', squad_role: 'Starting XI', injured_for: 0, state: 'not_for_sale',
    clubId: 'c9', clubName: 'Harbour Rangers', tier: 'Elite', managed: true, noFee: false,
    worth: 392000, price: null, bid: null },
  { id: 'f1', name: 'D. Mensah', age: 24, position: 'CB', overall_rating: 78, potential_rating: 84,
    profile: 'Stopper', squad_role: 'Reserve', injured_for: 0, state: 'free_here',
    clubId: null, clubName: null, tier: 'Elite', managed: false, noFee: false,
    worth: null, price: 178000, bid: null },
  { id: 'o1', name: 'S. Diallo', age: 27, position: 'CAM', overall_rating: 90, potential_rating: 92,
    profile: 'Playmaker', squad_role: 'Starting XI', injured_for: 0, state: 'open',
    clubId: 'c1', clubName: 'Nairobi City', tier: 'Elite', managed: true, noFee: false,
    worth: 500000, price: null, bid: null },
  { id: 'o6', name: 'C. Asante', age: 28, position: 'GK', overall_rating: 89, potential_rating: 89,
    profile: 'Shot stopper', squad_role: 'Starting XI', injured_for: 0, state: 'open',
    clubId: 'c6', clubName: 'Drey Fc', tier: 'Elite', managed: true, noFee: false,
    worth: 480000, price: null,
    bid: { fee: 206950, counterFee: 480000, status: 'countered', expiresAt: new Date(Date.now() + 14 * 3600_000).toISOString() } },
  { id: 'f2', name: 'T. Nkosi', age: 30, position: 'LM', overall_rating: 71, potential_rating: 71,
    profile: 'Winger', squad_role: 'Reserve', injured_for: 0, state: 'free_elsewhere',
    clubId: null, clubName: null, tier: 'Silver', managed: false, noFee: false,
    worth: null, price: 92000, bid: null },
  { id: 'm1', name: 'A. Danso', age: 22, position: 'CM', overall_rating: 74, potential_rating: 86,
    profile: 'Engine', squad_role: 'Bench', injured_for: 0, state: 'mine',
    clubId: 'me', clubName: CLUB, tier: 'Elite', managed: true, noFee: false,
    worth: 124000, price: null, bid: null },
  { id: 'g1', name: 'E. Boateng', age: 36, position: 'CB', overall_rating: 64, potential_rating: 64,
    profile: null, squad_role: 'Retired', injured_for: 0, state: 'gone',
    clubId: null, clubName: null, tier: null, managed: false, noFee: false,
    worth: null, price: null, bid: null },
]

/**
 * THE TWO INSTANTS 076 ADDED, so this page exercises the window badge
 * rather than leaving the one new piece of MarketScreen untested.
 *
 * Fixed rather than live: a fixture page that moves with the clock
 * cannot be compared against itself tomorrow. These are Thursday 5
 * November 2026, 18:00 and 22:00 WAT, written as UTC+1 offsets because
 * WAT is UTC+1 all year with no daylight saving.
 *
 * windowOpen is true below, so the badge renders the CLOSING one --
 * "closes Thu 22:00", in whatever locale the viewer's browser uses.
 */
const WINDOW_OPENS_AT = '2026-11-05T18:00:00+01:00'
const WINDOW_CLOSES_AT = '2026-11-05T22:00:00+01:00'

export default function DevMarket() {
  return (
    <>
      <p style={{
        margin: 0, padding: '0.6rem 0.9rem', background: 'rgba(233,161,59,.1)',
        borderBottom: '1px solid rgba(233,161,59,.4)', color: '#F0C572',
        fontFamily: "'Barlow Semi Condensed', system-ui, sans-serif",
        fontSize: '0.85rem', fontWeight: 600,
      }}>
        Development only &middot; a slice of the real game &middot; every button is inert
      </p>
      <MarketScreen
        clubName={CLUB}
        tier="Elite"
        squadPicked
        windowOpen
        windowOpensAt={WINDOW_OPENS_AT}
        windowClosesAt={WINDOW_CLOSES_AT}
        coins={410177}
        squadMin={18}
        squadMax={28}
        offersADay={3}
        offersMade={{}}
        pool={POOL}
        squad={SQUAD}
        history={HISTORY}
        stats={STATS}
        offers={null}
        others={OTHERS}
        listed={LISTED}
        listedTotal={LISTED.length + 2}
        listedMore

        othersLoading={false}
        shortlisted={['o8', 'f1', 'o1', 'o6', 'f2', 'm1', 'g1']}
        shortlistCap={40}
        shortlist={SHORTLIST}
        shortlistLoading={false}
        loading={false}
        error={null}
        flash={null}
        reply={null}
        busy={false}
      />
    </>
  )
}
