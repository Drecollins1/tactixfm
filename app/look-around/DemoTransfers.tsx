'use client'

/**
 * Tactix FM — the market, lent out  (/look-around, Transfers)
 *
 * THE REAL SCREEN. MarketScreen is the component /market mounts: the same
 * two halves (the free pool and the rest of the league), the same player
 * cards, the same position filters, the same haggling box. It takes all of
 * its data as props and makes no request of its own, which is why it can be
 * stood up here with an invented club's money and an invented pool.
 *
 * WHAT A VISITOR CAN DO. Sign a free agent, sell one of his own, and bid for
 * a man at another club. All three answer -- coins move, the squad changes,
 * a selling club says yes or counters -- and every one of those answers is
 * a demo answer, written in a box that says so. Nothing leaves this tab:
 * there is no onDeal that posts anywhere, because there is nothing to post
 * to.
 *
 * THE FIGURES BEHAVE. Prices, values and the counter-offer rule are the
 * shapes the real market uses, so a visitor who signs a star here learns
 * what a star costs there.
 */

import { useState } from 'react'
import MarketScreen, {
  type PoolPlayer, type SquadPlayer, type Stat, type OtherPlayer,
} from '../../components/MarketScreen'
import type { Move } from '../../lib/playerHistory'
import {
  CLUB, TIER, COINS, SQUAD, POOL, OTHERS,
} from './demo'

const asPool = (p: typeof POOL[number]): PoolPlayer => ({
  id: p.id, name: p.name, age: p.age, position: p.position,
  overall_rating: p.rating, potential_rating: p.potential,
  price: p.price, is_star: p.star, profile: p.profile,
})

const asSquad = (p: typeof SQUAD[number]): SquadPlayer => ({
  id: p.id, name: p.name, age: p.age, position: p.position,
  overall_rating: p.rating, potential_rating: p.potential,
  squad_role: p.starter ? 'Starting XI' : 'Bench',
  value: p.value, profile: p.profile,
})

const asOther = (p: typeof OTHERS[number]): OtherPlayer => ({
  id: p.id, name: p.name, age: p.age, position: p.position,
  overall_rating: p.rating, potential_rating: p.potential,
  profile: p.profile, squad_role: 'Starting XI', injured_for: 0,
  clubId: `demo-${p.id}`, clubName: p.club, managed: false,
  worth: p.worth, bid: null,
})

const STATS: Record<string, Stat> = Object.fromEntries(
  SQUAD.map((p) => [p.id, {
    apps: p.apps, goals: p.goals, assists: p.assists,
    freshness: p.freshness, injuredFor: p.injured_for,
  }]),
)

/** a short, invented history, so a card has something under it to read */
const move = (o: Partial<Move> & { at: string }): Move => ({
  kind: 'buy', fromClub: null, toClub: null, fee: 0, swapWith: null, ...o,
})
const HISTORY: Record<string, Move[]> = {
  d9: [move({ at: '2026-09-28T00:00:00Z', kind: 'star', toClub: CLUB, fee: 402_000 })],
  d10: [move({ at: '2026-10-12T00:00:00Z', fromClub: 'Hillfort Rovers', toClub: CLUB, fee: 268_000 })],
  d7: [move({ at: '2026-10-02T00:00:00Z', toClub: CLUB, fee: 0 })],
  d5: [move({ at: '2026-10-19T00:00:00Z', kind: 'swap', fromClub: 'Lantern Bay', toClub: CLUB, fee: 54_000, swapWith: 'P. Keita' })],
}

const fmt = (n: number) => n.toLocaleString('en-GB')

