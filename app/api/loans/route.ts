/**
 * Tactix FM — borrowing a player  (/api/loans)
 *
 * GET  (no club)    this manager's loans -- in, out, proposed, received --
 *                   plus every managed club in the game to browse
 * GET  ?club=<id>   that club's squad, with what may be borrowed and for what
 * POST { playerId, fee }        propose a loan
 * POST { loanId, action }       accept, refuse, withdraw, return
 *
 * WHY (Ola, 19 November): managers may loan players between clubs across ALL
 * leagues and tiers, in both directions. PLAYER-LOANS.md at the root carries
 * the whole rule set.
 *
 * EVERY RULE IS THE DATABASE'S. propose_loan and answer_loan decide the
 * window, the caps, the fee ceiling, the squad arithmetic, the keeper
 * minimums, the one-agreement-per-pair, whether a club is managed at all and
 * whether a match is in play. Nothing on this route or on the page it feeds
 * can talk anyone into a loan the game would refuse -- which is the same
 * division of labour /api/offers has.
 *
 * ALL LEAGUES, AND ONLY HERE. othersInLeague() in /api/market is scoped to
 * the manager's own league and is deliberately left exactly as it is: the
 * free-agent pool keeps its tier rules and buy_player keeps
 * `market_tier = v_club.league_tier`. The all-leagues reading lives in this
 * file and nowhere else.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { rolloverGateIso } from '../../../lib/rolloverGate'

async function managerFrom(request: Request) {
  const header = request.headers.get('authorization') ?? ''
  const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
  if (!token) return null
  const { data } = await supabaseAdmin.auth.getUser(token)
  return data?.user?.id ?? null
}

const MESSAGES: Record<string, string> = {
  WINDOW_SHUT: 'The transfer window is shut.',
  NO_CLUB: 'You have not claimed a club yet.',
  NO_PLAYER: 'That player does not exist.',
  NOT_A_SENIOR: 'He is an academy boy, not a senior player.',
  NOT_AT_A_CLUB: 'He is not at a club.',
  ALREADY_YOURS: 'He already plays for you.',
  ON_LOAN: 'He is on loan, so he cannot be moved.',
  NOT_FOR_SALE: 'His club have marked him not for sale.',
  GONE: 'He has retired.',
  /* 111: a computer club answers now. This is left for the one case that
     remains -- a BORROWER with no manager, which only a broken session
     could produce -- and reworded so it no longer says computer clubs
     refuse, which they do not. */
  NOT_MANAGED: 'Only a managed club can borrow a player.',
  BAD_FEE: 'Offer a real amount, or nothing.',
  NO_FEE_PLAYER: 'He costs nothing, so he can only be borrowed for nothing.',
  FEE_TOO_HIGH: 'That is more than the limit for him.',
  NOT_ENOUGH_COINS: 'You do not have that many coins.',
  BORROW_FULL: 'You already have two players on loan.',
  LEND_FULL: 'They already have two players out on loan.',
  PAIR_USED: 'You have already agreed a loan with that club this season.',
  SQUAD_FULL: 'Your squad is full. Sell someone first.',
  SQUAD_TOO_SMALL: 'That would leave them fewer than 18 players of their own.',
  KEEPERS_NEEDED: 'That would leave them one goalkeeper.',
  IN_XI: 'He is in their starting eleven. They must take him out first.',
  MATCH_IN_PLAY: 'One of the clubs is playing. Try again at full time.',
  ALREADY_PROPOSED: 'You have already asked for him.',
  NO_LOAN: 'That request is gone.',
  LOAN_EXPIRED: 'That request has expired.',
  ALREADY_DECIDED: 'That has already been answered.',
  NOT_YOURS: 'That is not yours to answer.',
  BAD_ACTION: 'That is not something you can do.',
  ALREADY_GONE: 'He has moved on.',
  SEASON_OVER: 'That request was made in a season that has ended.',
  LOAN_CHANGED: 'That request changed while you were answering it. Try again.',
  NO_OWNER_TO_RETURN_TO: 'His club is gone, so he cannot be sent back.',
}

