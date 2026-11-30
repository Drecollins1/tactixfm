/**
 * Tactix FM — Transfer market (coins only; no real money)
 *
 * GET  /api/market   -> this tier's free agents with prices, the manager's
 *                       own players with sell values, coins, window state
 * POST /api/market   -> { action: 'buy' | 'sell', playerId, expected }
 *
 * Rules (decided by Ola, chat 39):
 *   - Each tier has a shared pool of free agents (players with no club,
 *     tagged with market_tier). It is topped up to 30 whenever it runs low.
 *     Players a manager sells go back into the pool.
 *   - STARS (chat 39): 3 per tier, rated a band above it -- a Bronze star is
 *     66-73 where Bronze tops out at 65. They are what coins are for. A star
 *     is not simply bought: the manager makes an OFFER against a hidden
 *     asking price (95-110% of the guide since chat 41), so the choice is bid high and be
 *     sure, or bid low and risk another manager signing him. When one is
 *     signed another appears, so there is always something to chase.
 *   - Price by rating: 50=10k, 60=30k, 70=80k, 80=200k, 90=500k, smooth in
 *     between. Selling returns 70%. Prices are calculated ONLY by the
 *     database (player_price / sell_value), so what is shown is what is
 *     charged; 'expected' guards against a price changing in between.
 *   - Squad stays between 18 and 28, with at least 2 goalkeepers. A Starting
 *     XI player cannot be sold -- take him out of the XI first.
 *   - The window is whatever transfer_window_open() says (Sunday from 09:15 WAT,
 *     Monday and Tuesday since chat 41; Monday and Tuesday
 *     as of chat 40). This route no longer keeps its own copy of the rule.
 *
 * Buying and selling are done by buy_player() / sell_player() in the
 * database, each as ONE all-or-nothing step that locks the club and the
 * player, so two managers can never buy the same player and coins can never
 * go below zero.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { generateAtPositions, generateSelectionPool, generateStar, generateVeteran, type Position, type Tier } from '../../../lib/playerGenerator'
import { keeperFloor } from '../../../lib/keeperFloor'
import { moveFromRow } from '../../../lib/playerHistory'
/* 112: the shop window, from the route that owns it. Imported rather than
   rebuilt, so the market and the Loans screen cannot disagree about who is
   available -- see the `listed=1` branch below. */
import { loanWindow, readCursor, WindowFailed } from '../loans/route'

export const maxDuration = 30

const TIERS: Tier[] = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Elite']
const POOL_SIZE = 30
const STARS_PER_TIER = 3

/**
 * Free veterans on each tier's market (chat 41): no fee to sign, nothing back
 * when sold. Older players near the end -- worth a season or two.
 *
 * Ola's rules: THREE per tier, listed ONCE a season and not replaced when
 * signed, and a manager may sign only ONE a season -- "otherwise a manager
 * online can sign all 5 veterans." The one-a-season limit lives in
 * buy_player() in the database, so it cannot be dodged.
 */
const FREE_VETERANS = 3
const VETERAN_POSITIONS = ['CB', 'CM', 'ST', 'CB', 'CM', 'ST', 'GK', 'LB', 'RB', 'LM', 'RM', 'CAM', 'CDM'] as const

/**
 * Where a star's hidden asking price sits, against the price shown.
 *
 * 95 to 110 per cent since chat 41. It was 85 to 120 -- and older stars had
 * been made at up to 130 -- so K. Mokoena, shown at 66,000, wanted 83,500. Dare
 * offered 70,000, was turned down, and called the market difficult. Ola: relax
 * it. Now an offer at the shown price often works and one ten per cent over it
 * always does. Still a judgement, no longer a trap.
 */
const ASK_LOW = 0.95
const ASK_HIGH = 1.1

/** How many men one manager may keep on his shortlist (108). A proposed
 *  limit, not a proven necessity: it bounds the screen and the fan-out of
 *  the trigger that writes the notices. */
const SHORTLIST_CAP = 40

/** Offers a manager may make for one star in a day. */
const OFFERS_A_DAY = 3

const STAR_POSITIONS = ['ST', 'CF', 'LW', 'RW', 'CAM', 'CM', 'CB', 'GK'] as const
const SQUAD_MIN = 18
const SQUAD_MAX = 28

const MESSAGES: Record<string, string> = {
  ONE_FREE_A_SEASON: 'You have already signed your free veteran this season.',
  /**
   * No day of the week here any more (076). It said "It opens again on
   * Sunday morning", which was true while there was one window and is
   * wrong half the time now there are two -- on a Tuesday the next
   * opening is Thursday evening. The page is given windowOpensAt and
   * counts down to it; this sentence stops claiming to know.
   */
  WINDOW_CLOSED: 'The transfer window is closed.',
  WINDOW_SHUT: 'The transfer window is closed.',
  NO_CLUB: 'You have not claimed a club yet.',
  SQUAD_NOT_PICKED: 'Pick your squad before using the market.',
  NOT_AVAILABLE: 'That player has just been signed by someone else.',
  SQUAD_FULL: `Your squad is full (${SQUAD_MAX} players). Sell someone first.`,
  PRICE_CHANGED: 'That price has changed. Refresh and try again.',
  NOT_ENOUGH_COINS: 'You do not have enough coins.',
  BAD_OFFER: 'That is not an offer he would consider.',
  NO_OFFERS_LEFT: 'He will not talk again today. Come back tomorrow.',
  NOT_YOURS: 'That player is not in your squad.',
  /**
   * 110-9: sell_player's only ownership test was `club_id = v_club.id`, so a
   * borrower could sell someone else's player into the free-agent pool and
   * keep the coins. It refuses now, and `friendly()` falls through to
   * "Something went wrong: ON_LOAN" without this line.
   */
  ON_LOAN: 'He is on loan from another club. He is not yours to sell.',
  IN_XI: 'That player is in your Starting XI. Take him out of the XI first.',
  SQUAD_TOO_SMALL: `You need at least ${SQUAD_MIN} players. Buy someone first.`,
  NEED_TWO_KEEPERS: 'You must keep at least 2 goalkeepers.',
}

