/**
 * Tactix FM — what an offer actually is, in words.
 *
 * Ola, chat 68: "Display the complete transaction clearly: which player I
 * give, which player I receive, the coin amount and the direction of
 * payment."
 *
 * WHY THIS IS A MODULE AND NOT A FEW LINES IN THE PAGE
 *
 * Until now the offers screen described every bid through one helper that
 * named the man being bought and nothing else:
 *
 *     `${o.player.name} · ${o.player.position} · ${o.player.overall_rating}`
 *
 * So a SWAP read exactly like a cash bid, and a manager could press Accept
 * without being told which of his own players was leaving. GET /api/offers
 * never even sent the other man. Getting that right means four questions --
 * who leaves, who arrives, how much, and which way the money goes -- and all
 * four flip depending on whether you made the offer or received it. That is
 * worth one place with tests rather than four ternaries in the markup.
 *
 * NOTHING HERE TALKS TO THE DATABASE. It turns a row into sentences, so the
 * same answers can be tested without a browser (sim/offer-deal.ts) and shown
 * on a fixtures page without a server (app/dev/offers).
 *
 * THE FEE SIGN, which is the part that is easy to get backwards. A fee is
 * always written from the BUYER's side -- the club that made the offer:
 *
 *   fee > 0   the buyer pays the seller
 *   fee = 0   nothing changes hands (only possible on a swap)
 *   fee < 0   the SELLER pays the buyer to take the man away
 *
 * complete_offer moves coins on exactly that reading, so the page must too.
 * A counter replaces the figure: coalesce(counter_fee, fee), which is what
 * the database itself charges.
 */

export interface DealPlayer {
  id?: string
  name: string
  position: string
  overall_rating: number
  age?: number
  profile?: string | null
}

export interface OfferRow {
  id: string
  fee: number
  counter_fee: number | null
  rounds?: number
  status: string
  message: string | null
  expires_at: string
  from_club_id: string
  to_club_id: string
  fromClub: string
  toClub: string
  /** the man the offer is FOR: he belongs to to_club_id */
  player: DealPlayer | null
  /** the man offered in exchange, if any: he belongs to from_club_id */
  swapPlayer?: DealPlayer | null
}

export type MoneyWay = 'to-me' | 'from-me' | 'none'

export interface Deal {
  /** did I make this offer, or receive it */
  side: 'made' | 'received'
  /** the club at the other end */
  them: string
  /** the man who would leave my squad */
  out: DealPlayer | null
  /** the man who would join my squad */
  in: DealPlayer | null
  isSwap: boolean
  /** the figure that would actually be charged, always positive */
  amount: number
  /** which way those coins move, from where I am standing */
  money: MoneyWay
  /** was this figure agreed by a counter rather than the opening bid */
  countered: boolean
  /** one line describing the deal */
  headline: string
  /** the whole deal in a sentence, for a confirmation */
  confirm: string
}

const fmt = (n: number) => Math.abs(n).toLocaleString('en-GB')
const who = (p: DealPlayer | null) =>
  p ? `${p.name} (${p.position} ${p.overall_rating})` : 'a player'

/**
 * Read one offer from the point of view of the club looking at it.
 *
 * `myClubId` decides everything: the same row is "they want my man" to one
 * manager and "I want his man" to the other.
 */
export function readDeal(o: OfferRow, myClubId: string): Deal {
  const side: 'made' | 'received' = o.from_club_id === myClubId ? 'made' : 'received'
  const agreed = o.counter_fee ?? o.fee
  const isSwap = Boolean(o.swapPlayer)

  // the man the offer is for belongs to to_club_id; the swap man to from_club_id
  const theirs = side === 'made' ? o.player : (o.swapPlayer ?? null)
  const mine = side === 'made' ? (o.swapPlayer ?? null) : o.player

  /**
   * A positive fee is money from the BUYER (from_club_id) to the seller. So
   * it comes TO me when I received the offer, and leaves me when I made it;
   * a negative fee is the same sentence the other way round.
   */
  const money: MoneyWay =
    agreed === 0
      ? 'none'
      : (agreed > 0) === (side === 'received')
        ? 'to-me'
        : 'from-me'

  const coins = `${fmt(agreed)} coin${Math.abs(agreed) === 1 ? '' : 's'}`

  let headline: string
  if (!isSwap) {
    headline =
      side === 'received'
        ? `${o.fromClub} offer ${fmt(agreed)} for ${who(mine)}`
        : `${fmt(agreed)} to ${o.toClub} for ${who(theirs)}`
  } else if (agreed === 0) {
    headline =
      side === 'received'
        ? `${o.fromClub} want ${who(mine)} and offer ${who(theirs)}, straight across`
        : `${who(theirs)} for ${who(mine)}, straight across`
  } else {
    const extra = money === 'to-me' ? `plus ${fmt(agreed)} to you` : `and ${fmt(agreed)} from you`
    headline =
      side === 'received'
        ? `${o.fromClub} want ${who(mine)} and offer ${who(theirs)}, ${extra}`
        : `${who(theirs)} for ${who(mine)}, ${extra}`
  }

  const movement: string[] = []
  if (mine) movement.push(`${mine.name} leaves for ${side === 'received' ? o.fromClub : o.toClub}`)
  if (theirs) movement.push(`${theirs.name} joins you`)
  const cash =
    money === 'none'
      ? 'no coins change hands'
      : money === 'to-me'
        ? `${coins} come to you`
        : `${coins} leave you`

  const confirm = `${movement.join(', ')}, and ${cash}.`

  return {
    side,
    them: side === 'made' ? o.toClub : o.fromClub,
    out: mine,
    in: theirs,
    isSwap,
    amount: Math.abs(agreed),
    money,
    countered: o.counter_fee !== null,
    headline,
    confirm: confirm.charAt(0).toUpperCase() + confirm.slice(1),
  }
}

/** "6h left", or "gone" once it has expired. */
export function timeLeft(at: string, now = Date.now()): string {
  const ms = new Date(at).getTime() - now
  if (ms <= 0) return 'gone'
  const hours = Math.floor(ms / 3600000)
  return hours >= 1 ? `${hours}h left` : `${Math.max(1, Math.round(ms / 60000))}m left`
}
