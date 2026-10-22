/**
 * Tactix FM — does the offers screen describe the deal correctly?
 *
 *   npx --yes tsx sim/offer-deal.ts
 *
 * Every shape an offer can take, read from both ends. The sign of the fee is
 * the part that is easy to get backwards -- the same row must say "coins come
 * to you" to one manager and "coins leave you" to the other -- so each case
 * is checked from the buyer's side AND the seller's side.
 *
 * Nothing here touches a database or a browser.
 */

import { readDeal, timeLeft } from '../lib/offerDeal'
import type { OfferRow, DealPlayer } from '../lib/offerDeal'

const MINE = 'club-mine'
const THEIRS = 'club-theirs'

const man = (name: string, position: string, rating: number): DealPlayer =>
  ({ name, position, overall_rating: rating })

const DIALLO = man('J. Diallo', 'CB', 72)
const ADEYEMI = man('K. Adeyemi', 'CAM', 66)

/**
 * `buyer` is the club that MADE the offer. player belongs to the seller;
 * swapPlayer, when there is one, belongs to the buyer.
 */
function offer(opts: {
  buyer: 'me' | 'them'
  fee: number
  counter?: number | null
  swap?: boolean
}): OfferRow {
  const iAmBuyer = opts.buyer === 'me'
  return {
    id: 'o1',
    fee: opts.fee,
    counter_fee: opts.counter ?? null,
    status: opts.counter != null ? 'countered' : 'pending',
    message: null,
    expires_at: new Date(Date.now() + 6 * 3600_000).toISOString(),
    from_club_id: iAmBuyer ? MINE : THEIRS,
    to_club_id: iAmBuyer ? THEIRS : MINE,
    fromClub: iAmBuyer ? 'My FC' : 'Their FC',
    toClub: iAmBuyer ? 'Their FC' : 'My FC',
    // the man being bought always belongs to to_club_id
    player: iAmBuyer ? ADEYEMI : DIALLO,
    swapPlayer: opts.swap ? (iAmBuyer ? DIALLO : ADEYEMI) : null,
  }
}

