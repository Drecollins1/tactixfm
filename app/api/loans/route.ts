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
 * THE SHOP WINDOW, ONE PAGE OF IT.
 *
 * EXPORTED, BECAUSE THE MARKET SHOWS THE SAME LIST. /api/market's loan view
 * is this list, not a second one built from the column -- that is the whole
 * of the "both screens agree" requirement, and the way to keep it true is
 * to have one function rather than two that are checked against each other.
 *
 * AND IT IS loan_window THAT DECIDES, not this. The filtering, the
 * availability judgement, the fee ceiling, a computer club's floor and the
 * paging are all in that one SQL statement. This maps its columns to the
 * names the screens use and does no thinking of its own:
 *
 *   * the page comes off the FILTERED rows, so an eligible advert from last
 *     week cannot be pushed off the end by dormant ones placed today;
 *   * the fees come back with the row, so drawing thirty men is one round
 *     trip rather than sixty-one.
 */
export const WINDOW_PAGE = 30

export interface WindowRow extends Record<string, unknown> {
  id: string
  clubId: string
  clubName: string
}

/**
 * WHERE THE LAST PAGE STOPPED: the exact man, not a count of rows.
 *
 * `<when he was advertised>|<his id>`, which is the window's whole sort key.
 * It travels in a query parameter and comes back from an untrusted place, so
 * it is PARSED rather than trusted: anything that is not an instant and a
 * uuid is no cursor at all and the window starts again at the top. There is
 * nothing to exploit in it either way -- it only ever narrows a list of
 * things every manager may already see -- but a malformed one must mean
 * "the first page", not an error on a browse.
 */
