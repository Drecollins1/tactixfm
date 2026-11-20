/**
 * Tactix FM — offers for other clubs' players  (/api/offers)
 *
 * GET  ?club=<id>   the squad of any club, with what each man is worth and
 *                   whether this manager has a bid running for him
 * GET  (no club)    this manager's own offers: made and received
 * POST { playerId, fee }                     make an offer
 * POST { offerId, action, counter? }         accept, reject, counter, pay, withdraw
 *
 * WHY (chat 42, Ola): "managers should be able to approach another team to buy
 * players". The rules live in the database (make_offer, respond_offer) so the
 * page cannot talk anyone into a deal the game would not allow: the window
 * must be open, a squad may not fall below 18 or lose its second keeper, a
 * club with a match in play is off limits, and an unanswered offer dies after
 * 24 hours. A computer club answers at once -- yes above 110% of a man's
 * worth, a counter-offer above 80%, otherwise no.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'

async function managerFrom(request: Request) {
  const header = request.headers.get('authorization') ?? ''
  const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
  if (!token) return null
  const { data } = await supabaseAdmin.auth.getUser(token)
  return data?.user?.id ?? null
}

const MESSAGES: Record<string, string> = {
  WINDOW_SHUT: 'The transfer window is shut.',
  BAD_FEE: 'Offer a real amount.',
  NO_CLUB: 'You have not claimed a club yet.',
  NO_PLAYER: 'That player does not exist.',
  NOT_AT_A_CLUB: 'He is not at a club.',
  ALREADY_YOURS: 'He already plays for you.',
  FREE_AGENT: 'He costs nothing and cannot be bought.',
  NOT_ENOUGH_COINS: 'You do not have that many coins.',
  MATCH_IN_PLAY: 'One of the clubs is playing. Try again at full time.',
  SQUAD_TOO_SMALL: 'They are down to 18 players and cannot sell.',
  KEEPERS_NEEDED: 'That would leave a club with one goalkeeper.',
  NO_SWAP_PLAYER: 'That player does not exist.',
  SWAP_NOT_YOURS: 'You can only offer your own players.',
  SAME_PLAYER: 'That is the same player.',
  THEY_CANNOT_AFFORD_IT: 'They cannot pay that balance.',
  ALREADY_OFFERED: 'You already have an offer in for him.',
  NOT_FOR_SALE: 'He is not for sale.',
  NO_OFFER: 'That offer is gone.',
  OFFER_EXPIRED: 'That offer has expired.',
  NOT_YOUR_OFFER: 'That offer is not yours to answer.',
  ALREADY_DECIDED: 'That offer has already been answered.',
  NOT_COUNTERED: 'There is nothing to pay.',
  BAD_ACTION: 'That is not something you can do.',
  /**
   * THE THREE 110 ADDED TO THIS PATH. Without them `say()` falls through to
   * the raw message, so a manager would have been shown the word SQUAD_FULL.
   *
   *   ON_LOAN        make_offer and complete_offer now refuse a borrowed man
   *                  (110-1, 110-2, 110-5): he is not his club's to sell.
   *   SQUAD_FULL     complete_offer gained a 28-player ceiling it never had
   *                  (110-3). It is the straight-sale branch only, so a swap
   *                  at 28 still completes and never says this.
   *   OFFER_CHANGED  respond_offer and complete_offer read the offer once
   *                  unlocked to learn which clubs to lock, then read it
   *                  again under the locks (110-17, 110-21). If the pair
   *                  moved in between -- which needs the row to be rewritten
   *                  in those microseconds -- they refuse rather than decide
   *                  on the wrong clubs. Vanishingly rare, and it must still
   *                  read as English.
   */
  ON_LOAN: 'He is on loan from another club, so he cannot be part of a deal.',
  SQUAD_FULL: 'That would take a squad past 28 players.',
  OFFER_CHANGED: 'That offer changed while you were answering it. Try again.',
}

const say = (message: string) => {
  for (const [code, text] of Object.entries(MESSAGES)) {
    if (message.includes(code)) return text
  }
  return message
}

