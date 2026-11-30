'use client'

/**
 * Tactix FM — the market, drawn.
 *
 * Split out of app/market/page.tsx for the same reason OfferList was (Ola,
 * chat 69: "Test the actual UI using controlled test data"). The page keeps
 * the session, the fetching and the two POSTs; everything you can see lives
 * here, so /dev/market can show it filled with invented players and nothing
 * can reach the database from there.
 *
 * The two-tap confirm stays here, because it is interaction rather than
 * transaction: the first tap arms the button, and only the second one calls
 * back to the page, which is the only thing that talks to the server.
 */

import { useEffect, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import OfferList from './OfferList'
import { timeLeft as hoursLeft } from '../lib/offerDeal'
import { profileByName } from '../lib/engine/attributes'
import { arrivalLine, spells, longDate } from '../lib/playerHistory'
import type { Move } from '../lib/playerHistory'
import type { Offers } from '../lib/useOffers'
import { shortName } from '../lib/playerName'

export interface PoolPlayer {
  id: string
  name: string
  age: number
  position: string
  overall_rating: number
  potential_rating: number
  price: number
  is_star: boolean
  profile: string | null
}

export interface SquadPlayer {
  id: string
  name: string
  age: number
  position: string
  overall_rating: number
  potential_rating: number
  squad_role: string | null
  value: number
  profile: string | null
}

export interface Stat { apps: number; goals: number; assists: number; freshness: number; injuredFor: number }

type Man = (PoolPlayer | SquadPlayer) & { price?: number; value?: number; squad_role?: string | null }

const GROUPS: { key: string; label: string; short: string; positions: string[] }[] = [
  { key: 'ALL', label: 'All', short: 'All', positions: [] },
  { key: 'GK', label: 'Keepers', short: 'GK', positions: ['GK'] },
  { key: 'DEF', label: 'Defenders', short: 'Def', positions: ['CB', 'LB', 'RB', 'LWB', 'RWB'] },
  { key: 'MID', label: 'Midfielders', short: 'Mid', positions: ['CDM', 'CM', 'CAM', 'LM', 'RM'] },
  { key: 'FWD', label: 'Forwards', short: 'Fwd', positions: ['ST', 'CF', 'LW', 'RW'] },
]

const fmt = (n: number) => n.toLocaleString('en-GB')

/** keepers gold, defenders blue, midfielders green, forwards red (chat 42) */
const lineOf = (position: string) =>
  GROUPS.find((g) => g.positions.includes(position))?.key.toLowerCase() ?? 'mid'


export interface OtherPlayer {
  id: string
  name: string
  age: number
  position: string
  overall_rating: number
  potential_rating: number
  profile: string | null
  squad_role: string
  injured_for: number
  clubId: string
  clubName: string
  managed: boolean
  worth: number | null
  /** a live bid of mine for THIS player, matched by id */
  bid: { fee: number; counterFee: number | null; status: string; expiresAt: string } | null
  /** his owner says he cannot be bought at any price (108) */
  notForSale?: boolean
  /**
   * HIS MANAGER HAS OFFERED HIM FOR LOAN (112). A willingness to be asked,
   * and that is all: he can still be bought, he is not reserved, and nothing
   * has been agreed. Nor are the others closed -- every man on this list can
   * be asked for on loan already, which is why this only ever adds a badge
   * and a shortcut and never takes a button away.
   *
   * THE FLAG, NOT A VERDICT. This route reads one league and does not know
   * about loan places or starting elevens, so a badge here is not a promise
   * that he can be lent today. The chooser the row links to loads the real
   * terms and refuses for itself.
   */
  loanListed?: boolean
  shortlisted?: boolean
}

/**
 * A MAN IN THE SHOP WINDOW (112): advertised by his own manager, and
 * askable right now.
 *
 * ACROSS EVERY LEAGUE AND TIER, which is why he is a different row from
 * OtherPlayer and not a flag on one. The half above reads this manager's own
 * league, on purpose and unchanged — a purchase is a tier-bound thing and
 * `buy_player` keeps `market_tier = v_club.league_tier`. A LOAN IS NOT:
 * 110's rule is "any club, in any league or any tier". Filtering the league
 * list would have shown a manager the handful of advertised players who
 * happen to share his division and quietly hidden the rest of the game.
 *
 * He carries his own club because there is no one open club to read it
 * from, and he has ONE action: Request loan. Buying is the other half's job
 * and is left exactly where it was.
 */
export interface OfferedPlayer {
  id: string
  name: string
  age: number
  position: string
  overall_rating: number
  potential_rating: number
  squad_role: string | null
  no_fee: boolean
  cap: number
  clubId: string
  clubName: string
  tier: string | null
  league: string | null
  human: boolean
  /** a request of mine already in for him */
  asked?: { id: string; fee: number } | null
}

/**
 * A MAN ON THE SHORTLIST, as he stands today (108).
 *
 * `state` is what the DATABASE says he is, so this screen and the trigger
 * that writes the notices cannot disagree about the word "available":
 *
 *   free_here       a free agent on this manager's own tier -- signable,
 *                   while the window is open
 *   free_elsewhere  a free agent in another tier's pool: not his to sign
 *   open            at a club, open to offers -- which is NOT a promise to
 *                   sell, only that bidding is allowed
 *   not_for_sale    his owner has said no
 *   mine            he plays for this manager now
 *   gone            retired, or no longer in the game
 */
export interface ShortlistMan {
  id: string
  name: string
  age: number
  position: string
  overall_rating: number
  potential_rating: number
  profile: string | null
  squad_role: string | null
  injured_for: number
  state: 'free_here' | 'free_elsewhere' | 'open' | 'not_for_sale' | 'mine' | 'gone'
  clubId: string | null
  clubName: string | null
  tier: string | null
  managed: boolean
  noFee: boolean
  worth: number | null
  price: number | null
  bid: { fee: number; counterFee: number | null; status: string; expiresAt: string } | null
}

export interface MarketScreenProps {
  clubName: string
  tier: string
  squadPicked: boolean
  windowOpen: boolean
  /** ISO instants from the database (076); null if it could not say */
  windowOpensAt?: string | null
  windowClosesAt?: string | null
  coins: number
  squadMin: number
  squadMax: number
  pool: PoolPlayer[]
  squad: SquadPlayer[]
  history: Record<string, Move[]>
  stats: Record<string, Stat>
  offersADay: number
  offersMade: Record<string, number>
  /** null on the fixtures page, where there is nothing to answer */
  offers: Offers | null
  loading: boolean
  error: string | null
  flash: string | null
  /** what a star said to the last bid */
  reply: string | null
  busy: boolean
  onDeal?: (action: 'buy' | 'sell', id: string, expected: number, name: string) => Promise<void> | void
  /** true when he agreed, so the haggle can close */
  onOffer?: (playerId: string, amount: number) => Promise<boolean> | boolean
  onClearReply?: () => void
  /** the league's other squads, loaded only when that half is opened */
  others?: OtherPlayer[] | null
  othersLoading?: boolean
  onLoadOthers?: () => void
  /**
   * 112: the shop window — every advertised player in the game, not this
   * league's. null until the Loan chip is first turned on.
   */
  listed?: OfferedPlayer[] | null
  listedLoading?: boolean
  /** how many there are all told, counted over the same filter */
  listedTotal?: number
  listedMore?: boolean
  listedBusy?: boolean
  /** why it is not there, which is not the same as its being empty */
  listedError?: string | null
  onLoadListed?: () => void
  onMoreListed?: () => void
  /** the men he has saved (108): ids for the stars, the list for its half */
  shortlisted?: string[]
  shortlistCap?: number
  shortlist?: ShortlistMan[] | null
  shortlistLoading?: boolean
  onLoadShortlist?: () => void
  onShortlist?: (playerId: string, on: boolean) => Promise<void> | void
}

export default function MarketScreen({
  clubName, tier, squadPicked, windowOpen, windowOpensAt, windowClosesAt, coins, squadMin, squadMax,
  pool, squad, history, stats, offersADay, offersMade,
  offers, loading, error, flash, reply, busy,
  onDeal, onOffer, onClearReply,
  others, othersLoading, onLoadOthers,
  listed, listedLoading, listedTotal, listedMore, listedBusy, listedError,
  onLoadListed, onMoreListed,
  shortlisted = [], shortlistCap = 40, shortlist, shortlistLoading, onLoadShortlist, onShortlist,
}: MarketScreenProps) {
  /**
   * WHEN THE WINDOW OPENS OR SHUTS, in the manager's own clock.
   *
   * The schedule is WAT and stays WAT -- the database decides, and WAT is
   * UTC+1 all year with no daylight saving, so the instants it returns do
   * not shift in March or October. This only renders one of those instants
   * where the manager is, which is what a countdown is for: a manager in
   * London should read 22:59 on a Monday, not be told 23:59 and miss it.
   */
  const windowSays = (() => {
    const iso = windowOpen ? windowClosesAt : windowOpensAt
    if (!iso) return ''
    const at = new Date(iso)
    if (Number.isNaN(at.getTime())) return ''
    // WAT, AND IT SAYS SO. This first rendered in the viewer's own clock,
    // on the argument that a manager in London should read 21:00 rather
    // than be told 22:00 and miss it. The argument was wrong in company:
    // the countdown bar two inches above prints the same moment in WAT
    // from its own table, so a manager outside Nigeria saw "THURSDAY
    // 22:00" and "closes Thu 21:00" on one screen, neither labelled.
    //
    // One labelled time beats two unlabelled ones that disagree, and the
    // whole game already speaks WAT -- kickoffs, the 22:00 rollover gate,
    // and the window rule itself. So the zone is fixed and named.
    //
    // hourCycle 'h23' rather than hour12 false: the Sunday-Monday window
    // shuts at Tuesday 00:00 WAT, and hour12 false renders midnight as
    // "24:00" in some locales. h23 renders it "00:00" in all of them.
    const when = new Intl.DateTimeFormat('en-GB', {
      weekday: 'short', hour: '2-digit', minute: '2-digit',
      timeZone: 'Africa/Lagos', hourCycle: 'h23',
    }).format(at)
    return windowOpen ? `closes ${when} WAT` : `opens ${when} WAT`
  })()

  const [tab, setTab] = useState<'buy' | 'sell' | 'offers'>('buy')
  /** which half of Buy: the tier's pool, or the league's other squads */
  /**
   * WHICH HALF AND WHICH FILTER LIVE IN THE URL (chat 76).
   *
   * They were component state, so going to a club page to make an offer and
   * coming back dropped you on the free agents with the filter cleared --
   * every single time, in the one flow this screen exists for: look through
   * the league, pick somebody, come back for the next.
   *
   * In the URL they survive Back, a refresh, and a link sent to somebody
   * else, and the fixtures page gets the same behaviour for free because it
   * is a route like any other.
   */
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const search = params.toString()

  const half: 'pool' | 'clubs' | 'list' =
    params.get('half') === 'clubs' ? 'clubs'
    : params.get('half') === 'list' ? 'list'
    : 'pool'
  const fromUrl = String(params.get('pos') ?? 'ALL').toUpperCase()
  const group = GROUPS.some((g) => g.key === fromUrl) ? fromUrl : 'ALL'
  /**
   * 112: SHOW ONLY THE MEN WHO ARE OFFERED FOR LOAN.
   *
   * IN THE URL, like the other two filters and for the reason they are: the
   * row a manager taps sends him to a club page with `from=<this query>`, and
   * coming back has to put him in the same list he left. A piece of state
   * held only in React would be lost on that trip, which is the bug the
   * `half` and `pos` filters were moved into the query to fix.
   */
  const onlyOffered = params.get('loan') === '1'

  /** rewrite the query without touching history or jumping the page */
  const setQuery = (next: { half?: 'pool' | 'clubs' | 'list'; pos?: string; loan?: boolean }) => {
    const q = new URLSearchParams(search)
    const h = next.half ?? half
    const p = next.pos ?? group
    const l = next.loan ?? onlyOffered
    if (h === 'clubs' || h === 'list') q.set('half', h); else q.delete('half')
    if (p !== 'ALL') q.set('pos', p); else q.delete('pos')
    if (l) q.set('loan', '1'); else q.delete('loan')
    const s = q.toString()
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false })
  }
  const setHalf = (h: 'pool' | 'clubs' | 'list') => setQuery({ half: h })
  const setGroup = (p: string) => setQuery({ pos: p })

  /**
   * AND WHERE HE HAD SCROLLED TO.
   *
   * The list is fetched after the page mounts, so the browser's own scroll
   * restoration fires against an empty page and gives up. The offset is put
   * away when he follows a player through to a club, and used once the rows
   * he was looking at are actually on screen.
   *
   * sessionStorage, keyed by the query, so two different filters do not
   * inherit each other's position; wrapped, because a private window can
   * refuse it and a lost scroll position is not worth a broken screen.
   */
  const scrollKey = `mk-scroll:${pathname}?${search}`
  const rememberWhereHeWas = () => {
    try { sessionStorage.setItem(scrollKey, String(Math.round(window.scrollY))) } catch { /* fine */ }
  }

  const restored = useRef(false)
  const listReady = (half !== 'clubs' || Boolean(others)) && (half !== 'list' || Boolean(shortlist))
  useEffect(() => {
    if (restored.current || loading || !listReady) return
    restored.current = true
    let y = 0
    try { y = Number(sessionStorage.getItem(scrollKey) ?? 0) } catch { /* fine */ }
    if (y > 0) {
      window.scrollTo({ top: y })
      try { sessionStorage.removeItem(scrollKey) } catch { /* fine */ }
    }
  }, [loading, listReady, scrollKey])
  const [confirming, setConfirming] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)

  // haggling over a star
  const [talking, setTalking] = useState<PoolPlayer | null>(null)
  const [bid, setBid] = useState('')


  async function deal(action: 'buy' | 'sell', id: string, expected: number, name: string) {
    // first tap asks, second tap does it
    if (confirming !== id) {
      setConfirming(id)
      return
    }
    setConfirming(null)
    await onDeal?.(action, id, expected, name)
    setPicked(null)
  }

  async function offer() {
    if (!talking) return
    const amount = Number(bid)
    if (!Number.isFinite(amount) || amount < 1) return
    const signed = await onOffer?.(talking.id, amount)
    if (signed) setTalking(null)
  }

  const inGroup = (position: string) => {
    const g = GROUPS.find((x) => x.key === group)
    return !g || g.positions.length === 0 || g.positions.includes(position)
  }

  /** offers this manager has left today for one star */
  const left = (id: string) => offersADay - (offersMade[id] ?? 0)

  const keepers = squad.filter((p) => p.position === 'GK').length
  const full = squad.length >= squadMax

  /**
   * Why a deal cannot be done. NOT the window (chat 42, Ola): the header
   * already carries "Window closed", and repeating it under every button on
   * every row said the same thing thirty times. The buttons still go dead.
   */
  function buyBlock(p: PoolPlayer): string | null {
    if (!windowOpen) return ''
    if (!squadPicked) return 'Pick squad first'
    if (full) return 'Squad full'
    if (coins < p.price) return `${fmt(p.price - coins)} short`
    return null
  }

  function sellBlock(p: SquadPlayer): string | null {
    if (!windowOpen) return ''
    if (p.squad_role === 'Starting XI') return 'in Starting XI'
    if (squad.length <= squadMin) return `need ${squadMin}+ players`
    if (p.position === 'GK' && keepers <= 2) return 'need 2 keepers'
    return null
  }

  /**
   * `clubId` is not decoration. Since 071 a move stores the club's name as
   * it was on the day, so the club a man is at now may be recorded under an
   * older name -- and matching on the string alone loses his arrival line
   * altogether.
   */
  const past = (id: string, club: string | null, atId: string | null = null) =>
    arrivalLine(history[id] ?? [], club, new Date(), atId)

  // --------------------------------------------------------------- the man

  const man: Man | null =
    picked === null
      ? null
      : (pool.find((p) => p.id === picked) as Man | undefined) ??
        (squad.find((p) => p.id === picked) as Man | undefined) ??
        null
  const mine = man !== null && squad.some((p) => p.id === man.id)
  /** the ids he has saved, for the stars on every row (108) */
  const saved = new Set(shortlisted)

  function Panel() {
    if (!man) {
      return (
        <div className="mk-empty">
          <p>Tap a player to see where he has been.</p>
        </div>
      )
    }
    const at = mine ? clubName : null
    const career = spells(history[man.id] ?? [], at, mine ? (offers?.clubId || null) : null)
    const s = stats[man.id]
    const blurb = man.profile ? profileByName(man.profile) : null

    return (
      <div className="mk-card">
        <div className="mk-chead">
          <button type="button" className="mk-back" onClick={() => setPicked(null)} aria-label="Back to the list">
            &#8592;
          </button>
          <span className={`mk-big ${lineOf(man.position)}`}>{man.overall_rating}</span>
          {!mine && <Star id={man.id} name={man.name} />}
          <span className="mk-cwho">
            <b>{man.name}</b>
            <small>{man.position} &middot; {man.profile ?? 'no set style'} &middot; {man.age}</small>
            <small className={mine ? 'here' : 'free'}>
              {mine ? `${clubName} · ${man.squad_role ?? 'Reserve'}` : 'Free agent'}
            </small>
          </span>
        </div>

        {blurb && <p className="mk-blurb">{blurb.blurb}</p>}

        {mine && s && (
          <div className="mk-tiles">
            <span><b>{s.apps}</b><small>apps</small></span>
            <span><b>{s.goals}</b><small>goals</small></span>
            <span><b>{s.assists}</b><small>assists</small></span>
            <span><b className={s.injuredFor > 0 ? 'hurt' : ''}>{s.injuredFor > 0 ? 'out' : s.freshness}</b>
              <small>{s.injuredFor > 0 ? `${s.injuredFor} to go` : 'legs'}</small></span>
          </div>
        )}

        <h3 className="mk-h3">Career</h3>
        {career.length === 0 ? (
          <p className="mk-none">No move has ever been recorded for him.</p>
        ) : (
          <ol className="mk-career">
            {career.map((sp, i) => (
              <li key={`${sp.club}-${i}`}>
                <span className={sp.current ? 'dot now' : 'dot'} aria-hidden />
                <span className="mk-spell">
                  <b>{sp.club}</b>
                  <small>
                    {sp.from ? `${sp.current ? 'Since' : 'From'} ${longDate(sp.from)}` : 'Before the records'}
                    {sp.current ? ' · current club' : sp.to ? ` until ${longDate(sp.to)}` : ''}
                  </small>
                  {sp.how && <small className="how">{sp.how}</small>}
                </span>
              </li>
            ))}
          </ol>
        )}
        {mine && s && (
          <p className="mk-foot">
            {s.apps} appearance{s.apps === 1 ? '' : 's'} and {s.goals} goal{s.goals === 1 ? '' : 's'} this
            season, counted across every club he has played for. Per-club figures start when permanent
            career records are added.
          </p>
        )}
      </div>
    )
  }

  /**
   * THE STAR (108). One control, in three places, with one job: save him, or
   * take him off. It tells NOBODY -- not the owning manager, not the league
   * -- and it reserves nothing: the window, the price, the squad limits and
   * the two-keeper rule all still apply exactly as they did.
   */
  function Star({ id, name }: { id: string; name: string }) {
    const on = saved.has(id)
    const full = !on && saved.size >= shortlistCap
    return (
      <button
        type="button"
        className={on ? 'mk-star-btn on' : 'mk-star-btn'}
        aria-pressed={on}
        disabled={busy || full}
        title={full ? `Your shortlist is full (${shortlistCap})` : undefined}
        aria-label={on ? `Take ${name} off your shortlist` : `Shortlist ${name}`}
        onClick={(e) => { e.stopPropagation(); void onShortlist?.(id, !on) }}
      >
        {on ? '★' : '☆'}
      </button>
    )
  }

  // -------------------------------------------------------------- the rows

  function PoolRow({ p }: { p: PoolPlayer }) {
    const block = buyBlock(p)
    const asking = confirming === p.id
    const line = past(p.id, null)
    return (
      <li className={p.is_star ? 'star' : undefined}>
        <button type="button" className="mk-who" onClick={() => setPicked(p.id)}>
          <span className={`mk-pos ${lineOf(p.position)}`}>{p.position}</span>
          {/* MEASURED at 375px: this slot is 67px wide with an ellipsis,
              and "K. Okafor" fills it exactly. A full name truncates to
              "Chukwuemeka Okafo...", so the market shows the short form --
              which is what it has always shown. The 67px is pre-existing and
              already clips the longer OLD names; see the release note. */}
          <span className="mk-name">
            {/* Both halves kept: #36 moved STAR off the name's own line so
                the name gets the width, and #35 shortens what is shown while
                the whole of him stays in the title and in the detail panel a
                tap away. */}
            <b title={p.name}>{shortName(p.name)}</b>
            <small>
              {p.is_star && <i className="mk-star">STAR</i>}
              {p.profile ?? 'no set style'} &middot; {p.age}
            </small>
            {line && <small className="mk-past">{line}</small>}
          </span>
          <span className="mk-rate">{p.overall_rating}<small>{p.potential_rating}</small></span>
        </button>
        <Star id={p.id} name={p.name} />
        {p.is_star ? (
          <button
            type="button"
            className="mk-do"
            disabled={block !== null || busy || left(p.id) <= 0}
            onClick={() => { setTalking(p); setBid(String(p.price)); onClearReply?.() }}
          >
            Make an offer
            <small>{block ?? (left(p.id) <= 0 ? 'not today' : `around ${fmt(p.price)}`)}</small>
          </button>
        ) : (
          <button
            type="button"
            className={asking ? 'mk-do go' : 'mk-do'}
            disabled={block !== null || busy}
            onClick={() => deal('buy', p.id, p.price, p.name)}
          >
            {asking ? 'Confirm' : p.price === 0 ? 'Sign' : 'Buy'}
            <small>{asking ? `pay ${fmt(p.price)}` : (block ?? (p.price === 0 ? 'no fee' : fmt(p.price)))}</small>
          </button>
        )}
      </li>
    )
  }

  function SquadRow({ p }: { p: SquadPlayer }) {
    const block = sellBlock(p)
    const asking = confirming === p.id
    const line = past(p.id, clubName, offers?.clubId || null)
    return (
      <li>
        <button type="button" className="mk-who" onClick={() => setPicked(p.id)}>
          <span className={`mk-pos ${lineOf(p.position)}`}>{p.position}</span>
          {/* MEASURED at 375px: this slot is 67px wide with an ellipsis,
              and "K. Okafor" fills it exactly. A full name truncates to
              "Chukwuemeka Okafo...", so the market shows the short form --
              which is what it has always shown. The 67px is pre-existing and
              already clips the longer OLD names; see the release note. */}
          <span className="mk-name">
            <b title={p.name}>{shortName(p.name)}</b>
            <small>{p.age} &middot; {p.squad_role ?? 'Reserve'}</small>
            {line && <small className="mk-past">{line}</small>}
          </span>
          <span className="mk-rate">{p.overall_rating}</span>
        </button>
        <button
          type="button"
          className={asking ? 'mk-do go' : 'mk-do'}
          disabled={block !== null || busy}
          onClick={() => deal('sell', p.id, p.value, p.name)}
        >
          {asking ? 'Confirm' : p.value === 0 ? 'Release' : 'Sell'}
          <small>{asking ? (p.value === 0 ? 'let him go' : `get ${fmt(p.value)}`) : (block ?? (p.value === 0 ? 'no fee' : `get ${fmt(p.value)}`))}</small>
        </button>
      </li>
    )
  }

  /**
   * A man at another club (chat 73).
   *
   * The button goes to the club page rather than opening a composer here:
   * that page already builds an offer, with a swap picker and the balance,
   * and one composer is better than two that must stay in step. The market's
   * job is finding him.
   *
   * squad_role is shown because it is a fact about him. It is not a hint:
   * nothing in this codebase knows what a club would accept, since a human
   * decides for himself and decide_offer_ai is not in this repository.
   */
  function OtherRow({ p }: { p: OtherPlayer }) {
    const live = p.bid
    /**
     * 112: THE LOAN SHORTCUT, for a man his manager has offered.
     *
     * `&ask=loan` opens the chooser already on its Loan side, with the cap,
     * the floor and the return date the club page loads for itself. It is a
     * shortcut and not a different flow: the same page, the same component
     * and the same propose_loan at the end of it.
     *
     * NOT SHOWN FOR A MAN HIS CLUB HAS MARKED NOT FOR SALE. A marked player
     * cannot be loaned either -- players_not_for_sale_guard refuses any
     * club-to-club move of him, and the loan path says NOT_FOR_SALE in front
     * of it -- so the row keeps saying the one true thing and offers nothing
     * that would be refused.
     */
    const loanHref = `/club/${p.clubId}?player=${p.id}&ask=loan${search ? `&from=${encodeURIComponent(search)}` : ''}`
    const offered = Boolean(p.loanListed) && !p.notForSale
    /**
     * THE ACTION THAT WAS ALWAYS HERE, written once. It is the same link in
     * both branches below -- on its own, or stacked above "Request loan" --
     * and three copies of it would be three chances for one of them to lose
     * the `from` that carries the search back.
     */
    const offerLink = live ? (
      <a className="mk-do bid waiting" onClick={rememberWhereHeWas}
        href={`/club/${p.clubId}?player=${p.id}${search ? `&from=${encodeURIComponent(search)}` : ''}`}>
        Bid in
        <small>{live.status === 'countered' ? 'they answered' : hoursLeft(live.expiresAt)}</small>
      </a>
    ) : (
      <a className="mk-do bid" onClick={rememberWhereHeWas}
        href={`/club/${p.clubId}?player=${p.id}${search ? `&from=${encodeURIComponent(search)}` : ''}`}>
        Make an offer
        <small>at {p.clubName}</small>
      </a>
    )
    return (
      <li>
        <span className="mk-who as-text">
          <span className={`mk-pos ${lineOf(p.position)}`}>{p.position}</span>
          {/* MEASURED at 375px: this slot is 67px wide with an ellipsis,
              and "K. Okafor" fills it exactly. A full name truncates to
              "Chukwuemeka Okafo...", so the market shows the short form --
              which is what it has always shown. The 67px is pre-existing and
              already clips the longer OLD names; see the release note. */}
          <span className="mk-name">
            <b title={p.name}>{shortName(p.name)}</b>
            <small className="mk-at">{p.clubName} &middot; {p.squad_role}</small>
            <small>{p.worth === null ? `${p.age} yrs` : `Worth ${fmt(p.worth)} · ${p.age} yrs`}</small>
            {/* 112: the badge. "Offered for loan" and not "available for
                loan": every man on this list can be asked for already, and a
                badge that implied otherwise would read as a closed sign on
                all the rest. */}
            {offered ? <small><span className="mk-lent">Offered for loan</span></small> : null}
          </span>
          <span className="mk-rate">{p.overall_rating}<small>{p.potential_rating}</small></span>
        </span>
        <Star id={p.id} name={p.name} />
        {offered ? (
          <span className="mk-acts">
            {offerLink}
            <a className="mk-do loan" href={loanHref} onClick={rememberWhereHeWas}>
              Request loan
              <small>until the season ends</small>
            </a>
          </span>
        ) : p.notForSale ? (
          <span className="mk-do waiting nfs">
            Not for sale
            <small>his club have said no</small>
          </span>
        ) : (
          /**
           * 111: A BID IN IS A STATUS, NOT A DEAD END. "Bid in" was a span,
           * so a man you had already bid for could not be reached from the
           * market at all -- and since a standing bid stops another BID and
           * says nothing about a loan, that shut the loan out too. Same
           * words, same place, now a way through to the chooser, which
           * decides for itself what is still allowed. offerLink above is
           * that branch.
           */
          offerLink
        )}
      </li>
    )
  }

  /**
   * A MAN IN THE SHOP WINDOW (112). His club, his league, his tier and one
   * thing to do about him.
   *
   * ONE ACTION, AND IT IS THE LOAN ONE. He may be in another league
   * entirely, where a purchase is a different question with its own tier
   * rules; this view exists because a loan is not bound by them. The man who
   * wants to buy from his own league has the other half, untouched.
   *
   * The link is the same `?ask=loan` the league rows carry, to the same
   * chooser, which loads the real terms and refuses for itself.
   */
  function ListedRow({ p }: { p: OfferedPlayer }) {
    const href = `/club/${p.clubId}?player=${p.id}&ask=loan${search ? `&from=${encodeURIComponent(search)}` : ''}`
    return (
      <li>
        <span className="mk-who as-text">
          <span className={`mk-pos ${lineOf(p.position)}`}>{p.position}</span>
          {/* MEASURED at 375px: this slot is 67px wide with an ellipsis,
              and "K. Okafor" fills it exactly. A full name truncates to
              "Chukwuemeka Okafo...", so the market shows the short form --
              which is what it has always shown. The 67px is pre-existing and
              already clips the longer OLD names; see the release note. */}
          <span className="mk-name">
            <b title={p.name}>{shortName(p.name)}</b>
            <small className="mk-at">
              {p.clubName}{p.league ? ` · ${p.league}` : p.tier ? ` · ${p.tier}` : ''}
            </small>
            <small>
              {p.no_fee ? 'Free only, his resale hold is still on'
                : `Up to ${fmt(p.cap)} coins`} · {p.age} yrs
            </small>
          </span>
          <span className="mk-rate">{p.overall_rating}</span>
        </span>
        <Star id={p.id} name={p.name} />
        {p.asked ? (
          <span className="mk-do waiting">
            Asked for
            <small>waiting on them</small>
          </span>
        ) : (
          <a className="mk-do loan" href={href} onClick={rememberWhereHeWas}>
            Request loan
            <small>{p.human ? 'their manager answers' : 'answers at once'}</small>
          </a>
        )}
      </li>
    )
  }

  /**
   * A MAN ON THE SHORTLIST. What he is, and the one thing to do about him.
   *
   * The words are chosen to keep two different things apart: a man his owner
   * has not marked is OPEN TO OFFERS, which is permission to bid and not a
   * willingness to sell; only a free agent on this tier can actually be
   * signed, and even then only while the window is open -- which is what the
   * Buy button already says for itself.
   */
  function ShortRow({ p }: { p: ShortlistMan }) {
    const where =
      p.state === 'mine' ? 'Yours now'
      : p.state === 'gone' ? 'He has left the game'
      : p.clubName ? `${p.clubName}${p.tier ? ` · ${p.tier}` : ''}`
      : `Free agent${p.tier ? ` · ${p.tier}` : ''}`
    const money =
      p.state === 'free_here' ? (p.noFee ? 'No fee' : p.price === null ? '' : fmt(p.price))
      : p.worth !== null ? `Worth ${fmt(p.worth)}`
      : ''
    return (
      <li>
        <span className="mk-who as-text">
          <span className={`mk-pos ${lineOf(p.position)}`}>{p.position}</span>
          {/* MEASURED at 375px: this slot is 67px wide with an ellipsis,
              and "K. Okafor" fills it exactly. A full name truncates to
              "Chukwuemeka Okafo...", so the market shows the short form --
              which is what it has always shown. The 67px is pre-existing and
              already clips the longer OLD names; see the release note. */}
          <span className="mk-name">
            <b title={p.name}>{shortName(p.name)}</b>
            <small className="mk-at">{where}</small>
            <small>{money ? `${money} · ` : ''}{p.age} yrs</small>
          </span>
          <span className="mk-rate">{p.overall_rating}<small>{p.potential_rating}</small></span>
        </span>
        <Star id={p.id} name={p.name} />
        {p.state === 'free_here' ? (
          <button
            type="button"
            className="mk-do"
            disabled={busy || !windowOpen}
            onClick={() => deal('buy', p.id, p.noFee ? 0 : (p.price ?? 0), p.name)}
          >
            {confirming === p.id ? 'Confirm' : p.noFee ? 'Sign' : 'Buy'}
            <small>
              {!windowOpen ? 'window shut'
                : confirming === p.id ? (p.noFee ? 'no fee' : `pay ${fmt(p.price ?? 0)}`)
                : 'free agent'}
            </small>
          </button>
        ) : p.state === 'not_for_sale' ? (
          <span className="mk-do waiting nfs">Not for sale<small>his club have said no</small></span>
        ) : p.state === 'open' ? (
          p.bid ? (
            /* the shortlist's copy of the same thing, for the same reason */
            <a className="mk-do bid waiting"
              href={`/club/${p.clubId}?player=${p.id}&from=${encodeURIComponent(search)}`}
              onClick={rememberWhereHeWas}>
              Bid in
              <small>{p.bid.status === 'countered' ? 'they answered' : hoursLeft(p.bid.expiresAt)}</small>
            </a>
          ) : (
            <a className="mk-do bid" href={`/club/${p.clubId}?player=${p.id}&from=${encodeURIComponent(search)}`}
              onClick={rememberWhereHeWas}>
              Make an offer
              <small>open to offers</small>
            </a>
          )
        ) : (
          <span className="mk-do waiting">
            {p.state === 'free_elsewhere' ? 'Another tier' : p.state === 'mine' ? 'Signed' : 'Gone'}
            <small>
              {p.state === 'free_elsewhere' ? 'not on your market'
                : p.state === 'mine' ? 'he is yours' : 'nothing to do'}
            </small>
          </span>
        )}
      </li>
    )
  }

  /**
   * 112: THE LOAN CHIP SWAPS THE LIST, IT DOES NOT FILTER IT.
   *
   * It used to filter `others`, which is this manager's own league -- so
   * "offered for loan" meant "offered for loan by one of the nineteen clubs
   * that happen to share your division", and the rest of the game was
   * invisible. A loan is not tier-bound; a purchase is. So the chip shows a
   * different list, fetched from the route that reads every league.
   *
   * The league list keeps its own position filter; the window is sorted by
   * when each advert was placed and is filtered server-side, so `inGroup`
   * is applied to it here and nowhere else.
   */
  const otherShown = (others ?? []).filter((p) => inGroup(p.position))
  const listedShown = (listed ?? []).filter((p) => inGroup(p.position))
  const listShown = (shortlist ?? []).filter((p) => inGroup(p.position))

  const shown = tab === 'buy'
    ? (half === 'pool' ? pool.filter((p) => inGroup(p.position)) : [])
    : squad.filter((p) => inGroup(p.position))

  return (
    <main className="mk">
      <style>{css}</style>

      {loading ? (
        <div className="mk-wrap"><p className="mk-lede">Loading the market.</p></div>
      ) : error && pool.length === 0 && squad.length === 0 ? (
        <div className="mk-wrap">
          <h1 className="mk-title">Something is wrong.</h1>
          <p className="mk-lede">{error}</p>
        </div>
      ) : (
        <div className="mk-wrap">

          <div className="mk-head">
            <div>
              <h1 className="mk-title">Market</h1>
              <p className="mk-lede">
                {clubName} &middot; {tier} &middot; {squad.length} players
                <span className={windowOpen ? 'mk-win open' : 'mk-win shut'}>
                  {windowOpen ? 'Window open' : 'Window closed'}
                </span>
                {/*
                  WHEN, not just whether (076). The badge used to say only
                  open or closed, and the error behind it said "It opens
                  again on Sunday morning" -- a hard-coded day that is
                  wrong half the week now there is a Thursday window too.
                  Both instants come from the database, so this cannot
                  drift from the rule the way the countdown bar did.
                */}
                {windowSays && <span className="mk-winwhen">{windowSays}</span>}
              </p>
            </div>
            <div className="mk-bank">
              <span>Coins</span>
              <strong>{fmt(coins)}</strong>
            </div>
          </div>

          {error && <p className="mk-error" role="alert">{error}</p>}
          {flash && <p className="mk-flash">{flash}</p>}
          {offers?.notice && <p className="mk-flash">{offers.notice}</p>}

          <div className="mk-cols">
            <aside className="mk-side">
              <div className="mk-tabs">
                <button type="button" className={tab === 'buy' ? 'mk-tab on' : 'mk-tab'}
                  onClick={() => { setTab('buy'); setConfirming(null); setPicked(null) }}>
                  Buy from the pool
                </button>
                <button type="button" className={tab === 'sell' ? 'mk-tab on' : 'mk-tab'}
                  onClick={() => { setTab('sell'); setConfirming(null); setPicked(null) }}>
                  Sell from your squad
                </button>
                <button type="button" className={tab === 'offers' ? 'mk-tab on' : 'mk-tab'}
                  onClick={() => { setTab('offers'); setConfirming(null); setPicked(null) }}>
                  Offers
                  {(offers?.waiting ?? 0) > 0 && <i className="mk-count">{offers?.waiting}</i>}
                </button>
                {/*
                  LOANS SIT BESIDE THE MARKET, NOT INSIDE IT (110).
                  A link rather than a fourth tab: this screen is already
                  built around one league's pool and one tier's prices, and
                  loans are the opposite -- every league, every tier, no tier
                  filter at all. Sharing the shell would mean teaching every
                  branch above which of the two it is in.
                */}
                <a className="mk-tab" href="/loans">Loans</a>
              </div>

              {tab === 'buy' && (
                <div className="mk-half" role="group" aria-label="Which half of the market">
                  <button type="button" className={half === 'pool' ? 'on' : undefined}
                    onClick={() => { setHalf('pool'); setPicked(null) }}>
                    Free agents <i>{pool.length}</i>
                  </button>
                  <button type="button" className={half === 'clubs' ? 'on' : undefined}
                    onClick={() => { setHalf('clubs'); setPicked(null); if (!others) onLoadOthers?.() }}>
                    At other clubs {others ? <i>{others.length}</i> : null}
                  </button>
                  <button type="button" className={half === 'list' ? 'on' : undefined}
                    onClick={() => { setHalf('list'); setPicked(null); if (!shortlist) onLoadShortlist?.() }}>
                    Shortlist {shortlisted.length > 0 ? <i>{shortlisted.length}</i> : null}
                  </button>
                </div>
              )}

              {tab !== 'offers' && (
                <div className="mk-filters">
                  {GROUPS.map((g) => (
                    <button key={g.key} type="button"
                      className={group === g.key ? 'mk-chip on' : 'mk-chip'}
                      onClick={() => { setGroup(g.key); setConfirming(null) }}>
                      <span className="wide">{g.label}</span><span className="narrow">{g.short}</span>
                    </button>
                  ))}
                  {/**
                    * 112: and one more chip, only where it means anything --
                    * the other clubs' squads. The free-agent pool has no
                    * owner to offer anybody, and a shortlisted man's row
                    * already says where he stands.
                    *
                    * It is a FILTER and not a mode: switching it off puts
                    * every man back, because every man at these clubs can be
                    * asked for on loan whether his manager has offered him
                    * or not.
                    */}
                  {tab === 'buy' && half === 'clubs' && (
                    <button type="button"
                      className={onlyOffered ? 'mk-chip on' : 'mk-chip'}
                      aria-pressed={onlyOffered}
                      onClick={() => {
                        /* it swaps the list for the all-leagues one, so the
                           list has to be there before it can be shown */
                        if (!onlyOffered && !listed) onLoadListed?.()
                        setQuery({ loan: !onlyOffered })
                        setConfirming(null)
                      }}>
                      {/* the count is the live total over the same filter
                          the rows came through, shown where the half
                          counts are shown and only once the list is in */}
                      <span className="wide">
                        Offered for loan{onlyOffered && listed ? ` ${listedTotal ?? 0}` : ''}
                      </span>
                      <span className="narrow">Loan</span>
                    </button>
                  )}
                </div>
              )}

              <p className="mk-rules">
                {tab === 'offers'
                  ? 'Three offers a day for any one player. A bid you never answer dies after 24 hours.'
                  : !windowOpen
                    ? 'The window opens again on Sunday at 09:15, after the morning round, and runs until Tuesday night.'
                    : tab === 'buy' && half === 'list'
                      ? `Your shortlist is private: saving a man tells nobody and holds nothing. Up to ${shortlistCap} of them.`
                    : tab === 'buy' && half === 'clubs' && onlyOffered
                      /* 112: a different list and a different rule set, so
                         a different sentence. It says the scope, because
                         that is the whole difference from the line below. */
                      ? 'Every club in the game, in every league and tier, whose manager has offered a player for loan. It is not a promise — each one still answers for himself. Two in and two out at a time.'
                    : tab === 'buy' && half === 'clubs'
                      /* browsing other squads: selling is not what he is doing */
                      ? `Every club in your league is here. A bid goes to them and they decide — they can accept, ask for more, or say no. Your squad must stay between ${squadMin} and ${squadMax} players.`
                      : `Your squad must stay between ${squadMin} and ${squadMax} players, with at least 2 keepers. A man in your eleven cannot be sold. Selling returns 70% of his price.`}
              </p>
            </aside>

            <div className="mk-main" data-picked={picked ? 'yes' : 'no'}>
              <section className="mk-list">
                {tab === 'offers' ? (
                  !offers ? (
                    <p className="mk-lede">Offers are not shown here.</p>
                  ) : offers.loading ? (
                    <p className="mk-lede">Loading.</p>
                  ) : (
                    <OfferList
                      clubId={offers.clubId}
                      received={offers.received}
                      made={offers.made}
                      coins={coins}
                      busy={offers.busy}
                      onAct={(id, action, amount) => void offers.act(id, action, amount)}
                    />
                  )
                ) : (
                  <>
                    {talking && (
                      <div className="mk-talks">
                        <h2 className="mk-h2">{talking.name} <span>rated {talking.overall_rating}</span></h2>
                        {talking.profile && (
                          <p className="mk-kind">
                            <b>{talking.profile}</b>
                            {profileByName(talking.profile)
                              ? <span>{profileByName(talking.profile)!.blurb}</span>
                              : null}
                          </p>
                        )}
                        <p className="mk-rules">
                          He is asking around {fmt(talking.price)}, but he will decide for himself. You have{' '}
                          {left(talking.id)} offer{left(talking.id) === 1 ? '' : 's'} left today, so make them
                          count: offer too little and he stays on the market, where another manager may sign him.
                        </p>
                        <div className="mk-bidrow">
                          <label className="mk-label" htmlFor="bid">Your offer</label>
                          <input id="bid" className="mk-bid" type="number" inputMode="numeric"
                            value={bid} min={0} step={500}
                            onChange={(e) => setBid(e.target.value)} />
                          <button type="button" className="mk-do go" disabled={busy || left(talking.id) <= 0}
                            onClick={offer}>
                            {busy ? 'Waiting' : left(talking.id) <= 0 ? 'Not today' : 'Offer'}
                          </button>
                          <button type="button" className="mk-chip"
                            onClick={() => { setTalking(null); onClearReply?.() }}>Leave it</button>
                        </div>
                        {reply && <p className="mk-reply">{reply}</p>}
                      </div>
                    )}

                    {tab === 'buy' && half === 'list' ? (
                      shortlistLoading || !shortlist ? (
                        <p className="mk-lede">Reading your shortlist.</p>
                      ) : (
                        <>
                          <ul className="mk-rows">
                            {listShown.map((p) => <ShortRow key={p.id} p={p} />)}
                          </ul>
                          {listShown.length === 0 && (
                            <p className="mk-lede">
                              {shortlist.length === 0
                                ? 'Nobody saved yet. Tap the star beside a player to keep him here.'
                                : 'Nobody of that kind on your shortlist.'}
                            </p>
                          )}
                        </>
                      )
                    ) : tab === 'buy' && half === 'clubs' && onlyOffered ? (
                      /* 112: the shop window — every league, every tier */
                      listedLoading || listed === null || listed === undefined ? (
                        listedError ? (
                          /* the first page never arrived: say why, and let
                             him ask again rather than leaving the screen
                             on "Reading the loan list." for ever */
                          <>
                            <p className="mk-lede">{listedError}</p>
                            <p className="mk-lede">
                              <button type="button" className="mk-chip"
                                disabled={listedBusy}
                                onClick={() => onMoreListed?.()}>
                                {listedBusy ? 'Trying' : 'Try again'}
                              </button>
                            </p>
                          </>
                        ) : <p className="mk-lede">Reading the loan list.</p>
                      ) : (
                        <>
                          <ul className="mk-rows">
                            {listedShown.map((p) => <ListedRow key={p.id} p={p} />)}
                          </ul>
                          {/**
                            * A FAULT AND AN EMPTY LIST ARE DIFFERENT
                            * SENTENCES. "Nobody in the game is offered for
                            * loan" is a claim about the game; when the
                            * query failed the truth is a claim about the
                            * database, and the first one would send a
                            * manager away believing something untrue.
                            * The rows that did load stay on screen.
                            */}
                          {listedError && (
                            <p className="mk-lede">
                              {listedError}{' '}
                              <button type="button" className="mk-chip"
                                disabled={listedBusy}
                                onClick={() => onMoreListed?.()}>
                                {listedBusy ? 'Trying' : 'Try again'}
                              </button>
                            </p>
                          )}
                          {!listedError && listedShown.length === 0 && (
                            <p className="mk-lede">
                              {listed.length === 0
                                ? 'Nobody in the game is offered for loan just now. You can still ask any club for any player — turn the filter off for your own league, or open Loans to browse every club.'
                                : 'Nobody of that kind is offered for loan.'}
                            </p>
                          )}
                          {/* NO "(n to go)": the window is walked by cursor
                              and the total is a live count, so the two
                              drift the moment somebody places or withdraws
                              an advert while a manager is paging. */}
                          {listedMore && !listedError && (
                            <p className="mk-lede">
                              <button type="button" className="mk-chip"
                                disabled={listedBusy}
                                onClick={() => onMoreListed?.()}>
                                {listedBusy ? 'Loading' : 'Show more'}
                              </button>
                            </p>
                          )}
                        </>
                      )
                    ) : tab === 'buy' && half === 'clubs' ? (
                      othersLoading ? (
                        <p className="mk-lede">Reading the other squads.</p>
                      ) : (
                        <>
                          <ul className="mk-rows">
                            {otherShown.map((p) => <OtherRow key={p.id} p={p} />)}
                          </ul>
                          {otherShown.length === 0 && (
                            <p className="mk-lede">
                              {others === null || others === undefined
                                ? 'Reading the other squads.'
                                : 'Nobody of that kind at the other clubs.'}
                            </p>
                          )}
                        </>
                      )
                    ) : (
                      <>
                        <ul className="mk-rows">
                          {tab === 'buy'
                            ? (shown as PoolPlayer[]).map((p) => <PoolRow key={p.id} p={p} />)
                            : (shown as SquadPlayer[]).map((p) => <SquadRow key={p.id} p={p} />)}
                        </ul>
                        {shown.length === 0 && (
                          <p className="mk-lede">
                            {tab === 'buy' ? 'Nobody in that part of the pool.' : 'Nobody of yours there.'}
                          </p>
                        )}
                      </>
                    )}
                  </>
                )}
              </section>

              {tab !== 'offers' && !(tab === 'buy' && (half === 'clubs' || half === 'list')) && (
                <aside className="mk-panel"><Panel /></aside>
              )}
            </div>
          </div>
        </div>
      )}
    </main>
  )
}