function friendly(message: string): string {
  for (const [code, text] of Object.entries(MESSAGES)) {
    if (message.includes(code)) return text
  }
  return `Something went wrong: ${message}`
}

/**
 * Is the window open? ASK THE DATABASE (chat 40).
 *
 * This used to be a second copy of the rule, written in TypeScript, saying
 * Monday to Friday. When the window moved to Monday and Tuesday, the database
 * changed and this did not -- so the page cheerfully said "Window open" on a
 * Thursday while every purchase would have been refused.
 *
 * transfer_window_open() is the rule. There is no second version of it.
 */
async function windowOpen(): Promise<boolean> {
  const { data, error } = await supabaseAdmin.rpc('transfer_window_open')
  if (error) {
    // if the question cannot be asked, assume shut rather than promise a
    // trade that will be refused a moment later
    return false
  }
  return data === true
}

/**
 * WHEN IT OPENS AND WHEN IT SHUTS, from the database too (076).
 *
 * The page used to be told only open-or-shut, and the closed message was
 * the sentence "It opens again on Sunday morning" -- which was hard-coded,
 * and with a second window on Thursday is wrong half the week. On a
 * Tuesday the next opening is Thursday evening, not Sunday.
 *
 * Both instants come back as ISO strings so the page can count down to
 * them in the manager's own clock while the schedule stays WAT.
 */
async function windowTimes(): Promise<{ opensAt: string | null; closesAt: string | null }> {
  const [opens, closes] = await Promise.all([
    supabaseAdmin.rpc('transfer_window_opens_at'),
    supabaseAdmin.rpc('transfer_window_closes_at'),
  ])
  return {
    opensAt: opens.error ? null : (opens.data as string | null),
    closesAt: closes.error ? null : (closes.data as string | null),
  }
}

async function managerFrom(request: Request) {
  const header = request.headers.get('authorization') ?? ''
  const token = header.toLowerCase().startsWith('bearer ')
    ? header.slice(7).trim()
    : ''

  if (!token) return { error: 'You are not signed in.', status: 401 as const }

  const { data, error } = await supabaseAdmin.auth.getUser(token)
  if (error || !data?.user) {
    return { error: 'Your session has expired. Sign in again.', status: 401 as const }
  }
  return { managerId: data.user.id }
}

/** Keep a tier's pool stocked with stars: when one is signed, another appears. */
/**
 * List this season's free veterans for a tier -- once (chat 41). The first
 * market visit of a season claims the listing; every later visit finds it
 * taken and does nothing, so a signed veteran is never replaced mid-season.
 * Last season's unsigned veterans leave the market as the new ones arrive.
 */
async function topUpVeterans(tier: Tier) {
  const { data: season } = await supabaseAdmin
    .from('seasons')
    .select('id')
    .eq('is_active', true)
    .maybeSingle()
  if (!season) return

  const { data: claimed, error } = await supabaseAdmin
    .from('veteran_listings')
    .upsert({ season_id: season.id, tier }, { onConflict: 'season_id,tier', ignoreDuplicates: true })
    .select('season_id')
  if (error) throw new Error(`Could not read the market: ${error.message}`)
  if (!claimed || claimed.length === 0) return

  await supabaseAdmin
    .from('players')
    .update({ market_tier: null, squad_role: 'Retired', retired_at: new Date().toISOString() })
    .is('club_id', null)
    .eq('market_tier', tier)
    .eq('no_fee', true)

  const taken = await namesOnTheShelf(tier)
  const fresh = Array.from({ length: FREE_VETERANS }, () => {
    const position = VETERAN_POSITIONS[Math.floor(Math.random() * VETERAN_POSITIONS.length)]
    const veteran = generateVeteran(tier, position, taken)
    taken.add(veteran.name)
    return {
      ...veteran,
      club_id: null,
      market_tier: tier,
      squad_role: 'Reserve',
      no_fee: true,
    }
  })

  const { error: insertErr } = await supabaseAdmin.from('players').insert(fresh)
  if (insertErr) throw new Error(`Could not find free players: ${insertErr.message}`)
}

/**
 * The names already on this tier's shelf.
 *
 * THE MARKET IS A LIST A MANAGER READS, so it earns the same promise a squad
 * gets: no two men of one surname sitting next to each other. Each top-up is
 * also its own batch, so the names are accumulated as they are drawn --
 * without that, two veterans added in the same call could still collide.
 *
 * It reads NAMES ONLY and never blocks the top-up: a market that cannot be
 * read is still filled, just without the courtesy.
 */