export interface WindowCursor { at: string | null; id: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function readCursor(raw: string | null): WindowCursor | null {
  if (!raw) return null
  const cut = raw.lastIndexOf('|')
  if (cut < 0) return null
  const at = raw.slice(0, cut)
  const id = raw.slice(cut + 1)
  if (!UUID.test(id)) return null
  if (at !== '' && Number.isNaN(Date.parse(at))) return null
  return { at: at === '' ? null : at, id }
}

export const writeCursor = (c: WindowCursor): string => `${c.at ?? ''}|${c.id}`

export class WindowFailed extends Error {}

export async function loanWindow(
  viewerClub: string | null, after: WindowCursor | null,
): Promise<{
  rows: WindowRow[]; total: number; more: boolean; cursor: string | null
}> {
  /**
   * ONE MORE THAN A PAGE, and the extra one is thrown away.
   *
   * Whether there is another page is then a fact about the rows rather than
   * arithmetic on a count -- and it has to be, because the count can move
   * under a cursor: an advert placed while a manager is paging raises the
   * total and sorts above him, so `loaded < total` would promise a page
   * that is not below him.
   */
  const [rowsRes, totalRes, mineRes] = await Promise.all([
    supabaseAdmin.rpc('loan_window', {
      p_viewer_club: viewerClub,
      p_limit: WINDOW_PAGE + 1,
      p_after_at: after?.at ?? null,
      p_after_id: after?.id ?? null,
    }),
    supabaseAdmin.rpc('loan_window_count', { p_viewer_club: viewerClub }),
    /**
     * WHO HE HAS ALREADY ASKED FOR, read here rather than by each caller.
     *
     * It was the Loans screen's job at first, and the market -- which shows
     * the same rows -- then invited a manager to ask a second time for a man
     * he was already waiting on, which propose_loan refuses as
     * ALREADY_PROPOSED. One row of state belongs with the rows it describes.
     */
    viewerClub
      ? supabaseAdmin.from('loans')
        .select('id, player_id, fee')
        .eq('borrow_club_id', viewerClub)
        .eq('status', 'pending')
        .gt('expires_at', new Date().toISOString())
      : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
  ])

  /**
   * AND IF ANY OF THE THREE FAILED, SAY SO.
   *
   * All three used to be destructured as `{ data }` with the error thrown
   * away, so a failed query became an empty array or a zero and the screen
   * said "nobody is offered for loan just now" -- a sentence about the game
   * when the truth was a sentence about the database. Worse for the count:
   * a zero there also said "no more pages", so the rest of the window
   * disappeared with no way to ask for it.
   *
   * A browse that cannot read its rows has FAILED, and the screens show
   * that and offer the retry. Nothing here is partially useful: the count
   * without the rows is a number with nothing under it.
   */
  const bad = [rowsRes.error, totalRes.error, mineRes.error].find(Boolean)
  if (bad) {
    /**
     * THE DETAIL GOES TO THE LOG, THE SENTENCE GOES TO THE MANAGER.
     *
     * The first version handed the database's own words through to the
     * screen, which read "Could not find the function
     * public.loan_window(p_after_at, p_after_id, p_limit, p_viewer_club) in
     * the schema cache" on a manager's phone -- seen on the bench. True,
     * useless to him, and the shape of the schema is nobody's business but
     * ours. He gets a sentence he can act on; we get the rest, where it is
     * actually read.
     */
    console.error('loan_window failed:', bad)
    throw new WindowFailed(
      'The loan list would not load just now. Try again in a moment.')
  }

  const rows = rowsRes.data
  const total = totalRes.data
  const mine = mineRes.data
  const asked = new Map(
    ((mine ?? []) as Record<string, unknown>[]).map((l) =>
      [String(l.player_id), { id: String(l.id), fee: Number(l.fee ?? 0) }]))
  /**
   * TRIMMED BEFORE IT IS MAPPED, and the cursor taken off the RAW row.
   *
   * The sort key is `listed_at` and the id, and `listed_at` is not a field
   * any screen shows -- so it never goes on the wire at all, rather than
   * being mapped in and picked back out.
   */
  const raw = (rows ?? []) as Record<string, unknown>[]
  const more = raw.length > WINDOW_PAGE
  const page = more ? raw.slice(0, WINDOW_PAGE) : raw
  const last = page[page.length - 1]

  const out = page.map((p) => ({
    id: String(p.id),
    name: p.name as string,
    age: Number(p.age ?? 0),
    position: p.position as string,
    overall_rating: Number(p.overall_rating ?? 0),
    potential_rating: Number(p.potential_rating ?? 0),
    profile: (p.profile as string) ?? null,
    squad_role: (p.squad_role as string) ?? null,
    injured_for: Number(p.injured_for ?? 0),
    no_fee: Boolean(p.no_fee),
    /* every row here passed loan_listing_state, so none of them is away,
       marked, or in anybody's eleven -- said once rather than per screen */
    not_for_sale: false,
    owner_club_id: null,
    away: false,
    loan_listed: true,
    cap: Number(p.cap ?? 0),
    min: Number(p.min ?? 0),
    clubId: String(p.club_id),
    clubName: (p.club_name as string) ?? '',
    tier: (p.tier as string) ?? null,
    league: (p.league as string) ?? null,
    human: Boolean(p.human),
    asked: asked.get(String(p.id)) ?? null,
  }))

  return {
    rows: out,
    total: Number(total ?? 0),
    more,
    /* where to carry on from, or null when this was the end */
    cursor: more && last
      ? writeCursor({
        at: (last.listed_at as string | null) ?? null,
        id: String(last.id),
      })
      : null,
  }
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

    const params = new URL(request.url).searchParams
    const clubId = params.get('club')
    /* 112: where the last page of the shop window stopped. A nonsense value
       is the first page rather than an error -- it is a browse, not a
       transaction. */
    const after = readCursor(params.get('after'))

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
        .select('id, name, age, position, overall_rating, potential_rating, profile, squad_role, injured_for, no_fee, not_for_sale, owner_club_id, loan_until, club_id, loan_listed')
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

      /**
       * 112: AND WHETHER THE BADGE IS TRUE, from loan_listing_state and not
       * from the column.
       *
       * The row beside it already says "in their eleven" or "not for sale"
       * when the game would refuse; a badge reading "Available for loan" on
       * the same card, taken straight off the flag, would contradict it.
       * The state is what the shop window filters on, so the two screens say
       * the same thing about the same man.
       *
       * ONE CALL for the whole squad, and only for the men who carry the
       * flag at all -- usually nought to a handful.
       */
      const advertised = (players ?? [])
        .filter((p) => p.loan_listed).map((p) => p.id as string)
      const live = new Set<string>()
      if (advertised.length > 0) {
        const { data: states } = await supabaseAdmin.rpc('loan_listing_states', {
          p_players: advertised,
        })
        for (const s of (states ?? []) as { player_id: string; state: string }[]) {
          if (s.state === 'listed') live.add(String(s.player_id))
        }
      }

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
          /* the badge is the STATE, not the flag (112) */
          loan_listed: live.has(String(p.id)),
          cap: caps.get(String(p.id)) ?? 0,
          min: mins.get(String(p.id)) ?? 0,
          asked: pending.get(String(p.id)) ?? null,
          away: Boolean(p.owner_club_id),
        })),
      })
    }

    if (!mine) {
      return NextResponse.json({
        ok: true, returnsAt, clubs: [], out: [], in: [], made: [], received: [],
        listed: [], listedTotal: 0, listedMore: false,
        listedCursor: null, listedError: null,
      })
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

    /**
     * THE SHOP WINDOW (112): every man his own manager has advertised, across
     * every club, league and tier.
     *
     * WHY IT LIVES HERE AND NOT IN /api/market. That route is scoped to the
     * manager's own league on purpose -- the comment at the top of this file
     * has said so since 110 -- and "across all tiers and divisions" is this
     * screen's job. The market still shows the badge for the clubs it already
     * reads; the all-leagues reading is here and nowhere else.
     *
     * EVERY ROW IS ASKABLE RIGHT NOW. The column alone is not enough: a
     * listed man who has since been put in the eleven, marked not for sale,
     * lent out, or whose club has filled its two loan places cannot be lent
     * today, and an advert for him would be one a manager taps and is refused
     * for. loan_listing_state is the single place that decides, and it is
     * asked rather than reimplemented -- the same division of labour this
     * route keeps with loan_fee_cap.
     *
     * The asker-side refusals are NOT pre-empted and must not be: whether
     * this manager has a free loan place, room in his squad, the coins, or
     * has already agreed a loan with that club this season depends on who is
     * asking, and propose_loan says so in words when he asks.
     *
     * NEWEST FIRST, AND SIXTY AT MOST. The cap bounds the two fee calls per
     * man below; a window with more than sixty men in it is a browse, not a
     * list, and the club view is still there for that.
     */
    /**
     * THE WINDOW IS PART OF THIS SCREEN, NOT THE WHOLE OF IT.
     *
     * Who is here on loan, who of mine is away and what I have been asked
     * are all read above and are all still worth showing. So a window that
     * cannot be read FAILS IN PLACE: `listedError` carries the reason, the
     * screen prints it where the list would be, and the rest of the page is
     * untouched. Returning ok:false for the whole route would blank four
     * working lists to report a fault in a fifth.
     */
    let win: Awaited<ReturnType<typeof loanWindow>> | null = null
    let listedError: string | null = null
    try {
      win = await loanWindow(mine.id, after)
    } catch (e) {
      listedError = e instanceof WindowFailed ? e.message
        : 'Could not read the loan list.'
      console.error('loan_window', e)
    }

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
      /**
       * 112: THE MEN WHOSE MANAGERS HAVE SAID THEY WOULD LEND THEM, every
       * club and every tier, newest advert first. Each one is askable at the
       * moment this was read; the sheet that opens is the same sheet.
       *
       * ONE PAGE OF THEM, and `listedTotal` is how many there are in all --
       * counted over the same filter, so the number on the chip is the
       * number of men a manager can actually reach, not the number of rows
       * that happened to fit.
       *
       * `listedCursor` is where to carry on from, and null means this was
       * the end. `listedError` is set INSTEAD of all of it when the window
       * could not be read -- an empty list and an error are different
       * things and the screen says which.
       */
      listed: win?.rows ?? [],
      listedTotal: win?.total ?? 0,
      listedMore: win?.more ?? false,
      listedCursor: win?.cursor ?? null,
      listedError,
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