export default function DemoTransfers() {
  const [coins, setCoins] = useState(COINS)
  const [pool, setPool] = useState(POOL.map(asPool))
  const [squad, setSquad] = useState(SQUAD.map(asSquad))
  const [flash, setFlash] = useState<string | null>(null)
  const [reply, setReply] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)

  /**
   * SIGNING AND SELLING, in the demo's own books. The real route checks the
   * window, the squad size and the price it quoted; this checks the one
   * thing a visitor can get wrong -- the money -- and then moves him.
   */
  function deal(action: 'buy' | 'sell', id: string, expected: number, name: string) {
    if (action === 'buy') {
      if (expected > coins) {
        setFlash(`You have ${fmt(coins)} coins; ${name} costs ${fmt(expected)}.`)
        setSaid(`Not enough coins for ${name}. In your own club you would sell someone, or win a match: a win pays, and the pool refreshes.`)
        return
      }
      const man = pool.find((p) => p.id === id)
      if (!man) return
      setCoins(coins - expected)
      setPool(pool.filter((p) => p.id !== id))
      setSquad([...squad, {
        id: man.id, name: man.name, age: man.age, position: man.position,
        overall_rating: man.overall_rating, potential_rating: man.potential_rating,
        squad_role: 'Bench', value: Math.round(expected * 0.85), profile: man.profile,
      }])
      setFlash(`${name} signs for ${fmt(expected)} coins.`)
      setSaid(`${name} is in the demo squad and ${fmt(expected)} coins have left the demo bank. Nothing was written anywhere — reload this page and he is back in the pool.`)
      return
    }

    const man = squad.find((p) => p.id === id)
    if (!man) return
    setCoins(coins + expected)
    setSquad(squad.filter((p) => p.id !== id))
    setFlash(`${name} sold for ${fmt(expected)} coins.`)
    setSaid(`${name} has left the demo squad. In your own club the squad has a floor — eighteen men — and the window is only open on certain evenings.`)
  }

  /**
   * BIDDING FOR SOMEBODY ELSE'S PLAYER. The real thing goes to the selling
   * club and may come back as a counter; this answers the same way, on the
   * same rule of thumb: at or above his worth he goes, a little under and
   * they name their price, far under and they do not reply at all.
   */
  function offer(playerId: string, amount: number): boolean {
    const man = OTHERS.find((p) => p.id === playerId)
    if (!man) return false
    if (amount > coins) {
      setReply(`You have ${fmt(coins)} coins.`)
      setSaid('The bid is more than the demo club has. Coins come from winning matches and selling players.')
      return false
    }
    if (amount >= man.worth) {
      setCoins(coins - amount)
      setReply(`${man.club} accept. ${man.name} is yours.`)
      setSaid(`A demo deal: ${man.name} would join for ${fmt(amount)} coins. In the real game the selling manager gets a day to answer, and may counter.`)
      return true
    }
    if (amount >= man.worth * 0.8) {
      setReply(`${man.club} want ${fmt(man.worth)} for ${man.name}.`)
      setSaid(`They countered. ${man.name} is valued at ${fmt(man.worth)}; a bid within a fifth of that is worth making.`)
      return false
    }
    setReply(`${man.club} are not interested at ${fmt(amount)}.`)
    setSaid(`${man.name} is worth about ${fmt(man.worth)}. A bid this far under does not get an answer in the real game either.`)
    return false
  }

  return (
    <section className="lk-area">
      <h2>Transfers</h2>
      <p className="lk-say">
        Coins, not money. You earn them by winning, and spend them on free
        agents or on somebody else&rsquo;s player — who has a manager who can
        say no. <b>{CLUB}</b> has <b>{fmt(coins)}</b> to spend in this demo.
      </p>

      {said && <p className="lk-demo-said"><b>Demo:</b> {said}</p>}

      <div className="lk-wrap">
        <MarketScreen
          clubName={CLUB}
          tier={TIER}
          squadPicked
          windowOpen
          windowOpensAt={null}
          windowClosesAt={null}
          coins={coins}
          squadMin={18}
          squadMax={28}
          offersADay={3}
          offersMade={{}}
          pool={pool}
          squad={squad}
          history={HISTORY}
          stats={STATS}
          offers={null}
          others={OTHERS.map(asOther)}
          othersLoading={false}
          onLoadOthers={() => {}}
          loading={false}
          error={null}
          flash={flash}
          reply={reply}
          onClearReply={() => setReply(null)}
          busy={false}
          onDeal={deal}
          onOffer={offer}
        />
      </div>
    </section>
  )
}