let fail = 0
const ok = (name: string, cond: boolean, got = '') => {
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '\n          got: ' + got}`)
  if (!cond) fail++
}
const head = (s: string) => console.log(`\n${s}`)

// ------------------------------------------------------------ cash only

head('a cash bid for one of my players')
{
  const d = readDeal(offer({ buyer: 'them', fee: 64541 }), MINE)
  ok('I am the one receiving it', d.side === 'received', d.side)
  ok('my man leaves', d.out?.name === 'J. Diallo', String(d.out?.name))
  ok('nobody arrives', d.in === null, String(d.in))
  ok('the coins come to me', d.money === 'to-me', d.money)
  ok('the figure is right', d.amount === 64541, String(d.amount))
  ok('the headline names club, money and man',
    d.headline === 'Their FC offer 64,541 for J. Diallo (CB 72)', d.headline)
  ok('the confirmation is the whole deal',
    d.confirm === 'J. Diallo leaves for Their FC, and 64,541 coins come to you.', d.confirm)
}

head('the same bid seen by the club that made it')
{
  const d = readDeal(offer({ buyer: 'me', fee: 64541 }), MINE)
  ok('I made it', d.side === 'made', d.side)
  ok('their man arrives', d.in?.name === 'K. Adeyemi', String(d.in?.name))
  ok('none of mine leaves', d.out === null, String(d.out))
  ok('the coins leave me', d.money === 'from-me', d.money)
  ok('the confirmation reads from my side',
    d.confirm === 'K. Adeyemi joins you, and 64,541 coins leave you.', d.confirm)
}

// ---------------------------------------------------------- swap, no cash

head('a straight swap, nothing either way')
{
  const d = readDeal(offer({ buyer: 'them', fee: 0, swap: true }), MINE)
  ok('it knows it is a swap', d.isSwap)
  ok('my man leaves', d.out?.name === 'J. Diallo', String(d.out?.name))
  ok('their man arrives', d.in?.name === 'K. Adeyemi', String(d.in?.name))
  ok('no money either way', d.money === 'none' && d.amount === 0, `${d.money} ${d.amount}`)
  ok('the headline says straight across',
    d.headline === 'Their FC want J. Diallo (CB 72) and offer K. Adeyemi (CAM 66), straight across',
    d.headline)
  ok('the confirmation names both men and the absence of money',
    d.confirm === 'J. Diallo leaves for Their FC, K. Adeyemi joins you, and no coins change hands.',
    d.confirm)
}

// ------------------------------------------------- swap, buyer tops it up

head('a swap where the bidder adds coins')
{
  const d = readDeal(offer({ buyer: 'them', fee: 20000, swap: true }), MINE)
  ok('the coins come to me', d.money === 'to-me', d.money)
  ok('the headline says who the money is for',
    d.headline.endsWith('plus 20,000 to you'), d.headline)
  ok('the confirmation is complete',
    d.confirm === 'J. Diallo leaves for Their FC, K. Adeyemi joins you, and 20,000 coins come to you.',
    d.confirm)
}

head('and the same deal seen by the bidder')
{
  const d = readDeal(offer({ buyer: 'me', fee: 20000, swap: true }), MINE)
  ok('the coins leave me', d.money === 'from-me', d.money)
  ok('my man is the one going out', d.out?.name === 'J. Diallo', String(d.out?.name))
  ok('their man is the one coming in', d.in?.name === 'K. Adeyemi', String(d.in?.name))
  ok('the confirmation is complete',
    d.confirm === 'J. Diallo leaves for Their FC, K. Adeyemi joins you, and 20,000 coins leave you.',
    d.confirm)
}

// ----------------------------------------------- swap, the seller pays up

head('a swap where the SELLER pays to get rid of him')
{
  const d = readDeal(offer({ buyer: 'them', fee: -15000, swap: true }), MINE)
  ok('I am the seller here', d.side === 'received', d.side)
  ok('so the coins leave me', d.money === 'from-me', d.money)
  ok('the amount is shown without the minus sign', d.amount === 15000, String(d.amount))
  ok('the headline says the money is mine to find',
    d.headline.endsWith('and 15,000 from you'), d.headline)
  ok('the confirmation says so too',
    d.confirm.endsWith('and 15,000 coins leave you.'), d.confirm)
}

head('and the bidder sees the same money arriving')
{
  const d = readDeal(offer({ buyer: 'me', fee: -15000, swap: true }), MINE)
  ok('the coins come to me', d.money === 'to-me', d.money)
  ok('the confirmation says so', d.confirm.endsWith('and 15,000 coins come to you.'), d.confirm)
}

// ------------------------------------------------------------ counters

head('a counter replaces the figure')
{
  const d = readDeal(offer({ buyer: 'them', fee: 50000, counter: 90000 }), MINE)
  ok('the countered figure is the one shown', d.amount === 90000, String(d.amount))
  ok('and it is marked as countered', d.countered)
  ok('the direction is unchanged', d.money === 'to-me', d.money)
}

head('a counter on a swap can flip the direction of the money')
{
  const d = readDeal(offer({ buyer: 'them', fee: 20000, counter: -5000, swap: true }), MINE)
  ok('the figure follows the counter', d.amount === 5000, String(d.amount))
  ok('and the money now leaves me', d.money === 'from-me', d.money)
  ok('the confirmation keeps both men',
    d.confirm === 'J. Diallo leaves for Their FC, K. Adeyemi joins you, and 5,000 coins leave you.',
    d.confirm)
}

head('a counter down to nothing on a swap')
{
  const d = readDeal(offer({ buyer: 'them', fee: 20000, counter: 0, swap: true }), MINE)
  ok('no money moves', d.money === 'none' && d.amount === 0, `${d.money} ${d.amount}`)
  ok('and it reads as a straight exchange', d.headline.endsWith('straight across'), d.headline)
}

// ------------------------------------------------------------ the clock

head('how long is left')
{
  const now = Date.now()
  ok('hours', timeLeft(new Date(now + 6 * 3600_000).toISOString(), now) === '6h left')
  ok('minutes under an hour', timeLeft(new Date(now + 20 * 60_000).toISOString(), now) === '20m left')
  ok('gone', timeLeft(new Date(now - 1000).toISOString(), now) === 'gone')
}

console.log('')
console.log(fail === 0 ? 'Every check passed.' : `${fail} check(s) failed.`)
process.exit(fail === 0 ? 0 : 1)