async function namesOnTheShelf(tier: Tier): Promise<Set<string>> {
  const { data } = await supabaseAdmin
    .from('players')
    .select('name')
    .is('club_id', null)
    .eq('market_tier', tier)
  return new Set((data ?? []).map((r) => r.name as string).filter(Boolean))
}

async function topUpStars(tier: Tier) {
  const { count, error } = await supabaseAdmin
    .from('players')
    .select('id', { count: 'exact', head: true })
    .is('club_id', null)
    .eq('market_tier', tier)
    .eq('is_star', true)

  if (error) throw new Error(`Could not read the market: ${error.message}`)

  const missing = STARS_PER_TIER - (count ?? 0)
  if (missing <= 0) return

  const taken = await namesOnTheShelf(tier)
  const fresh = Array.from({ length: missing }, () => {
    const position = STAR_POSITIONS[Math.floor(Math.random() * STAR_POSITIONS.length)]
    const player = generateStar(tier, position, taken)
    taken.add(player.name)
    return { ...player, club_id: null, market_tier: tier, squad_role: 'Reserve', is_star: true }
  })

  const { data: made, error: insertErr } = await supabaseAdmin
    .from('players')
    .insert(fresh)
    .select('id, overall_rating, age')

  if (insertErr) throw new Error(`Could not find a star: ${insertErr.message}`)

  // his asking price, hidden from everyone: somewhere around the guide
  for (const p of made ?? []) {
    // the guide allows for his age, the same as every other price (chat 41)
    const { data: guide } = await supabaseAdmin.rpc('player_price', {
      p_rating: p.overall_rating,
      p_age: p.age,
    })
    const base = Number(guide) || 0
    const asking = Math.round((base * (ASK_LOW + Math.random() * (ASK_HIGH - ASK_LOW))) / 500) * 500
    await supabaseAdmin.from('players').update({ asking_price: asking }).eq('id', p.id)
  }
}

// the keeper floor itself lives in lib/keeperFloor.ts, so that the market
// and sim/goalkeeper-projection.ts read one rule rather than two copies

/**
 * Keep a tier's pool at POOL_SIZE free agents, AND keep goalkeepers among
 * them (chat 60).
 *
 * THE SECOND HALF IS NEW, AND IT IS THE POINT. This function used to hold
 * the COUNT at thirty and leave the SHAPE to a shuffle: it drew from a
 * balanced thirty of which exactly three are goalkeepers, so about one
 * refilled player in ten was one. Managers buy keepers in preference to
 * everything else, so a tier's keeper share drifted down and was
 * replenished only by chance -- Gold was down to two, below what a
 * balanced pool would hold.
 *
 * That did not matter while the rollover generated a keeper for any human
 * club below two. It matters the moment that stops, which is what the
 * retirement change does. Measured over eight seasons with every manager
 * acting on his warning the day it appears: nineteen Bronze clubs need
 * about four replacement keepers a season between them, the market
 * supplied about 0.4, and nearly one club in five was left unable to
 * field a side.
 *
 * So the keeper shortfall is filled DELIBERATELY, with goalkeepers, and
 * it is allowed to push the pool past POOL_SIZE when it has to: a pool
 * sitting at thirty with no keeper in it is exactly the case the old code
 * could never recover from, because `missing` was zero and nothing was
 * inserted at all. The overflow is self-limiting -- the next call sees a
 * full pool and adds nothing.
 */
async function topUpPool(tier: Tier) {
  const [{ count, error }, { count: keepers, error: gkErr }, { count: managed, error: clubErr }] =
    await Promise.all([
      supabaseAdmin
        .from('players')
        .select('id', { count: 'exact', head: true })
        .is('club_id', null)
        .eq('market_tier', tier)
        .eq('is_star', false)
        // the free veterans are topped up on their own (chat 41)
        .eq('no_fee', false),
      /**
       * STARS DO NOT COUNT TOWARDS THE FLOOR. A star keeper is a band
       * above his tier and priced to match, so a floor satisfied by three
       * of them would be satisfied by players the manager who needs one
       * cannot afford -- which is the whole failure this floor exists to
       * prevent, wearing a different hat.
       *
       * Free veterans DO count: they cost nothing to sign, so they are
       * the most affordable keeper on the shelf, not the least.
       */
      supabaseAdmin
        .from('players')
        .select('id', { count: 'exact', head: true })
        .is('club_id', null)
        .eq('market_tier', tier)
        .eq('position', 'GK')
        .eq('is_star', false),
      supabaseAdmin
        .from('clubs')
        .select('id', { count: 'exact', head: true })
        .eq('league_tier', tier)
        .not('claimed_by', 'is', null),
    ])

  if (error) throw new Error(`Could not read the market: ${error.message}`)
  if (gkErr) throw new Error(`Could not count the goalkeepers: ${gkErr.message}`)
  if (clubErr) throw new Error(`Could not count the clubs: ${clubErr.message}`)

  const missing = Math.max(0, POOL_SIZE - (count ?? 0))
  const gkShort = Math.max(0, keeperFloor(managed ?? 0) - (keepers ?? 0))

  if (missing === 0 && gkShort === 0) return

  // the keepers first, because they are the ones that have to be there
  const taken = await namesOnTheShelf(tier)
  const keepers_ = generateAtPositions(
    tier,
    Array.from({ length: gkShort }, () => 'GK' as Position),
    taken,
  )
  for (const k of keepers_) taken.add(k.name)

  const fresh = [
    ...keepers_,
    // then a balanced 30 (3 GK, 9 DEF, 12 MID, 6 FWD), shuffled, for the
    // ordinary places still to fill. Named against the keepers as well as the
    // shelf, because the two lists end up as one screen.
    ...generateSelectionPool(tier, taken)
      .sort(() => Math.random() - 0.5)
      .slice(0, Math.max(0, missing - gkShort)),
  ].map((p) => ({ ...p, club_id: null, market_tier: tier, squad_role: 'Reserve' }))

  if (fresh.length === 0) return

  const { error: insertErr } = await supabaseAdmin.from('players').insert(fresh)
  if (insertErr) throw new Error(`Could not fill the market: ${insertErr.message}`)
}

