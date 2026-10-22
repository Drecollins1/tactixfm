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
import type { PoolPlayer, SquadPlayer, Stat } from '../../../components/MarketScreen'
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
  // two clubs deep, and the first of them has since been dissolved
  s4: [
    move({ at: '2026-09-28T00:00:00Z', fromClub: null, toClub: 'Durban FC', fee: 64000 }),
    move({ at: '2026-10-15T00:00:00Z', kind: 'swap', fromClub: 'Durban FC', toClub: CLUB, fee: 210500, swapWith: 'N. Keita' }),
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
        loading={false}
        error={null}
        flash={null}
        reply={null}
        busy={false}
      />
    </>
  )
}