export async function GET(request: Request) {
  try {
    const managerId = await managerFrom(request)
    if (!managerId) {
      return NextResponse.json({ ok: false, error: 'You are not signed in.' }, { status: 401 })
    }

    const { data: mine } = await supabaseAdmin
      .from('clubs')
      .select('id, name')
      .eq('claimed_by', managerId)
      .maybeSingle()

    const clubId = new URL(request.url).searchParams.get('club')

    // tidy-up, not load-bearing: the list below tests expires_at itself, so a
    // failed sweep leaves the page right and only the rows untidy. Logged
    // rather than thrown, or one broken RPC takes the whole page down.
    const { error: sweepError } = await supabaseAdmin.rpc('expire_offers')
    if (sweepError) console.error('expire_offers', sweepError.message)

    if (clubId) {
      const { data: club } = await supabaseAdmin
        .from('clubs')
        .select('id, name, league_tier, badge_color, claimed_by')
        .eq('id', clubId)
        .maybeSingle()

      if (!club) {
        return NextResponse.json({ ok: false, error: 'No such club.' }, { status: 400 })
      }

      const { data: players } = await supabaseAdmin
        .from('players')
        .select('id, name, age, position, overall_rating, potential_rating, profile, squad_role, injured_for, no_fee, not_for_sale')
        .eq('club_id', clubId)
        .order('overall_rating', { ascending: false })

      const { data: prices } = await supabaseAdmin.rpc('squad_worth', { p_club: clubId })

      const value = new Map<string, number>()
      for (const row of (prices ?? []) as { id: string; price: number }[]) {
        value.set(String(row.id), Number(row.price))
      }

      // and the same test here, or a man carries "bid in" from an offer
      // that ran out hours ago and can no longer be raised or paid
      const { data: running } = await supabaseAdmin
        .from('offers')
        .select('player_id, fee, status, counter_fee, rounds')
        .eq('from_club_id', mine?.id ?? '')
        .in('status', ['pending', 'countered'])
        .gt('expires_at', new Date().toISOString())

      const bid = new Map<string, unknown>()
      for (const o of running ?? []) bid.set(String(o.player_id), o)

      /**
       * The manager's OWN squad, so he can put a man in the deal (chat 42).
       * Sent with the club he is looking at rather than fetched separately,
       * because the page needs both at once to work out a balance.
       */
      let ownSquad: unknown[] = []
      if (mine && club.id !== mine.id) {
        const { data: ours } = await supabaseAdmin
          .from('players')
          .select('id, name, age, position, overall_rating, squad_role')
          .eq('club_id', mine.id)
          .order('overall_rating', { ascending: false })

        const { data: ourPrices } = await supabaseAdmin.rpc('squad_worth', { p_club: mine.id })
        const ourValue = new Map<string, number>()
        for (const row of (ourPrices ?? []) as { id: string; price: number }[]) {
          ourValue.set(String(row.id), Number(row.price))
        }
        ownSquad = (ours ?? []).map((p) => ({ ...p, worth: ourValue.get(String(p.id)) ?? null }))
      }

      return NextResponse.json({
        ok: true,
        club: { id: club.id, name: club.name, tier: club.league_tier, badge: club.badge_color, human: Boolean(club.claimed_by) },
        mine: club.id === mine?.id,
        players: (players ?? []).map((p) => ({
          ...p,
          worth: value.get(String(p.id)) ?? null,
          offer: bid.get(String(p.id)) ?? null,
        })),
        ownSquad,
      })
    }

    if (!mine) {
      return NextResponse.json({ ok: true, made: [], received: [] })
    }

    /**
     * A LIVE OFFER IS ONE THAT HAS NOT RUN OUT (chat 45).
     *
     * The status column alone was the test, and the status is only moved to
     * 'expired' when expire_offers() next runs -- which until now happened
     * on a page load and nowhere else. So sixteen computer-club offers that
     * died on Wednesday evening were still being served as 'pending' on
     * Thursday morning, with Accept and Reject buttons that both answered
     * "The transfer window is shut."
     *
     * expires_at is checked here as well, so the page is right the moment
     * the deadline passes rather than the moment the sweep gets round to
     * it. make_offer already defines a standing offer this way -- status in
     * (pending, countered) AND expires_at > now() -- so this is the same
     * test the database applies, asked by the reader instead.
     */
    const { data: offers, error: offersError } = await supabaseAdmin
      .from('offers')
      /**
       * swap_player_id IS PART OF THE DEAL (chat 68).
       *
       * It was never selected, so the offers screen could not know a swap was
       * a swap: every bid arrived looking like cash for one man, and a
       * manager could press Accept without being told which of his own
       * players was leaving. The column has been on the table since 042 and
       * complete_offer has always moved that man; only the reading of it was
       * missing.
       */
      .select('id, player_id, swap_player_id, from_club_id, to_club_id, fee, counter_fee, rounds, status, message, expires_at, created_at')
      .or(`from_club_id.eq.${mine.id},to_club_id.eq.${mine.id}`)
      .in('status', ['pending', 'countered'])
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(40)
    if (offersError) throw new Error(offersError.message)

    // both men, so a swap can be named in full
    const playerIds = Array.from(
      new Set(
        (offers ?? [])
          .flatMap((o) => [o.player_id, o.swap_player_id])
          .filter(Boolean) as string[],
      ),
    )
    const clubIds = Array.from(
      new Set((offers ?? []).flatMap((o) => [o.from_club_id as string, o.to_club_id as string])),
    )

    const names = new Map<string, string>()
    if (clubIds.length > 0) {
      const { data: clubs } = await supabaseAdmin.from('clubs').select('id, name').in('id', clubIds)
      for (const c of clubs ?? []) names.set(c.id as string, c.name as string)
    }

    const men = new Map<string, Record<string, unknown>>()
    if (playerIds.length > 0) {
      const { data: players } = await supabaseAdmin
        .from('players')
        .select('id, name, position, overall_rating, age, profile')
        .in('id', playerIds)
      for (const p of players ?? []) men.set(p.id as string, p)
    }

    const shape = (o: Record<string, unknown>) => ({
      ...o,
      player: men.get(String(o.player_id)) ?? null,
      // null for a straight cash bid; the man going the other way for a swap
      swapPlayer: o.swap_player_id ? (men.get(String(o.swap_player_id)) ?? null) : null,
      fromClub: names.get(String(o.from_club_id)) ?? '',
      toClub: names.get(String(o.to_club_id)) ?? '',
    })

    return NextResponse.json({
      ok: true,
      clubId: mine.id,
      made: (offers ?? []).filter((o) => o.from_club_id === mine.id).map(shape),
      received: (offers ?? []).filter((o) => o.to_club_id === mine.id).map(shape),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not load offers.'
    return NextResponse.json({ ok: false, error: say(message) }, { status: 400 })
  }
}

export async function POST(request: Request) {
  try {
    const managerId = await managerFrom(request)
    if (!managerId) {
      return NextResponse.json({ ok: false, error: 'You are not signed in.' }, { status: 401 })
    }

    const body = await request.json().catch(() => null)

    if (body?.playerId) {
      const { data, error } = await supabaseAdmin.rpc('make_offer', {
        p_manager: managerId,
        p_player: String(body.playerId),
        p_fee: Math.round(Number(body.fee)),
        // a man offered in exchange, from the buyer's own squad (chat 42)
        p_swap_player: body.swapPlayerId ? String(body.swapPlayerId) : null,
      })
      if (error) throw new Error(error.message)
      return NextResponse.json({ ok: true, result: data })
    }

    if (body?.offerId) {
      const { data, error } = await supabaseAdmin.rpc('respond_offer', {
        p_manager: managerId,
        p_offer: String(body.offerId),
        p_action: String(body.action ?? ''),
        p_counter: body.counter === undefined || body.counter === null ? null : Math.round(Number(body.counter)),
      })
      if (error) throw new Error(error.message)
      return NextResponse.json({ ok: true, result: data })
    }

    return NextResponse.json({ ok: false, error: 'Nothing to do.' }, { status: 400 })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'That did not work.'
    return NextResponse.json({ ok: false, error: say(message) }, { status: 400 })
  }
}