const css = `
.mk {
  min-height: 100dvh; background: #050A08; color: #EAF2EC;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  letter-spacing: .1px;
}
.mk-wrap { max-width: 84rem; margin: 0 auto; padding: 1.4rem 0.85rem 2rem; }

.mk-head { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 14px; }
.mk-title { font-weight: 700; font-size: clamp(1.7rem, 7vw, 2.2rem); line-height: 1; margin: 0; }
.mk-lede { margin: 7px 0 0; font-size: 14px; color: #A7BCB0; }
.mk-win {
  margin-left: 9px; padding: 5px 10px; border-radius: 999px; font-size: 12.5px; font-weight: 600;
  white-space: nowrap;
}
.mk-win.open { background: rgba(75,208,122,.14); border: 1px solid rgba(75,208,122,.4); color: #8EE8AC; }
.mk-win.shut { background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.16); color: #A7BCB0; }

.mk-bank {
  display: flex; align-items: baseline; gap: 11px; padding: 10px 15px; border-radius: 13px;
  background: #0B1411; border: 1px solid rgba(255,255,255,.075);
}
.mk-bank span { font-size: 12.5px; color: #A7BCB0; text-transform: uppercase; font-weight: 600; letter-spacing: .6px; }
.mk-bank strong { font-size: 23px; font-weight: 700; color: #E9B44C; line-height: 1; }

.mk-error, .mk-flash {
  margin: 14px 0 0; padding: 11px 13px; border-radius: 12px; font-size: 14px;
}
.mk-error { border: 1px solid rgba(226,156,138,.45); background: rgba(226,156,138,.09); color: #F0BCB0; }
.mk-flash { border: 1px solid rgba(75,208,122,.4); background: rgba(75,208,122,.1); color: #8EE8AC; }

.mk-cols { display: flex; flex-wrap: wrap; gap: 18px; align-items: flex-start; margin-top: 16px; }
.mk-side { flex: 1 1 200px; min-width: 0; display: flex; flex-direction: column; gap: 14px; }
.mk-main { flex: 999 1 540px; min-width: 0; display: flex; flex-wrap: wrap; gap: 18px; align-items: flex-start; }
.mk-list { flex: 999 1 400px; min-width: 0; }
.mk-panel { flex: 1 1 340px; min-width: 0; }

.mk-tabs { display: flex; gap: 6px; }
.mk-tab {
  flex: 1 1 0; min-width: 0; min-height: 46px; padding: 0 12px; border-radius: 12px;
  border: 1px solid rgba(255,255,255,.14); background: #0B1411; color: #A7BCB0;
  font-family: inherit; font-size: 15.5px; font-weight: 600; cursor: pointer;
  display: flex; align-items: center; justify-content: center; gap: 7px;
}
.mk-tab.on { border-color: rgba(75,208,122,.45); background: rgba(75,208,122,.14); color: #EAF2EC; font-weight: 700; }
.mk-count {
  font-style: normal; min-width: 21px; padding: 1px 6px; border-radius: 999px;
  background: #E9B44C; color: #11170F; font-size: 12.5px; font-weight: 700;
}

/* which half of Buy you are looking at (chat 73) */
.mk-half {
  display: flex; gap: 0; padding: 3px; border-radius: 12px;
  background: #0B1411; border: 1px solid rgba(255,255,255,.1);
}
.mk-half button {
  flex: 1 1 0; min-width: 0; min-height: 44px; border-radius: 9px; border: 0;
  background: transparent; color: #A7BCB0; font-family: inherit;
  font-size: 14.5px; font-weight: 600; cursor: pointer;
}
.mk-half button.on { background: rgba(255,255,255,.09); color: #EAF2EC; font-weight: 700; }
.mk-half i { font-style: normal; color: #7F978A; margin-left: 3px; }
.mk-half button.on i { color: #A7BCB0; }

.mk-who.as-text { cursor: default; }
.mk-name small.mk-at { color: #9CC6F5; }

.mk-do.bid {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  text-align: center; text-decoration: none;
  border-color: rgba(233,180,76,.5); background: rgba(233,180,76,.12); color: #F2CB85;
  font-size: 13.5px;
}
.mk-do.bid small { color: #C9A978; }
.mk-do.waiting {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  text-align: center;
  border: 1px solid rgba(255,255,255,.1); background: rgba(255,255,255,.03);
  color: #93A89C; font-weight: 600; font-size: 13.5px;
}

.mk-filters { display: flex; flex-wrap: wrap; gap: 6px; }
.mk-chip {
  flex: 1 1 auto; min-height: 44px; padding: 0 12px; border-radius: 999px;
  border: 1px solid rgba(255,255,255,.12); background: transparent; color: #A7BCB0;
  font-family: inherit; font-size: 14px; font-weight: 600; cursor: pointer;
}
.mk-chip.on { border-color: rgba(255,255,255,.22); background: rgba(255,255,255,.08); color: #EAF2EC; font-weight: 700; }
.mk-chip .wide { display: none; }
.mk-chip .narrow { display: inline; }

.mk-rules { margin: 0; font-size: 13.5px; line-height: 1.5; color: #A7BCB0; }

.mk-rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
/* THE NAME COLUMN IS WHAT IS LEFT OVER, so everything else in the row is
   spending its width. MEASURED at 375px on 29 November 2026, before this:
   the row is 346px, of which the position chip took 36, the rating 32, the
   shortlist star 38 and the action button 112, leaving the name SIXTY-SIX --
   and "K. Okafor" is exactly 66px wide. Fifteen of the thirty-six free
   agents were clipped: "C. Nwachukwu" by 28px, "C. MokoenaSTAR" by 37.

   None of that is new and none of it is about long names; those are the OLD
   initial-and-surname names. The gaps, the chip and the action button each
   give back a few pixels below, and the name wraps to a second line rather
   than losing its end. The shortlist star keeps its size: it is a tap
   target and is already under 44px. */
.mk-rows > li {
  display: flex; align-items: stretch; gap: 7px; padding: 9px 10px; border-radius: 13px;
  background: #0B1411; border: 1px solid rgba(255,255,255,.075);
}
.mk-rows > li.star { border-color: rgba(233,180,76,.32); }

.mk-who {
  flex: 1 1 0; min-width: 0; display: flex; align-items: center; gap: 6px;
  background: none; border: 0; padding: 2px 0; margin: 0; text-align: left;
  color: inherit; font: inherit; cursor: pointer;
}
.mk-pos {
  flex: none; width: 32px; height: 32px; border-radius: 9px; font-size: 13px; font-weight: 700;
  display: flex; align-items: center; justify-content: center;
}
.mk-pos.gk { background: rgba(233,180,76,.18); color: #F0C572; }
.mk-pos.def { background: rgba(127,179,240,.16); color: #A8CEF7; }
.mk-pos.mid { background: rgba(75,208,122,.16); color: #7FE0A2; }
.mk-pos.fwd { background: rgba(242,144,122,.16); color: #FAB5A2; }

.mk-name { flex: 1 1 0; min-width: 0; }
.mk-name b {
  /* TWO LINES, THEN AN ELLIPSIS. One line with nowrap meant any name wider
     than the column lost its end, and a surname is the half that matters:
     "C. Nwachukwu" read as "C. Nwachuk...". Two lines hold every name the
     generator can produce; anywhere is the backstop for a single word
     longer than the column, which would otherwise overflow rather than
     break. The row is already 48px tall because of the action button, so a
     second line usually costs nothing at all. */
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
  font-size: 16px; font-weight: 600; line-height: 1.15;
  overflow: hidden; overflow-wrap: anywhere;
}
.mk-name small { display: block; margin-top: 1px; font-size: 13.5px; line-height: 1.3; color: #A7BCB0; }
.mk-name small.mk-past { font-size: 13px; line-height: 1.35; color: #93A89C; }
/* on the line UNDER the name now, where it costs the name nothing */
.mk-star { font-style: normal; margin-right: 5px; font-size: 11px; font-weight: 700; color: #E9B44C; letter-spacing: .5px; }

.mk-rate { flex: none; min-width: 32px; text-align: right; font-size: 20px; font-weight: 700; line-height: 1.1; }
.mk-rate small { display: block; font-size: 12.5px; font-weight: 500; color: #A7BCB0; }

.mk-do {
  flex: none; width: 100px; min-height: 48px; padding: 5px 3px; border-radius: 11px;
  border: 1px solid rgba(75,208,122,.45); background: rgba(75,208,122,.14); color: #8EE8AC;
  font-family: inherit; font-size: 15px; font-weight: 700; line-height: 1.2; cursor: pointer;
}
.mk-do small { display: block; font-size: 12.5px; font-weight: 500; }
/* 112: TWO ACTIONS IN ONE COLUMN, stacked, when a man is offered for loan.
   Side by side they would be 112px twice over and the name would have
   nothing left on a 375px phone, so the column keeps its width and the row
   grows instead -- and only for the rows that have two things to do. Both
   stay 44px tall: one of them sends a loan request. */
.mk-acts { flex: none; width: 100px; display: flex; flex-direction: column; gap: 5px; }
.mk-acts > .mk-do, .mk-acts > .mk-do.bid { width: 100%; min-height: 44px; }
.mk-do.loan { border-color: rgba(127,179,240,.45); background: rgba(127,179,240,.14);
  color: #A8CEF7; }
.mk-do.loan small { color: #8FB7E4; }
/* and the badge on his name, on its own line under the club */
.mk-lent { display: inline-block; margin-top: 2px; padding: 0 6px; border-radius: 999px;
  font-size: 11.5px; font-weight: 700; letter-spacing: .02em;
  background: rgba(127,179,240,.16); color: #A8CEF7; }
.mk-do.go { border-color: #7BE39F; background: rgba(123,227,159,.26); color: #EAF2EC; }
.mk-do[disabled] {
  border-color: rgba(255,255,255,.1); background: rgba(255,255,255,.03); color: #93A89C;
  font-weight: 600; cursor: default;
}

.mk-talks {
  margin-bottom: 12px; padding: 14px; border-radius: 15px;
  background: #0B1411; border: 1px solid rgba(233,180,76,.4);
}
.mk-h2 { margin: 0 0 6px; font-size: 18px; font-weight: 700; }
.mk-h2 span { font-size: 14px; font-weight: 500; color: #A7BCB0; }
.mk-kind { margin: 0 0 8px; font-size: 13.5px; color: #A7BCB0; }
.mk-kind b { color: #F0C572; margin-right: 6px; }
.mk-bidrow { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 11px; }
.mk-label { font-size: 13px; color: #A7BCB0; }
.mk-bid {
  flex: 1 1 120px; min-width: 0; min-height: 48px; padding: 0 12px; border-radius: 12px;
  border: 1px solid rgba(255,255,255,.18); background: #050A08; color: #EAF2EC;
  font-family: inherit; font-size: 16px;
}
.mk-reply { margin: 10px 0 0; font-size: 14px; line-height: 1.45; color: #F0C572; }

/* ---- the shortlist star (108) ---------------------------------------- */
.mk-star-btn {
  flex: 0 0 auto; width: 2.4rem; min-height: 2.4rem; margin-right: .35rem;
  border: 1px solid var(--line2, #23302A); border-radius: 10px;
  background: rgba(255,255,255,.03); color: #8A968F;
  font-size: 1.05rem; line-height: 1; cursor: pointer; font-family: inherit;
}
.mk-star-btn.on { color: #F2C14E; border-color: rgba(242,193,78,.45); background: rgba(242,193,78,.08); }
.mk-star-btn:disabled { opacity: .45; cursor: default; }
.mk-chead .mk-star-btn { margin-right: .5rem; }
/* his owner has said no: the words, not a button that cannot work */
.mk-do.nfs { color: #9AA0A6; font-style: italic; }

/* ---- the panel ------------------------------------------------------- */
.mk-empty, .mk-card {
  padding: 15px; border-radius: 15px; background: #0B1411; border: 1px solid rgba(255,255,255,.075);
}
.mk-empty p { margin: 0; font-size: 14px; color: #93A89C; }

.mk-chead { display: flex; align-items: center; gap: 11px; }
.mk-back {
  flex: none; width: 44px; height: 44px; border-radius: 12px; border: 1px solid rgba(255,255,255,.14);
  background: #050A08; color: #EAF2EC; font-size: 18px; font-family: inherit; cursor: pointer;
}
.mk-big {
  flex: none; width: 54px; height: 54px; border-radius: 15px; font-size: 24px; font-weight: 700;
  display: flex; align-items: center; justify-content: center;
}
.mk-big.gk { background: rgba(233,180,76,.18); color: #F0C572; }
.mk-big.def { background: rgba(127,179,240,.16); color: #A8CEF7; }
.mk-big.mid { background: rgba(75,208,122,.16); color: #7FE0A2; }
.mk-big.fwd { background: rgba(242,144,122,.16); color: #FAB5A2; }
.mk-cwho { flex: 1 1 0; min-width: 0; }
.mk-cwho b { display: block; font-size: 21px; font-weight: 700; line-height: 1.1; }
.mk-cwho small { display: block; margin-top: 3px; font-size: 13.5px; color: #A7BCB0; }
.mk-cwho small.here { color: #8EE8AC; font-weight: 600; }
.mk-cwho small.free { color: #A7BCB0; }

.mk-blurb { margin: 11px 0 0; font-size: 13.5px; line-height: 1.5; color: #A7BCB0; }

.mk-tiles { display: flex; gap: 7px; margin-top: 13px; }
.mk-tiles span {
  flex: 1 1 0; min-width: 0; padding: 9px 6px; border-radius: 11px;
  background: rgba(255,255,255,.04); text-align: center;
}
.mk-tiles b { display: block; font-size: 18px; font-weight: 700; }
.mk-tiles b.hurt { color: #F0BCB0; }
.mk-tiles small { display: block; font-size: 12px; color: #A7BCB0; }

.mk-h3 { margin: 16px 0 9px; font-size: 12px; font-weight: 700; letter-spacing: 1.2px; color: #A7BCB0; }
.mk-none { margin: 0; font-size: 13.5px; color: #93A89C; }

.mk-career { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 13px; }
.mk-career > li { display: flex; gap: 11px; }
.mk-career .dot {
  flex: none; width: 11px; height: 11px; margin-top: 5px; border-radius: 999px;
  background: #0B1411; border: 2px solid rgba(255,255,255,.34); box-sizing: border-box;
}
.mk-career .dot.now { background: #4BD07A; border-color: #4BD07A; }
.mk-spell { flex: 1 1 0; min-width: 0; }
.mk-spell b { display: block; font-size: 16px; font-weight: 600; line-height: 1.2; }
.mk-spell small { display: block; margin-top: 3px; font-size: 13.5px; color: #A7BCB0; }
.mk-spell small.how { color: #D4E0D8; }

.mk-foot { margin: 12px 0 0; font-size: 12.5px; line-height: 1.5; color: #93A89C; }

/* ---- one screen at a time on a phone ---------------------------------- */
@media (max-width: 899px) {
  .mk-main[data-picked="yes"] .mk-list { display: none; }
  .mk-main[data-picked="no"] .mk-panel { display: none; }
}
@media (min-width: 900px) {
  .mk-wrap { padding: 1.6rem 1.4rem 2.5rem; }
  .mk-tabs, .mk-half { flex-direction: column; }
  .mk-half button { text-align: left; padding: 0 12px; }
  .mk-tab { justify-content: flex-start; }
  .mk-chip { flex: 0 1 auto; }
  .mk-chip .wide { display: inline; }
  .mk-chip .narrow { display: none; }
  .mk-back { display: none; }
}
`
