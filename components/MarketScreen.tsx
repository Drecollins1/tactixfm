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
  /**
   * The list scrolls inside its own card now (December 2026, landscape),
   * so it is the card's offset that is remembered -- and the window's,
   * where a narrow desktop window lays the page out as one column.
   */
  const listRef = useRef<HTMLDivElement>(null)
  const rememberWhereHeWas = () => {
    const y = listRef.current?.scrollTop || window.scrollY
    try { sessionStorage.setItem(scrollKey, String(Math.round(y))) } catch { /* fine */ }
  }

  const restored = useRef(false)
  const listReady = (half !== 'clubs' || Boolean(others)) && (half !== 'list' || Boolean(shortlist))
  useEffect(() => {
    if (restored.current || loading || !listReady) return
    restored.current = true
    let y = 0
    try { y = Number(sessionStorage.getItem(scrollKey) ?? 0) } catch { /* fine */ }
    if (y > 0) {
      const list = listRef.current
      if (list && list.scrollHeight > list.clientHeight) list.scrollTop = y
      else window.scrollTo({ top: y })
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
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 9v-1c0-2.8 2.7-5 6-5s6 2.2 6 5v1M16 4.5a3 3 0 0 1 0 6M18 14c2 .5 3.5 2.2 3.5 4.5V20" />
          </svg>
          <p>Tap a player to see where he has been.</p>
          <small>His style, his season and every club he has played for.</small>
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

  /** the detail card belongs to the halves where a row opens a man here */
  const hasPanel = tab !== 'offers' && !(tab === 'buy' && (half === 'clubs' || half === 'list'))
  const pickTab = (t: 'buy' | 'sell' | 'offers') => { setTab(t); setConfirming(null); setPicked(null) }

  /** the haggle over a star, in the card beside the list (December 2026) */
  function Talks({ who: p }: { who: PoolPlayer }) {
    return (
      <div className="mk-talks">
        <p className="txg-lab">Make an offer</p>
        <h2 className="mk-h2">{p.name} <span>rated {p.overall_rating}</span></h2>
        {p.profile && (
          <p className="mk-kind">
            <b>{p.profile}</b>
            {profileByName(p.profile) ? <span>{profileByName(p.profile)!.blurb}</span> : null}
          </p>
        )}
        <p className="mk-rules">
          He is asking around {fmt(p.price)}, but he will decide for himself. You have{' '}
          {left(p.id)} offer{left(p.id) === 1 ? '' : 's'} left today, so make them
          count: offer too little and he stays on the market, where another manager may sign him.
        </p>
        <div className="mk-bidrow">
          <label className="mk-label" htmlFor="bid">Your offer</label>
          <input id="bid" className="mk-bid" type="number" inputMode="numeric"
            value={bid} min={0} step={500}
            onChange={(e) => setBid(e.target.value)} />
        </div>
        <div className="mk-talkacts">
          <button type="button" className="txg-btn cta" disabled={busy || left(p.id) <= 0} onClick={offer}>
            {busy ? 'Waiting' : left(p.id) <= 0 ? 'Not today' : 'Offer'}
          </button>
          <button type="button" className="txg-btn"
            onClick={() => { setTalking(null); onClearReply?.() }}>Leave it</button>
        </div>
        {reply && <p className="mk-reply">{reply}</p>}
      </div>
    )
  }

  const rules =
    tab === 'offers'
      ? 'Three offers a day for any one player. A bid you never answer dies after 24 hours.'
      : !windowOpen
        ? 'The window opens again on Sunday at 09:15, after the morning round, and runs until Tuesday night.'
        : tab === 'buy' && half === 'list'
          ? `Your shortlist is private: saving a man tells nobody and holds nothing. Up to ${shortlistCap} of them.`
          : tab === 'buy' && half === 'clubs' && onlyOffered
            /* 112: a different list and a different rule set, so a
               different sentence. It says the scope, because that is the
               whole difference from the line below. */
            ? 'Every club in the game, in every league and tier, whose manager has offered a player for loan. It is not a promise — each one still answers for himself. Two in and two out at a time.'
            : tab === 'buy' && half === 'clubs'
              /* browsing other squads: selling is not what he is doing */
              ? `Every club in your league is here. A bid goes to them and they decide — they can accept, ask for more, or say no. Your squad must stay between ${squadMin} and ${squadMax} players.`
              : `Your squad must stay between ${squadMin} and ${squadMax} players, with at least 2 keepers. A man in your eleven cannot be sold. Selling returns 70% of his price.`

  return (
    <main className="txg mk">
      <style>{css}</style>

      {loading ? (
        <div className="mk-alone"><p className="txg-dim">Loading the market.</p></div>
      ) : error && pool.length === 0 && squad.length === 0 ? (
        <div className="mk-alone txg-card">
          <h1 className="txg-title">Something is wrong.</h1>
          <p className="txg-dim">{error}</p>
        </div>
      ) : (
        <>
          <header className="txg-head mk-head">
            <div className="mk-headtext">
              <h1 className="txg-title">Transfer market</h1>
              <p className="txg-sub">
                <span className={windowOpen ? 'mk-win open' : 'mk-win shut'}>
                  {windowOpen ? 'Window open' : 'Window closed'}
                  {/* WHEN, not just whether (076): both instants come from
                      the database, so this cannot drift from the rule. */}
                  {windowSays ? ` · ${windowSays}` : ''}
                </span>
                {' '}· {clubName} · {tier}
              </p>
            </div>
            <div className="txg-headside">
              <span className="txg-pill" aria-label={`${fmt(coins)} coins`}>
                <span className="txg-coin" aria-hidden="true" />{fmt(coins)}
              </span>
              <span className="txg-pill">Squad {squad.length} / {squadMax}</span>
            </div>
          </header>

          {error || flash || offers?.notice ? (
            <div className="mk-notes">
              {error && <p className="mk-error" role="alert">{error}</p>}
              {flash && <p className="mk-flash">{flash}</p>}
              {offers?.notice && <p className="mk-flash">{offers.notice}</p>}
            </div>
          ) : null}

          <div className="mk-body">
            {/* ------------------------------------------------ the list */}
            <section className="txg-card mk-listcard" aria-label="Players">
              <div className="mk-tabbar">
                <div className="mk-tabs" role="tablist" aria-label="Market sections">
                  <button type="button" role="tab" aria-selected={tab === 'buy'}
                    className={tab === 'buy' ? 'mk-tab on' : 'mk-tab'} onClick={() => pickTab('buy')}>
                    Buy
                  </button>
                  <button type="button" role="tab" aria-selected={tab === 'sell'}
                    className={tab === 'sell' ? 'mk-tab on' : 'mk-tab'} onClick={() => pickTab('sell')}>
                    Sell
                  </button>
                  <button type="button" role="tab" aria-selected={tab === 'offers'}
                    className={tab === 'offers' ? 'mk-tab on' : 'mk-tab'} onClick={() => pickTab('offers')}>
                    Offers
                    {(offers?.waiting ?? 0) > 0 && <i className="mk-count">{offers?.waiting}</i>}
                  </button>
                  {/* LOANS SIT BESIDE THE MARKET, NOT INSIDE IT (110): every
                      league and every tier, so a link rather than a tab. */}
                  <a className="mk-tab" href="/loans">Loans</a>
                </div>

                {tab === 'buy' && (
                  <div className="txg-seg mk-half" role="group" aria-label="Which half of the market">
                    <button type="button" aria-pressed={half === 'pool'}
                      onClick={() => { setHalf('pool'); setPicked(null) }}>
                      Free agents <i>{pool.length}</i>
                    </button>
                    <button type="button" aria-pressed={half === 'clubs'}
                      onClick={() => { setHalf('clubs'); setPicked(null); if (!others) onLoadOthers?.() }}>
                      Other clubs {others ? <i>{others.length}</i> : null}
                    </button>
                    <button type="button" aria-pressed={half === 'list'}
                      onClick={() => { setHalf('list'); setPicked(null); if (!shortlist) onLoadShortlist?.() }}>
                      Shortlist {shortlisted.length > 0 ? <i>{shortlisted.length}</i> : null}
                    </button>
                  </div>
                )}
              </div>

              {tab !== 'offers' && (
                <div className="mk-filters">
                  {GROUPS.map((g) => (
                    <button key={g.key} type="button" aria-pressed={group === g.key}
                      className={group === g.key ? 'mk-chip on' : 'mk-chip'}
                      onClick={() => { setGroup(g.key); setConfirming(null) }}>
                      <span className="wide">{g.label}</span><span className="narrow">{g.short}</span>
                    </button>
                  ))}
                  {/* 112: one more chip, only on the other clubs' squads. A
                      FILTER, not a mode: off puts every man back. */}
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
                      <span className="wide">
                        Offered for loan{onlyOffered && listed ? ` ${listedTotal ?? 0}` : ''}
                      </span>
                      <span className="narrow">Loan{onlyOffered && listed ? ` ${listedTotal ?? 0}` : ''}</span>
                    </button>
                  )}
                </div>
              )}

              <div className="mk-scroll" ref={listRef}>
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
                ) : tab === 'buy' && half === 'list' ? (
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
                      /* the first page never arrived: say why, and let him
                         ask again rather than leaving the screen on
                         "Reading the loan list." for ever */
                      <>
                        <p className="mk-lede">{listedError}</p>
                        <p className="mk-lede">
                          <button type="button" className="mk-chip" disabled={listedBusy}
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
                      {/* A FAULT AND AN EMPTY LIST ARE DIFFERENT SENTENCES,
                          and the rows that did load stay on screen. */}
                      {listedError && (
                        <p className="mk-lede">
                          {listedError}{' '}
                          <button type="button" className="mk-chip" disabled={listedBusy}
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
                      {/* NO "(n to go)": the window is walked by cursor and
                          the total is a live count, so the two drift. */}
                      {listedMore && !listedError && (
                        <p className="mk-lede">
                          <button type="button" className="mk-chip" disabled={listedBusy}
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
              </div>
            </section>

            {/* ------------------------------------- the card beside it
                The man you tapped, or the offer you are making a star, and
                the rules for whichever list is open underneath. */}
            <aside className="txg-card mk-aside" aria-label={talking ? 'Your offer' : 'Selected player'}>
              {talking && tab !== 'offers' ? <Talks who={talking} /> : hasPanel ? <Panel /> : (
                /* the halves whose rows open somewhere else: say what the
                   list is for, rather than leave the card blank */
                <div className="mk-empty">
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d={tab === 'offers'
                      ? 'M4 6h16v12H4zM4 7l8 6 8-6'
                      : half === 'list'
                        ? 'm12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9L12 3.5Z'
                        : 'M3 21V8l9-5 9 5v13M9 21v-6h6v6'} />
                  </svg>
                  <p>
                    {tab === 'offers'
                      ? (offers?.waiting ?? 0) > 0
                        ? `${offers?.waiting} waiting for your answer`
                        : 'Bids in and out'
                      : half === 'list'
                        ? `${shortlisted.length} of ${shortlistCap} saved`
                        : onlyOffered ? 'Offered for loan' : 'Players at other clubs'}
                  </p>
                  <small>
                    {tab === 'offers'
                      ? 'Every bid for your players, and every bid you have made, with what each one would change.'
                      : half === 'list'
                        ? 'The men you have starred, wherever they are now, and what you can do about each.'
                        : 'Make an offer opens his club, where you build the bid — coins, a swap, or a loan.'}
                  </small>
                </div>
              )}
              <p className="mk-rules">{rules}</p>
            </aside>
          </div>
        </>
      )}
    </main>
  )
}

const css = `
/* ==========================================================================
   The market, Night, landscape (December 2026). The list on the left
   scrolls inside its card; the card beside it holds the man you tapped, or
   the offer you are making a star, and the rules. Sizes are rem: the root
   size in app/tx.css does the fitting.
   ========================================================================== */
main.mk { height: 100dvh; display: flex; flex-direction: column; gap: .75rem; }
main.mk .txg-head { margin-bottom: 0; flex: none; }
.mk-headtext { min-width: 0; }
.mk-headtext .txg-sub { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mk-win { font-weight: 600; }
.mk-win.open { color: var(--tx-good); }
.mk-win.shut { color: var(--tx-low); }

.mk-notes { flex: none; display: flex; flex-direction: column; gap: .4rem; }
.mk-error, .mk-flash { margin: 0; padding: .55rem .8rem; border-radius: .625rem; font-size: .875rem; background: var(--tx-panel); border-left: 3px solid var(--tx-good); }
.mk-error { border-left-color: var(--tx-danger); background: rgba(225, 29, 72, .14); color: #FECDD3; }

.mk-body {
  flex: 1; min-height: 16rem;
  display: grid; grid-template-columns: minmax(0, 1fr) minmax(16rem, 22.5rem); gap: .75rem;
}

/* --------------------------------------------------------------- list card */
.mk-listcard { display: flex; flex-direction: column; min-height: 0; padding: 0 1rem .75rem; }
.mk-tabbar {
  flex: none; display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between;
  gap: .25rem .75rem; border-bottom: 1px solid var(--tx-rule);
}
.mk-tabs { display: flex; gap: 1.25rem; }
.mk-tab {
  display: flex; align-items: center; gap: .45rem; min-height: 2.75rem; padding: .25rem .125rem 0;
  border: 0; border-bottom: 3px solid transparent; background: transparent;
  color: var(--tx-muted) !important; font: 700 1.0625rem var(--tx-body); cursor: pointer; text-decoration: none;
}
.mk-tab:hover { color: var(--tx-text) !important; }
.mk-tab.on { color: var(--tx-text) !important; border-bottom-color: var(--tx-accent); }
.mk-count { font: 700 .6875rem/1 var(--tx-body); font-style: normal; background: #D6246E; color: #FFFFFF; border-radius: .5rem; padding: .2rem .4rem; }
.mk-half { margin-bottom: .5rem; }
.mk-half > button { min-height: 2.125rem; font-size: .875rem; }
.mk-half i { font-style: normal; opacity: .7; }

.mk-filters { flex: none; display: flex; flex-wrap: wrap; gap: .35rem; padding: .625rem 0 .5rem; }
.mk-chip {
  min-height: 2rem; padding: 0 .8rem; border-radius: 999px; border: 1px solid var(--tx-rule);
  background: transparent; color: var(--tx-muted); font: 600 .8125rem var(--tx-body); cursor: pointer;
}
.mk-chip:hover:not(:disabled) { color: var(--tx-text); }
.mk-chip.on { background: var(--tx-on); border-color: var(--tx-accent); color: var(--tx-text); }
.mk-chip:disabled { opacity: .5; cursor: default; }
.mk-chip .narrow { display: none; }

.mk-scroll { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; margin: 0 -.375rem; padding: 0 .375rem; }
.mk-lede { margin: .75rem .25rem; font-size: .875rem; color: var(--tx-muted); }

.mk-rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .2rem; }
.mk-rows > li {
  display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: .5rem;
  padding: .3rem .4rem; border-radius: .625rem;
}
.mk-rows > li:hover { background: var(--tx-panel2); }
.mk-rows > li.star { background: linear-gradient(90deg, rgba(250, 204, 21, .08), transparent 40%); }
.mk-who {
  display: grid; grid-template-columns: 2.6rem minmax(0, 1fr) auto; align-items: center; gap: .65rem;
  min-height: 2.75rem; padding: 0; border: 0; background: none; color: var(--tx-text);
  text-align: left; font: inherit; cursor: pointer;
}
.mk-who.as-text { cursor: default; }
.mk-pos {
  display: grid; place-items: center; height: 1.875rem; border-radius: .4rem;
  font: 700 .75rem/1 var(--tx-cond); letter-spacing: .03em; background: var(--tx-sunk);
}
.mk-pos.gk { color: var(--tx-coin); }
.mk-pos.def { color: var(--tx-good); }
.mk-pos.mid { color: #5EEAD4; }
.mk-pos.fwd { color: #FB7185; }
.mk-name { display: flex; flex-direction: column; gap: .15rem; min-width: 0; }
.mk-name b { font: 600 .9375rem/1.15 var(--tx-body); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mk-name small { font-size: .8125rem; color: var(--tx-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mk-name small.mk-at { color: #C4B5FD; }
.mk-name small.mk-past { font-size: .75rem; opacity: .85; }
.mk-star { font: 700 .5625rem/1 var(--tx-cond); font-style: normal; letter-spacing: .06em; color: #2A1C04; background: var(--tx-coin); border-radius: .2rem; padding: .1rem .25rem; margin-right: .35rem; vertical-align: .1em; }
.mk-lent { font: 700 .625rem/1 var(--tx-cond); letter-spacing: .04em; color: #04202E; background: #5EEAD4; border-radius: .2rem; padding: .1rem .3rem; }
.mk-rate {
  display: inline-flex; align-items: baseline; justify-content: center; gap: .2rem; min-width: 3rem;
  padding: .4rem .45rem; border-radius: .4rem; background: var(--tx-sunk);
  font: 700 .9375rem/1 var(--tx-body);
}
.mk-rate small { font-size: .6875rem; font-weight: 600; color: var(--tx-muted); }

.mk-star-btn {
  width: 2.25rem; height: 2.25rem; border-radius: .5rem; border: 0; background: transparent;
  color: var(--tx-muted); font-size: 1.15rem; line-height: 1; cursor: pointer;
}
.mk-star-btn:hover:not(:disabled) { background: var(--tx-sunk); color: var(--tx-text); }
.mk-star-btn.on { color: var(--tx-coin); }
.mk-star-btn:disabled { opacity: .4; cursor: default; }

.mk-acts { display: flex; flex-direction: column; gap: .25rem; }
.mk-do {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: .1rem;
  min-width: 6.75rem; min-height: 2.75rem; padding: .25rem .6rem; border-radius: .625rem;
  border: 1px solid var(--tx-rule); background: var(--tx-panel2); color: var(--tx-text) !important;
  font: 700 .875rem/1.1 var(--tx-body); text-align: center; text-decoration: none; cursor: pointer;
}
.mk-do small { font-size: .6875rem; font-weight: 600; color: var(--tx-muted); }
.mk-do:hover:not(:disabled) { background: var(--tx-on); }
.mk-do.go { background: var(--tx-cta); border: 0; }
.mk-do.go small { color: rgba(255, 255, 255, .85); }
.mk-do.bid { border-color: rgba(167, 139, 250, .6); }
.mk-do.loan { border-color: rgba(94, 234, 212, .5); }
.mk-do.loan small { color: #99F6E4; }
.mk-do.waiting { background: var(--tx-sunk); color: var(--tx-muted) !important; cursor: default; font-weight: 600; }
.mk-do.waiting.bid { cursor: pointer; color: #C4B5FD !important; }
.mk-do.nfs { color: var(--tx-low) !important; }
.mk-do:disabled { opacity: .45; cursor: default; }

/* --------------------------------------------------------------- the aside */
.mk-aside { display: flex; flex-direction: column; gap: .75rem; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 1rem 1.125rem; }
.mk-rules { margin: auto 0 0; padding-top: .625rem; border-top: 1px solid var(--tx-rule); font-size: .8125rem; line-height: 1.5; color: var(--tx-muted); }
.mk-empty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: .4rem; text-align: center; padding: 1rem 0; }
.mk-empty svg { width: 2.75rem; height: 2.75rem; fill: none; stroke: var(--tx-accent); stroke-width: 1.5; stroke-linecap: round; opacity: .8; margin-bottom: .25rem; }
.mk-empty p { margin: 0; color: var(--tx-text); font-size: .9375rem; font-weight: 600; }
.mk-empty small { color: var(--tx-muted); font-size: .8125rem; max-width: 15rem; }

.mk-card { display: flex; flex-direction: column; gap: .7rem; }
.mk-chead { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: .7rem; }
.mk-back {
  grid-row: 1; width: 2rem; height: 2rem; border-radius: .5rem; border: 1px solid var(--tx-rule);
  background: var(--tx-panel2); color: var(--tx-muted); cursor: pointer; font-size: 1rem;
}
.mk-back:hover { color: var(--tx-text); }
.mk-big {
  grid-column: 3; grid-row: 1; width: 3.5rem; height: 3.5rem; border-radius: 50%;
  display: grid; place-items: center; font: 700 1.375rem/1 var(--tx-body);
  background: var(--tx-on); box-shadow: inset 0 0 0 3px var(--tx-accent);
}
.mk-big.gk { box-shadow: inset 0 0 0 3px var(--tx-coin); }
.mk-big.def { box-shadow: inset 0 0 0 3px var(--tx-good); }
.mk-big.mid { box-shadow: inset 0 0 0 3px #5EEAD4; }
.mk-big.fwd { box-shadow: inset 0 0 0 3px #FB7185; }
.mk-chead .mk-star-btn { grid-column: 1; grid-row: 1; }
/* the list is always beside this card, so there is nothing to go back to;
   the arrow returns only where the page is one column */
.mk-back { display: none; }
@media (max-width: 720px) { .mk-back { display: block; } .mk-chead .mk-star-btn { grid-row: 2; } }
.mk-cwho { grid-column: 2; grid-row: 1; display: flex; flex-direction: column; gap: .2rem; min-width: 0; }
.mk-cwho b { font: 700 1.5rem/1.05 var(--tx-cond); overflow-wrap: anywhere; }
.mk-cwho small { font-size: .8125rem; color: var(--tx-muted); }
.mk-cwho small.here { color: #C4B5FD; }
.mk-cwho small.free { color: var(--tx-good); }
.mk-blurb { margin: 0; font-size: .875rem; line-height: 1.4; color: var(--tx-muted); }
.mk-tiles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: .35rem; }
.mk-tiles span { display: flex; flex-direction: column; align-items: center; padding: .5rem .25rem; border-radius: .5rem; background: var(--tx-panel2); }
.mk-tiles b { font: 700 1.125rem/1 var(--tx-body); }
.mk-tiles b.hurt { color: #FDA4AF; }
.mk-tiles small { font-size: .6875rem; color: var(--tx-muted); margin-top: .2rem; }
.mk-h3 { margin: .25rem 0 0; font: 700 .8125rem/1 var(--tx-cond); letter-spacing: .08em; text-transform: uppercase; color: var(--tx-muted); }
.mk-none { margin: 0; font-size: .875rem; color: var(--tx-muted); }
.mk-career { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .55rem; }
.mk-career li { display: grid; grid-template-columns: .75rem minmax(0, 1fr); gap: .55rem; align-items: start; }
.mk-career .dot { width: .6rem; height: .6rem; margin-top: .3rem; border-radius: 50%; background: var(--tx-rule); }
.mk-career .dot.now { background: var(--tx-accent); box-shadow: 0 0 0 .2rem rgba(167, 139, 250, .25); }
.mk-spell { display: flex; flex-direction: column; gap: .1rem; }
.mk-spell b { font-weight: 600; font-size: .9375rem; }
.mk-spell small { font-size: .78rem; color: var(--tx-muted); }
.mk-spell small.how { color: #C4B5FD; }
.mk-foot { margin: 0; font-size: .75rem; line-height: 1.45; color: var(--tx-muted); }

.mk-talks { display: flex; flex-direction: column; gap: .6rem; }
.mk-h2 { margin: 0; font: 700 1.5rem/1.05 var(--tx-cond); }
.mk-h2 span { font: 500 .875rem var(--tx-body); color: var(--tx-muted); }
.mk-kind { margin: 0; font-size: .875rem; line-height: 1.4; color: var(--tx-muted); }
.mk-kind b { color: var(--tx-accent); margin-right: .3rem; }
.mk-talks .mk-rules { margin: 0; padding: 0; border: 0; }
.mk-bidrow { display: flex; align-items: center; gap: .6rem; }
.mk-label { font-size: .8125rem; color: var(--tx-muted); white-space: nowrap; }
.mk-bid {
  flex: 1; min-width: 0; min-height: 2.75rem; padding: 0 .75rem; border-radius: .625rem;
  border: 1px solid var(--tx-rule); background: var(--tx-sunk); color: var(--tx-text);
  font: 700 1.125rem var(--tx-body); text-align: center;
}
.mk-bid:focus { outline: 2px solid var(--tx-accent); outline-offset: 1px; }
.mk-talkacts { display: grid; grid-template-columns: 1fr auto; gap: .5rem; }
.mk-reply { margin: 0; padding: .55rem .75rem; border-radius: .625rem; background: var(--tx-on); color: #DDD6FE; font-size: .875rem; line-height: 1.4; }

.mk-alone { max-width: 28rem; margin: 3rem auto; display: flex; flex-direction: column; gap: .5rem; }

/* A phone held sideways: the list card is under 500px wide, so the short
   labels for the position filter. */
@media (max-width: 1000px) {
  .mk-chip .wide { display: none; }
  .mk-chip .narrow { display: inline; }
}

/* A desktop window narrower than a phone held sideways: one column, the
   page scrolling as a whole. */
@media (max-width: 720px) {
  main.mk { height: auto; min-height: 100dvh; }
  .mk-body { grid-template-columns: minmax(0, 1fr); }
  .mk-scroll, .mk-aside { overflow: visible; }
}
`