export async function GET(request: Request) {
  try {
    const who = await managerFrom(request)
    if ('error' in who) {
      return NextResponse.json({ ok: false, error: who.error }, { status: who.status })
    }

    const { data: club, error: clubErr } = await supabaseAdmin
      .from('clubs')
      .select('id, name, league_tier, squad_selected_at')
      .eq('claimed_by', who.managerId)
      .maybeSingle()

    if (clubErr) throw new Error(`Could not read your club: ${clubErr.message}`)
    if (!club) {
      return NextResponse.json({ ok: false, error: MESSAGES.NO_CLUB }, { status: 400 })
    }

    /**
     * AT OTHER CLUBS (chat 73).
     *
     * Asked for on its own, and only when a manager switches to that half of
     * the Buy tab. Two reasons it is not part of the ordinary load: pricing a
     * whole league is nineteen squad_worth calls (measured at 270ms), and
     * every ordinary GET runs the pool top-ups, which generate players. A man
     * browsing other clubs' squads should not cause free agents to appear.
     *
     * It returns what the club page already returns, for the whole league at
     * once: who he is, which club, which role, what he is worth, and whether
     * this manager already has a live bid for him. Nothing new is decided
     * here and no transaction happens -- the bid itself goes through the
     * composer on the club page, which is the only place that builds one.
     */
    if (new URL(request.url).searchParams.get('others') === '1') {
      return NextResponse.json({
        ok: true,
        others: await othersInLeague(club.id as string, who.managerId),
      })
    }

    /**
     * OFFERED FOR LOAN (112) — AND THIS HALF IS NOT SCOPED TO HIS LEAGUE.
     *
     * The half above reads one league on purpose, and stays that way: a
     * purchase is a tier-bound thing and buy_player keeps
     * `market_tier = v_club.league_tier`. A LOAN IS NOT. 110's rule is "any
     * club, in any league or any tier", so a loan list that showed only his
     * own league would be a shop window with most of the shop missing --
     * which is exactly what the first version of this did, because it
     * filtered the league list rather than replacing it.
     *
     * IT IS THE SAME LIST THE LOANS SCREEN SHOWS. loanWindow is imported
     * from /api/loans rather than copied: one query, one availability
     * judgement, one place to be wrong. A second query here is how the two
     * screens came to disagree about a man who had just walked into his
     * club's starting eleven.
     *
     * It is a browse and it generates nothing: no pool top-up, no star
     * refresh, no transaction.
     */
    if (new URL(request.url).searchParams.get('listed') === '1') {
      const after = readCursor(new URL(request.url).searchParams.get('after'))
      /**
       * THIS BRANCH IS NOTHING BUT THE WINDOW, so a window that cannot be
       * read is a request that failed, and it says so rather than handing
       * back an empty list. The screen keeps the rows it already has.
       */
      try {
        const win = await loanWindow(club.id as string, after)
        return NextResponse.json({
          ok: true,
          listed: win.rows,
          listedTotal: win.total,
          listedMore: win.more,
          listedCursor: win.cursor,
        })
      } catch (e) {
        console.error('loan_window', e)
        return NextResponse.json({
          ok: false,
          error: e instanceof WindowFailed ? e.message
            : 'Could not read the loan list.',
        }, { status: 400 })
      }
    }

    /**
     * HIS SHORTLIST (108), asked for on its own, for the same two reasons
     * the half above is: it is a different query, and an ordinary market GET
     * runs the pool top-ups, which GENERATE players. Opening a saved list
     * should not make free agents appear.
     *
     * It is private. The rows are read by MANAGER, never by club, so there
     * is no request anyone can make that returns another man's list.
     */
    if (new URL(request.url).searchParams.get('list') === '1') {
      return NextResponse.json({
        ok: true,
        shortlist: await shortlistFor(who.managerId, club.id as string, String(club.league_tier)),
        shortlistCap: SHORTLIST_CAP,
      })
    }

    const tier = TIERS.includes(club.league_tier as Tier) ? (club.league_tier as Tier) : 'Bronze'

    await Promise.all([topUpPool(tier), topUpStars(tier), topUpVeterans(tier)])

    const [
      { data: pool, error: poolErr },
      { data: squad, error: squadErr },
      { data: manager },
      { data: offers },
    ] = await Promise.all([
      supabaseAdmin.rpc('market_pool', { p_tier: tier }),
      supabaseAdmin.rpc('squad_values', { p_club: club.id }),
      supabaseAdmin.from('managers').select('coins').eq('id', who.managerId).maybeSingle(),
      supabaseAdmin.rpc('offers_left', { p_manager: who.managerId }),
    ])

    if (poolErr) throw new Error(`Could not read the market: ${poolErr.message}`)
    if (squadErr) throw new Error(`Could not read your squad: ${squadErr.message}`)

    /**
     * WHERE EACH MAN HAS BEEN (chat 65, 68).
     *
     * The transfers table has held every move since 14 September and nothing
     * but a 48-hour news window has ever read it. Two queries add it to the
     * screen: the rows for the men on show, and the names of the clubs they
     * name. No migration, nothing written, and a player with no rows simply
     * has no history -- which is most of the pool.
     *
     * Club names are resolved here rather than stored on the row, so a club
     * the rollover has deleted comes back as a null id. The page says "a club
     * since dissolved" rather than dropping the move; keeping the name on the
     * row is the Phase 1 repair.
     */
    const onShow = [
      ...((pool ?? []) as { id: string }[]).map((p) => p.id),
      ...((squad ?? []) as { id: string }[]).map((p) => p.id),
    ]
    const history = await historyFor(onShow)

    /**
     * And what his own men have done this season, for the player panel:
     * squad_values is about money and does not carry it. His club only --
     * the pool is nobody's.
     */
    const stats = await statsFor(club.id)

    return NextResponse.json({
      ok: true,
      clubName: club.name,
      tier,
      history,
      stats,
      squadPicked: Boolean(club.squad_selected_at),
      windowOpen: await windowOpen(),
      // when the next one opens, and when the current or next one shuts
      // (076) -- so the page never has to guess at a day of the week
      ...(await windowTimes()),
      coins: manager?.coins ?? 0,
      squadMin: SQUAD_MIN,
      squadMax: SQUAD_MAX,
      pool: pool ?? [],
      // the men he has saved, so every row on this screen can show its star
      // (108). Ids only: the list itself is loaded on its own.
      shortlisted: await shortlistIds(who.managerId),
      shortlistCap: SHORTLIST_CAP,
      offersADay: OFFERS_A_DAY,
      // how many offers this manager has made today, per star
      offersMade: Object.fromEntries(
        ((offers ?? []) as { player_id: string; made: number }[]).map((o) => [o.player_id, o.made]),
      ),
      squad: squad ?? [],
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not load the market.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}

export async function POST(request: Request) {
  try {
    const who = await managerFrom(request)
    if ('error' in who) {
      return NextResponse.json({ ok: false, error: who.error }, { status: who.status })
    }

    const body = await request.json().catch(() => null)

    /**
     * SAVING A MAN IS NOT A TRANSACTION (108). No coins, no window, no
     * squad rule -- and nobody is told, least of all the owning manager.
     * It is a private note, so it is handled before the trading actions
     * and shares none of their checks.
     */
    if (body?.action === 'shortlist') {
      const { data, error } = await supabaseAdmin.rpc('shortlist_set', {
        p_manager: who.managerId,
        p_player: String(body?.playerId ?? ''),
        p_on: Boolean(body?.on),
      })
      if (error) {
        const m = error.message
        const text = m.includes('SHORTLIST_FULL')
          ? `Your shortlist is full (${SHORTLIST_CAP}). Take somebody off it first.`
          : m.includes('ALREADY_YOURS')
            ? 'He already plays for you.'
            : m.includes('NO_PLAYER')
              ? 'That player does not exist.'
              : 'Could not change your shortlist just now.'
        return NextResponse.json({ ok: false, error: text }, { status: 400 })
      }
      return NextResponse.json({ ok: true, result: data })
    }

    const action =
      body?.action === 'sell' ? 'sell'
      : body?.action === 'buy' ? 'buy'
      : body?.action === 'offer' ? 'offer'
      : null
    const playerId = body?.playerId ? String(body.playerId) : ''
    const expected = Number(body?.expected)

    if (!action || !playerId || !Number.isInteger(expected)) {
      return NextResponse.json(
        { ok: false, error: 'That request was incomplete.' },
        { status: 400 },
      )
    }

    // an offer for a star is judged against his hidden asking price
    if (action === 'offer') {
      const { data, error } = await supabaseAdmin.rpc('offer_for_star', {
        p_manager: who.managerId,
        p_player: playerId,
        p_offer: expected,
      })
      if (error) {
        return NextResponse.json({ ok: false, error: friendly(error.message) }, { status: 400 })
      }
      await recordTransfer(playerId, who.managerId, expected, 'star')
      return NextResponse.json({ ok: true, action, result: data })
    }

    const fn = action === 'buy' ? 'buy_player' : 'sell_player'
    const { data, error } = await supabaseAdmin.rpc(fn, {
      p_manager: who.managerId,
      p_player: playerId,
      p_expected: expected,
    })

    if (error) {
      return NextResponse.json({ ok: false, error: friendly(error.message) }, { status: 400 })
    }

    await recordTransfer(playerId, who.managerId, expected, action === 'buy' ? 'buy' : 'sell')

    return NextResponse.json({ ok: true, action, result: data })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not complete that.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}

/**
 * A club's own men, this season, keyed by player (chat 68). Appearances and
 * goals are reset every rollover by apply_ageing, so these are the season's
 * figures and the player panel says so: career totals are Phase 2.
 */
async function statsFor(clubId: string): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  try {
    const { data } = await supabaseAdmin
      .from('players')
      .select('id, apps, goals, assists, freshness, injured_for')
      .eq('club_id', clubId)
    for (const p of data ?? []) {
      out[p.id as string] = {
        apps: Number(p.apps ?? 0),
        goals: Number(p.goals ?? 0),
        assists: Number(p.assists ?? 0),
        freshness: Number(p.freshness ?? 100),
        injuredFor: Number(p.injured_for ?? 0),
      }
    }
  } catch {
    // the panel shows dashes rather than failing the screen
  }
  return out
}

/**
 * Every move made by the men on this screen, keyed by player (chat 68).
 *
 * `fee` is the row's own price, which since 069 is the one-sided balance: on
 * a swap a zero means the man came the other way in an exchange rather than
 * that he was free, and lib/playerHistory says so in words instead of
 * printing a number it cannot stand behind.
 *
 * Nothing here is allowed to break the market. A history that cannot be read
 * is a missing line under a name, not a screen that fails to load.
 */
async function historyFor(playerIds: string[]): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {}
  if (playerIds.length === 0) return out

  try {
    const { data: moves } = await supabaseAdmin
      .from('transfers')
      // one string literal, not a concatenation: supabase-js reads this at
      // the type level, and an expression leaves every column an error type
      .select('player_id, from_club_id, from_club_name, to_club_id, to_club_name, price, transfer_type, created_at, swap_with, swap_with_name')
      .in('player_id', playerIds)
      .order('created_at', { ascending: true })

    if (!moves || moves.length === 0) return out

    const clubIds = Array.from(
      new Set(moves.flatMap((m) => [m.from_club_id, m.to_club_id]).filter(Boolean) as string[]),
    )
    const partnerIds = Array.from(new Set(moves.map((m) => m.swap_with).filter(Boolean) as string[]))

    const [{ data: clubs }, { data: partners }] = await Promise.all([
      clubIds.length > 0
        ? supabaseAdmin.from('clubs').select('id, name').in('id', clubIds)
        : Promise.resolve({ data: [] as { id: string; name: string }[] }),
      partnerIds.length > 0
        ? supabaseAdmin.from('players').select('id, name').in('id', partnerIds)
        : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    ])

    const clubName = new Map((clubs ?? []).map((c) => [c.id as string, c.name as string]))
    const manName = new Map((partners ?? []).map((p) => [p.id as string, p.name as string]))

    /**
     * The row-to-Move rule lives in lib/playerHistory so it can be tested
     * without a database. Both lookups answer null rather than undefined
     * for a miss, which is how moveFromRow is told a club really is absent
     * as opposed to simply not having been checked.
     */
    const live = (id: string) => clubName.get(id) ?? manName.get(id) ?? null

    for (const m of moves) {
      const key = m.player_id as string
      ;(out[key] ??= []).push(moveFromRow({
        at: m.created_at as string,
        kind: m.transfer_type as string,
        fromClubId: (m.from_club_id as string | null) ?? null,
        fromClubName: (m.from_club_name as string | null) ?? null,
        toClubId: (m.to_club_id as string | null) ?? null,
        toClubName: (m.to_club_name as string | null) ?? null,
        fee: Number(m.price ?? 0),
        swapWith: (m.swap_with as string | null) ?? null,
        swapWithName: (m.swap_with_name as string | null) ?? null,
      }, live))
    }
  } catch {
    // a missing line under a name must never stop the market loading
  }
  return out
}

/**
 * Write down a transfer that actually happened (chat 40).
 *
 * The `transfers` table has been there since the Bubble days and has never had
 * a row in it. It is what the news feed reads: a league where clubs visibly
 * sign players is a league with other people in it.
 *
 * It asks the DATABASE what happened rather than trusting the call that just
 * returned -- an offer for a star can come back perfectly happily having been
 * turned down, and a rejected offer is not a signing. If the player is now at
 * the club, he signed; if he has left it, he was sold.
 *
 * Nothing here is allowed to break a transfer that has already gone through.
 * A missing line of news is a missing line of news.
 */
async function recordTransfer(
  playerId: string,
  managerId: string,
  price: number,
  kind: 'buy' | 'sell' | 'star',
): Promise<void> {
  try {
    const { data: own } = await supabaseAdmin
      .from('clubs')
      .select('id')
      .eq('claimed_by', managerId)
      .maybeSingle()

    if (!own) return
    const clubId = own.id as string

    const { data: player } = await supabaseAdmin
      .from('players')
      .select('club_id')
      .eq('id', playerId)
      .maybeSingle()

    if (!player) return

    const joined = player.club_id === clubId
    const left = player.club_id === null

    if (kind === 'sell' ? !left : !joined) return

    await supabaseAdmin.from('transfers').insert({
      player_id: playerId,
      from_club_id: kind === 'sell' ? clubId : null,
      to_club_id: kind === 'sell' ? null : clubId,
      price,
      transfer_type: kind,
      status: 'completed',
    })
  } catch {
    // deliberately silent: the transfer itself is done and paid for
  }
}

/**
 * The ids on his shortlist, for the stars on the rows (108). By manager, so
 * it cannot be asked for anybody else; an empty answer if the table is not
 * there yet, because a missing star must never fail the market.
 */
async function shortlistIds(managerId: string): Promise<string[]> {
  try {
    const { data } = await supabaseAdmin
      .from('shortlists')
      .select('player_id')
      .eq('manager_id', managerId)
    return (data ?? []).map((r) => r.player_id as string)
  } catch {
    return []
  }
}

/**
 * The shortlist itself, each man as he stands TODAY (108).
 *
 * The state is the database's own player_state(), so the screen and the
 * trigger that writes the notices can never disagree about what "available"
 * means. Prices come from where each screen already gets them: squad_worth
 * for a man at a club, player_price for one in a pool.
 *
 * It says what he IS, never what his owner would accept. "Open to offers"
 * means bidding is allowed, not that anybody has agreed to sell.
 */
async function shortlistFor(managerId: string, myClubId: string, myTier: string) {
  const { data: rows, error } = await supabaseAdmin
    .from('shortlists')
    .select('player_id, created_at')
    .eq('manager_id', managerId)
    .order('created_at', { ascending: false })
  if (error) throw new Error(`Could not read your shortlist: ${error.message}`)
  const ids = (rows ?? []).map((r) => r.player_id as string)
  if (ids.length === 0) return []

  const { data: men } = await supabaseAdmin
    .from('players')
    .select('id, name, age, position, overall_rating, potential_rating, profile, squad_role, injured_for, club_id, market_tier, not_for_sale, no_fee, retired_at')
    .in('id', ids)

  const clubIds = Array.from(new Set((men ?? []).map((m) => m.club_id).filter(Boolean) as string[]))
  const [{ data: clubs }, worths, { data: bids }] = await Promise.all([
    clubIds.length > 0
      ? supabaseAdmin.from('clubs').select('id, name, league_tier, claimed_by').in('id', clubIds)
      : Promise.resolve({ data: [] as { id: string; name: string; league_tier: string; claimed_by: string | null }[] }),
    Promise.all(clubIds.map((id) => supabaseAdmin.rpc('squad_worth', { p_club: id }))),
    supabaseAdmin
      .from('offers')
      .select('player_id, fee, counter_fee, status, expires_at')
      .eq('from_club_id', myClubId)
      .in('status', ['pending', 'countered'])
      .gt('expires_at', new Date().toISOString()),
  ])

  const club = new Map((clubs ?? []).map((c) => [c.id as string, c]))
  const worth = new Map<string, number>()
  for (const w of worths) {
    for (const row of ((w.data ?? []) as { id: string; price: number }[])) {
      worth.set(row.id, Number(row.price))
    }
  }
  const bid = new Map(
    (bids ?? []).map((b) => [
      b.player_id as string,
      {
        fee: Number(b.fee ?? 0),
        counterFee: b.counter_fee === null ? null : Number(b.counter_fee),
        status: b.status as string,
        expiresAt: b.expires_at as string,
      },
    ]),
  )

  /** a free agent's price, asked of the database for each rating and age */
  const prices = new Map<string, number>()
  const free = (men ?? []).filter((m) => m.club_id === null && !m.no_fee)
  await Promise.all(free.map(async (m) => {
    const { data } = await supabaseAdmin.rpc('player_price', {
      p_rating: m.overall_rating, p_age: m.age,
    })
    if (data !== null && data !== undefined) prices.set(m.id as string, Number(data))
  }))

  const order = new Map(ids.map((id, i) => [id, i]))
  const seen = new Map((men ?? []).map((m) => [m.id as string, m]))

  return ids
    .map((id) => {
      const m = seen.get(id)
      // the row is cascaded away when a player is deleted, so this is only
      // the gap between one query and the next
      if (!m) return null
      const c = m.club_id ? club.get(m.club_id as string) : null
      const gone = Boolean(m.retired_at) || m.squad_role === 'Retired'
      const state = gone
        ? 'gone'
        : m.club_id === null
          ? (m.market_tier === myTier ? 'free_here' : 'free_elsewhere')
          : m.club_id === myClubId
            ? 'mine'
            : m.not_for_sale ? 'not_for_sale' : 'open'
      return {
        id,
        name: m.name as string,
        age: Number(m.age ?? 0),
        position: m.position as string,
        overall_rating: Number(m.overall_rating ?? 0),
        potential_rating: Number(m.potential_rating ?? 0),
        profile: (m.profile as string) ?? null,
        squad_role: (m.squad_role as string) ?? null,
        injured_for: Number(m.injured_for ?? 0),
        state,
        clubId: (m.club_id as string) ?? null,
        clubName: c?.name ?? null,
        tier: (c?.league_tier as string) ?? (m.market_tier as string) ?? null,
        managed: Boolean(c?.claimed_by),
        noFee: Boolean(m.no_fee),
        worth: m.club_id ? (worth.get(id) ?? null) : null,
        price: m.club_id ? null : (m.no_fee ? 0 : (prices.get(id) ?? null)),
        bid: bid.get(id) ?? null,
      }
    })
    .filter((row): row is NonNullable<typeof row> => row !== null)
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
}

/**
 * Every player at every OTHER club in this manager's league, priced, with any
 * live bid of his own against the man (chat 73).
 *
 * Until now those men were reachable only by opening the league table and
 * clicking into one club at a time -- a link that appears in exactly one
 * place in the app. 476 players at 19 clubs in the Elite league, and almost
 * nobody found them.
 *
 * WHAT IT DOES NOT DO. It does not rank or mark a man as more likely to be
 * sold. squad_role is shown because it is a fact about him, but nothing here
 * knows what a club would accept: a human decides for himself, and a computer
 * club decides in decide_offer_ai, which is not in this repository. Ordering
 * is by rating, the same as the pool, so the screen makes no claim it cannot
 * support.
 *
 * A LIVE BID IS MATCHED BY PLAYER ID, never by name. The generator repeats
 * surnames heavily -- three C. Asantes and four K. Adeyemis are in the game
 * today -- so matching a bid by name would put "already bid" against the
 * wrong man and hide a button that should work.
 */
async function othersInLeague(myClubId: string, managerId: string) {
  const { data: membership } = await supabaseAdmin
    .from('league_clubs')
    .select('league_id')
    .eq('club_id', myClubId)
    .maybeSingle()
  if (!membership) return []

  const { data: peers } = await supabaseAdmin
    .from('league_clubs')
    .select('club_id')
    .eq('league_id', membership.league_id)
  const clubIds = (peers ?? [])
    .map((p) => p.club_id as string)
    .filter((id) => id !== myClubId)
  if (clubIds.length === 0) return []

  const [{ data: clubs }, { data: men }, { data: bids }, worths] = await Promise.all([
    supabaseAdmin.from('clubs').select('id, name, claimed_by').in('id', clubIds),
    supabaseAdmin
      .from('players')
      .select('id, name, age, position, overall_rating, potential_rating, profile, squad_role, injured_for, club_id, not_for_sale, loan_listed')
      .in('club_id', clubIds),
    supabaseAdmin
      .from('offers')
      .select('player_id, fee, counter_fee, status, expires_at')
      .eq('from_club_id', myClubId)
      .in('status', ['pending', 'countered'])
      .gt('expires_at', new Date().toISOString()),
    // the database is the only place prices are worked out (chat 39)
    Promise.all(clubIds.map((id) => supabaseAdmin.rpc('squad_worth', { p_club: id }))),
  ])

  const saved = await shortlistIds(managerId)

  /**
   * 112: WHETHER THE BADGE IS TRUE, and not merely whether the flag is set.
   *
   * This was `Boolean(p.loan_listed)`, and the flag alone is not the same
   * question: a man his manager advertised a week ago and has since put in
   * the starting eleven still carries it, while the Loans screen -- which
   * filters on loan_listing_state -- has already stopped showing him. Two
   * screens, two answers, about the same player on the same afternoon.
   *
   * ONE CALL for every advertised man in the league, not one per player.
   */
  const flagged = (men ?? []).filter((p) => p.loan_listed).map((p) => p.id as string)
  const offered = new Set<string>()
  if (flagged.length > 0) {
    const { data: states } = await supabaseAdmin.rpc('loan_listing_states', {
      p_players: flagged,
    })
    for (const s of (states ?? []) as { player_id: string; state: string }[]) {
      if (s.state === 'listed') offered.add(String(s.player_id))
    }
  }

  const club = new Map((clubs ?? []).map((c) => [c.id as string, c]))
  const worth = new Map<string, number>()
  for (const w of worths) {
    for (const row of ((w.data ?? []) as { id: string; price: number }[])) {
      worth.set(row.id, Number(row.price))
    }
  }
  const bid = new Map(
    (bids ?? []).map((b) => [
      b.player_id as string,
      {
        fee: Number(b.fee ?? 0),
        counterFee: b.counter_fee === null ? null : Number(b.counter_fee),
        status: b.status as string,
        expiresAt: b.expires_at as string,
      },
    ]),
  )

  return (men ?? [])
    .map((p) => {
      const c = club.get(p.club_id as string)
      return {
        id: p.id as string,
        name: p.name as string,
        age: Number(p.age ?? 0),
        position: p.position as string,
        overall_rating: Number(p.overall_rating ?? 0),
        potential_rating: Number(p.potential_rating ?? 0),
        profile: (p.profile as string) ?? null,
        squad_role: (p.squad_role as string) ?? 'Reserve',
        injured_for: Number(p.injured_for ?? 0),
        clubId: p.club_id as string,
        clubName: c?.name ?? '',
        managed: Boolean(c?.claimed_by),
        worth: worth.get(p.id as string) ?? null,
        bid: bid.get(p.id as string) ?? null,
        /**
         * HIS OWNER HAS SAID NO, AND THE ROW SAYS SO (108). The button is
         * replaced rather than greyed, because there is nothing to try: the
         * refusal is in the database, where make_offer meets it.
         */
        notForSale: Boolean(p.not_for_sale),
        /**
         * HIS MANAGER HAS OFFERED HIM AND HE CAN BE ASKED FOR TODAY (112) --
         * loan_listing_state, the same judgement the Loans screen filters
         * on, batched above. Not the bare flag, which says only that
         * somebody tapped a button at some point.
         */
        loanListed: offered.has(p.id as string),
        shortlisted: saved.includes(p.id as string),
      }
    })
    .filter((p) => p.clubName !== '')
    .sort((a, b) => b.overall_rating - a.overall_rating || a.name.localeCompare(b.name))
}