const say = (message: string) => {
  for (const [code, text] of Object.entries(MESSAGES)) {
    if (message.includes(code)) return text
  }
  return message
}

/**
 * THE SELECT STRINGS ARE WRITTEN OUT IN FULL AT EVERY CALL, and not built
 * from a shared constant. supabase-js parses the column list at the TYPE
 * level; a string it cannot read as a literal falls back to
 * GenericStringError, and then every field access on the result is a type
 * error. A `const` assembled with `+` reads as exactly that.
 */
export async function GET(request: Request) {
  try {
    const managerId = await managerFrom(request)
    if (!managerId) {
      return NextResponse.json({ ok: false, error: 'You are not signed in.' }, { status: 401 })
    }

    const { data: mine } = await supabaseAdmin
      .from('clubs')
      .select('id, name, league_tier')
      .eq('claimed_by', managerId)
      .maybeSingle()

    // tidy-up, not load-bearing: every list below tests expires_at itself, so
    // a failed sweep leaves the screen right and only the rows untidy
    const { error: sweepError } = await supabaseAdmin.rpc('expire_loans')
    if (sweepError) console.error('expire_loans', sweepError.message)

    const { data: season } = await supabaseAdmin
      .from('seasons').select('end_date').eq('is_active', true).maybeSingle()
    /**
     * THE DATE HE COMES BACK, from the one helper that knows it. end_date is
     * only almost the Sunday -- it reads 00:59 WAT on the MONDAY -- and
     * rolloverGate.ts exists because that difference is a day and three
     * hours. loan_returns_at() in the database answers the same instant, and
     * sim/loan-gate.ts checks the two against each other.
     */
    const returnsAt = rolloverGateIso((season?.end_date as string | undefined) ?? null)

    const clubId = new URL(request.url).searchParams.get('club')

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
        .select('id, name, age, position, overall_rating, potential_rating, profile, squad_role, injured_for, no_fee, not_for_sale, owner_club_id, loan_until, club_id')
        .eq('club_id', clubId)
        .is('academy_club_id', null)
        .order('overall_rating', { ascending: false })

      /**
       * The ceiling for each man, asked of the database rather than worked
       * out here: loan_fee_cap is what answer_loan revalidates against, and
       * a second copy of `least(25%, 25000) rounded down` on this side is a
       * second chance to disagree with it.
       */
      const caps = new Map<string, number>()
      const mins = new Map<string, number>()
      for (const p of players ?? []) {
        const { data: cap } = await supabaseAdmin.rpc('loan_fee_cap', {
          p_rating: p.overall_rating, p_age: p.age,
        })
        caps.set(String(p.id), Number(cap ?? 0))
        /**
         * AND WHAT A COMPUTER CLUB WANTS (111), asked of the database for
         * the same reason: loan_min_fee is what decide_loan_ai measures the
         * offer against, and `half, rounded up, never above the cap` written
         * out again here would be a second chance to disagree with it.
         * A no_fee man is the one exemption and is shown as nothing.
         */
        const { data: min } = await supabaseAdmin.rpc('loan_min_fee', {
          p_rating: p.overall_rating, p_age: p.age,
        })
        mins.set(String(p.id), p.no_fee ? 0 : Number(min ?? 0))
      }

      const { data: asked } = await supabaseAdmin
        .from('loans')
        .select('id, player_id, fee, status, expires_at')
        .eq('borrow_club_id', mine?.id ?? '')
        .eq('status', 'pending')
        .gt('expires_at', new Date().toISOString())
      const pending = new Map<string, unknown>()
      for (const l of asked ?? []) pending.set(String(l.player_id), l)

      return NextResponse.json({
        ok: true,
        returnsAt,
        club: {
          id: club.id, name: club.name, tier: club.league_tier,
          badge: club.badge_color, human: Boolean(club.claimed_by),
        },
        mine: club.id === mine?.id,
        players: (players ?? []).map((p) => ({
          ...p,
          cap: caps.get(String(p.id)) ?? 0,
          min: mins.get(String(p.id)) ?? 0,
          asked: pending.get(String(p.id)) ?? null,
          away: Boolean(p.owner_club_id),
        })),
      })
    }

    if (!mine) {
      return NextResponse.json({ ok: true, returnsAt, clubs: [], out: [], in: [], made: [], received: [] })
    }

    /**
     * EVERY CLUB IN THE GAME, every league and every tier, which is the
     * approved requirement and the one thing the market screen cannot show.
     *
     * 111 TOOK THE FILTER OUT. Computer clubs used to be left out here
     * because propose_loan refused them outright, while this screen's own
     * lede promised "any club, in any league or any tier" -- the gap Ola
     * asked to close. decide_loan_ai answers for them now, so they belong in
     * the list. `human` tells them apart and the screen says which is which.
     */
    const { data: clubs } = await supabaseAdmin
      .from('clubs')
      .select('id, name, league_tier, badge_color, claimed_by')
      .order('name')

    const { data: memberships } = await supabaseAdmin
      .from('league_clubs')
      .select('club_id, league_id, leagues(name, tier)')
    const leagueOf = new Map<string, { name: string; tier: string | null }>()
    for (const m of (memberships ?? []) as Record<string, unknown>[]) {
      const l = m.leagues as { name?: string; tier?: string } | null
      leagueOf.set(String(m.club_id), { name: l?.name ?? '', tier: l?.tier ?? null })
    }

    const { data: loans } = await supabaseAdmin
      .from('loans')
      .select('id, player_id, owner_club_id, borrow_club_id, fee, status, player_name, owner_club_name, borrow_club_name, proposed_at, expires_at, decided_at, returned_at, decision_note')
      .or(`owner_club_id.eq.${mine.id},borrow_club_id.eq.${mine.id}`)
      .order('proposed_at', { ascending: false })
      .limit(60)

    const live = (loans ?? []).filter((l) => l.status === 'accepted' && !l.returned_at)
    const now = new Date().toISOString()

    return NextResponse.json({
      ok: true,
      returnsAt,
      clubId: mine.id,
      clubs: (clubs ?? [])
        .filter((c) => c.id !== mine.id)
        .map((c) => ({
          id: c.id, name: c.name, tier: c.league_tier, badge: c.badge_color,
          league: leagueOf.get(String(c.id))?.name ?? null,
          /* 111: the list is every club now, so the screen has to say which
             kind each one is -- a manager has 24 hours to answer, a computer
             club answers while you wait */
          human: Boolean(c.claimed_by),
        })),
      /** men of mine who are away, and men of theirs who are here */
      out: live.filter((l) => l.owner_club_id === mine.id),
      in: live.filter((l) => l.borrow_club_id === mine.id),
      /** asked for, and asked of me */
      made: (loans ?? []).filter((l) =>
        l.status === 'pending' && l.borrow_club_id === mine.id && String(l.expires_at) > now),
      received: (loans ?? []).filter((l) =>
        l.status === 'pending' && l.owner_club_id === mine.id && String(l.expires_at) > now),
      /** everything that is over, for the record */
      past: (loans ?? []).filter((l) =>
        l.status === 'returned' || l.status === 'refused' ||
        l.status === 'withdrawn' || l.status === 'expired').slice(0, 20),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not load loans.'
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
      const { data, error } = await supabaseAdmin.rpc('propose_loan', {
        p_manager: managerId,
        p_player: String(body.playerId),
        // nothing is a real answer, so a missing fee is zero and not an error
        p_fee: Math.round(Number(body.fee ?? 0)),
      })
      if (error) throw new Error(error.message)
      return NextResponse.json({ ok: true, result: data })
    }

    if (body?.loanId) {
      const action = String(body.action ?? '')
      if (action === 'return') {
        const { data, error } = await supabaseAdmin.rpc('return_loan_early', {
          p_manager: managerId, p_loan: String(body.loanId),
        })
        if (error) throw new Error(error.message)
        return NextResponse.json({ ok: true, result: data })
      }
      const { data, error } = await supabaseAdmin.rpc('answer_loan', {
        p_manager: managerId, p_loan: String(body.loanId), p_action: action,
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
