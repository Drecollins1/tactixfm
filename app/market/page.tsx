'use client'

/**
 * Tactix FM — Transfer market  (/market)
 *
 * Coins only; no real money. Buy free agents from your tier's pool, or sell
 * your own players back into it for 70% of their price.
 *
 * STARS (chat 39) are rated a band above the tier and are what coins are for.
 * A star is not simply bought: you make an OFFER against a price only he
 * knows, somewhere around the figure shown. THREE OFFERS A DAY each, so a
 * manager cannot climb a thousand coins at a time until he says yes -- each
 * bid has to be a judgement.
 *
 * Every price shown comes from the database, which is also what charges it.
 * A purchase or sale needs two taps (the button asks "Sure?") so a mis-tap on
 * a phone does not spend coins.
 *
 * Open Sunday from 09:15, Monday and Tuesday; locked Wednesday to Saturday
 * (Lagos time, chat 41). The rule
 * lives in transfer_window_open() in the database; this page only shows what
 * the server tells it.
 */

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useManager } from '../../lib/useManager'
import { profileByName } from '../../lib/engine/attributes'

interface PoolPlayer {
  id: string
  name: string
  age: number
  position: string
  overall_rating: number
  potential_rating: number
  price: number
  is_star: boolean
  /** what kind of player he is, e.g. "Target Man" (chat 40) */
  profile: string | null
}

interface SquadPlayer {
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

const GROUPS: { key: string; label: string; positions: string[] }[] = [
  { key: 'ALL', label: 'All', positions: [] },
  { key: 'GK', label: 'Keepers', positions: ['GK'] },
  { key: 'DEF', label: 'Defenders', positions: ['CB', 'LB', 'RB', 'LWB', 'RWB'] },
  { key: 'MID', label: 'Midfielders', positions: ['CDM', 'CM', 'CAM', 'LM', 'RM'] },
  { key: 'FWD', label: 'Forwards', positions: ['ST', 'CF', 'LW', 'RW'] },
]

const fmt = (n: number) => n.toLocaleString('en-GB')

/**
 * Which line a position belongs to, for the colour of its chip (chat 42):
 * keepers gold, defenders blue, midfielders green, forwards red. The market is
 * a long list of names, and the colour is how a manager finds his way down it.
 */
const lineOf = (position: string) =>
  GROUPS.find((g) => g.positions.includes(position))?.key.toLowerCase() ?? 'mid'

export default function MarketPage() {
  const { loading: authLoading, signedIn } = useManager({
    requireAuth: true,
    // a manager names his club and picks his eleven before he plays (chat 40)
    requireSetup: true,
    requireSquad: true,
  })

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)

  const [clubName, setClubName] = useState('')
  const [tier, setTier] = useState('')
  const [squadPicked, setSquadPicked] = useState(true)
  const [windowOpen, setWindowOpen] = useState(false)
  const [coins, setCoins] = useState(0)
  const [squadMin, setSquadMin] = useState(18)
  const [squadMax, setSquadMax] = useState(28)
  const [pool, setPool] = useState<PoolPlayer[]>([])
  const [squad, setSquad] = useState<SquadPlayer[]>([])

  const [tab, setTab] = useState<'buy' | 'sell'>('buy')
  const [group, setGroup] = useState('ALL')
  const [confirming, setConfirming] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // haggling over a star
  const [talking, setTalking] = useState<PoolPlayer | null>(null)
  const [bid, setBid] = useState('')
  const [reply, setReply] = useState<string | null>(null)
  const [offersADay, setOffersADay] = useState(3)
  const [offersMade, setOffersMade] = useState<Record<string, number>>({})

  const load = useCallback(async () => {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    if (!token) return

    try {
      const res = await fetch('/api/market', {
        headers: { Authorization: `Bearer ${token}` },
      })
      const body = await res.json()

      if (!body.ok) {
        setError(body.error ?? 'Could not load the market.')
        return
      }

      setClubName(body.clubName)
      setTier(body.tier)
      setSquadPicked(body.squadPicked)
      setWindowOpen(body.windowOpen)
      setCoins(body.coins)
      setSquadMin(body.squadMin)
      setSquadMax(body.squadMax)
      setPool((body.pool ?? []) as PoolPlayer[])
      setOffersADay(body.offersADay ?? 3)
      setOffersMade(body.offersMade ?? {})
      setSquad((body.squad ?? []) as SquadPlayer[])
    } catch {
      setError('Could not reach the server. Check your connection.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!authLoading && signedIn) load()
  }, [authLoading, signedIn, load])

  /** Offer for a star. He accepts, or says how close you were. */
  async function offer() {
    if (!talking) return
    const amount = Math.round(Number(bid))
    if (!Number.isFinite(amount) || amount <= 0) {
      setReply('Type how many coins you are offering.')
      return
    }
    if (amount > coins) {
      setReply('You do not have that many coins.')
      return
    }

    setBusy(true)
    setReply(null)
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) {
        setReply('Your session has expired. Sign in again.')
        return
      }

      const res = await fetch('/api/market', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: 'offer', playerId: talking.id, expected: amount }),
      })
      const body = await res.json()

      if (!body.ok) {
        setReply(body.error ?? 'That did not work.')
      } else if (body.result?.signed) {
        setFlash(`${talking.name} signs for ${fmt(amount)} coins. He starts in your reserves.`)
        setTalking(null)
        setBid('')
      } else {
        const hint = String(body.result?.hint ?? '')
        const left = Number(body.result?.left ?? 0)
        const said =
          hint === 'so close'
            ? 'Turned down, but only just. A little more would do it.'
            : hint === 'not far off'
              ? 'Turned down. He wants noticeably more than that.'
              : 'Turned down flat. That is well short of what he wants.'
        setReply(
          left > 0
            ? `${said} ${left} offer${left === 1 ? '' : 's'} left today.`
            : `${said} He will not talk again today.`,
        )
      }
      await load()
    } catch {
      setReply('Could not reach the server. Check your connection.')
    } finally {
      setBusy(false)
    }
  }

  async function deal(action: 'buy' | 'sell', id: string, expected: number, name: string) {
    // first tap asks, second tap does it
    if (confirming !== id) {
      setConfirming(id)
      setError(null)
      setFlash(null)
      return
    }

    setBusy(true)
    setError(null)
    setFlash(null)
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) {
        setError('Your session has expired. Sign in again.')
        return
      }

      const res = await fetch('/api/market', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action, playerId: id, expected }),
      })
      const body = await res.json()

      if (!body.ok) {
        setError(body.error ?? 'That did not work.')
      } else {
        setFlash(
          action === 'buy'
            ? `Signed ${name} for ${fmt(expected)} coins. He starts in your reserves.`
            : `Sold ${name} for ${fmt(expected)} coins.`,
        )
      }
      await load()
    } catch {
      setError('Could not reach the server. Check your connection.')
    } finally {
      setConfirming(null)
      setBusy(false)
    }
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
    if (coins < p.price) return 'Not enough coins'
    return null
  }

  function sellBlock(p: SquadPlayer): string | null {
    if (!windowOpen) return ''
    if (p.squad_role === 'Starting XI') return 'In Starting XI'
    if (squad.length <= squadMin) return `Need ${squadMin}+ players`
    if (p.position === 'GK' && keepers <= 2) return 'Need 2 keepers'
    return null
  }

  return (
    <main className="ce-page">
      <style>{css}</style>

      <div className="ce-frame">
        <p className="ce-mark">Tactix FM</p>

        {authLoading || loading ? (
          <p className="ce-lede">Loading the market.</p>
        ) : error && pool.length === 0 && squad.length === 0 ? (
          <>
            <h1 className="ce-title">Something is wrong.</h1>
            <p className="ce-lede">{error}</p>
          </>
        ) : (
          <>
            <h1 className="ce-title">Market</h1>
            <p className="ce-lede">
              {clubName} &middot; {tier} &middot; {squad.length} players{' '}
              <span className={windowOpen ? 'ce-window open' : 'ce-window shut'}>
                {windowOpen ? 'Window open' : 'Window closed'}
              </span>
            </p>

            <div className="ce-bank">
              <span>Coins</span>
              <strong>{fmt(coins)}</strong>
            </div>

            {/*
              OFFERS LIVE HERE TOO (chat 44). Same reason as Friendlies on
              the fixtures screen: the inbox announces a bid that has
              arrived, it is not where a manager goes to review his own or
              chase one he has made. This is the transfer screen; the offers
              belong next to it.
            */}
            <a className="ce-elsewhere" href="/offers">
              Offers &mdash; bids you have made and received &rarr;
            </a>

            <p className="ce-note">
              {windowOpen
                ? `Open from Sunday morning until Tuesday night. Squad must stay between ${squadMin} and ${squadMax} players, with at least 2 keepers. Selling returns 70% of a player's price.`
                : 'The window opens again on Sunday at 09:15, after the morning round, and runs until Tuesday night.'}
            </p>

            <div className="ce-tabs">
              <button
                className={tab === 'buy' ? 'ce-tab on' : 'ce-tab'}
                onClick={() => { setTab('buy'); setConfirming(null) }}
              >
                Buy
              </button>
              <button
                className={tab === 'sell' ? 'ce-tab on' : 'ce-tab'}
                onClick={() => { setTab('sell'); setConfirming(null) }}
              >
                Sell
              </button>
            </div>

            <div className="ce-filters">
              {GROUPS.map((g) => (
                <button
                  key={g.key}
                  className={group === g.key ? 'ce-filter on' : 'ce-filter'}
                  onClick={() => { setGroup(g.key); setConfirming(null) }}
                >
                  {g.label}
                </button>
              ))}
            </div>

            {error && (
              <p className="ce-error" role="alert">
                {error}
              </p>
            )}
            {flash && <p className="ce-flash">{flash}</p>}

            {talking && (
              <div className="ce-talks">
                <h2 className="ce-h2">
                  {talking.name} <span>rated {talking.overall_rating}</span>
                </h2>
                {talking.profile && (
                  <p className="ce-kind">
                    <b>{talking.profile}</b>
                    {profileByName(talking.profile) ? (
                      <span>{profileByName(talking.profile)!.blurb}</span>
                    ) : null}
                  </p>
                )}
                <p className="ce-note">
                  He is asking around {fmt(talking.price)}, but he will decide
                  for himself. You have {left(talking.id)} offer
                  {left(talking.id) === 1 ? '' : 's'} left today, so make them
                  count: offer too little and he stays on the market, where
                  another manager may sign him.
                </p>

                <div className="ce-bidrow">
                  <input
                    className="ce-bid"
                    type="number"
                    inputMode="numeric"
                    value={bid}
                    min={0}
                    step={500}
                    onChange={(e) => setBid(e.target.value)}
                    aria-label="Coins offered"
                  />
                  <button
                    className="ce-deal confirm"
                    disabled={busy || left(talking.id) <= 0}
                    onClick={offer}
                  >
                    {busy ? 'Waiting' : left(talking.id) <= 0 ? 'Not today' : 'Offer'}
                  </button>
                </div>

                {reply && <p className="ce-reply">{reply}</p>}

                <button
                  className="ce-filter"
                  onClick={() => {
                    setTalking(null)
                    setReply(null)
                  }}
                >
                  Leave it
                </button>
              </div>
            )}

            {tab === 'buy' ? (
              <ul className="ce-list">
                {pool.filter((p) => inGroup(p.position)).map((p) => {
                  const block = buyBlock(p)
                  const asking = confirming === p.id
                  return (
                    <li key={p.id} className={p.is_star ? 'star' : undefined}>
                      <span className={`ce-pos ${lineOf(p.position)}`}>{p.position}</span>
                      <span className="ce-name">
                        {p.name}
                        {p.is_star && <span className="ce-star">Star</span>}
                        <small>
                          {p.profile ? <b className="ce-profile">{p.profile}</b> : null}
                          {p.age} yrs
                        </small>
                      </span>
                      {/* the number a manager looks at first (chat 42) */}
                      <span className="ce-rate">
                        {p.overall_rating}
                        <small>{p.potential_rating}</small>
                      </span>
                      {p.is_star ? (
                        <button
                          className="ce-deal"
                          disabled={block !== null || busy || left(p.id) <= 0}
                          onClick={() => {
                            setTalking(p)
                            setBid(String(p.price))
                            setReply(null)
                          }}
                        >
                          Make an offer
                          <span className="ce-why">
                            {block ?? (left(p.id) <= 0 ? 'not today' : `asking around ${fmt(p.price)}`)}
                          </span>
                        </button>
                      ) : (
                        <button
                          className={asking ? 'ce-deal confirm' : 'ce-deal'}
                          disabled={block !== null || busy}
                          onClick={() => deal('buy', p.id, p.price, p.name)}
                        >
                          {asking ? 'Sure? Buy' : p.price === 0 ? 'Free' : fmt(p.price)}
                          {block && <span className="ce-why">{block}</span>}
                        </button>
                      )}
                    </li>
                  )
                })}
              </ul>
            ) : (
              <ul className="ce-list">
                {squad.filter((p) => inGroup(p.position)).map((p) => {
                  const block = sellBlock(p)
                  const asking = confirming === p.id
                  return (
                    <li key={p.id}>
                      <span className={`ce-pos ${lineOf(p.position)}`}>{p.position}</span>
                      <span className="ce-name">
                        {p.name}
                        <small>
                          {p.profile ? <b className="ce-profile">{p.profile}</b> : null}
                          {p.age} yrs &middot; {p.squad_role ?? 'Reserve'}
                        </small>
                      </span>
                      <span className="ce-rate">{p.overall_rating}</span>
                      <button
                        className={asking ? 'ce-deal confirm' : 'ce-deal'}
                        disabled={block !== null || busy}
                        onClick={() => deal('sell', p.id, p.value, p.name)}
                      >
                        {asking ? 'Sure? Sell' : p.value === 0 ? 'Release' : `Sell ${fmt(p.value)}`}
                        {block && <span className="ce-why">{block}</span>}
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </main>
  )
}

const css = `
@import url('https://fonts.googleapis.com/css2?family=Barlow:wght@400;500&family=Barlow+Semi+Condensed:wght@500;600;700&display=swap');

.ce-page {
  --pitch:  #0B1712;
  --raised: #132019;
  --rule:   #26372D;
  --cream:  #EDE7D9;
  --muted:  #869A8D;
  --lamp:   #E9A13B;

  min-height: 100dvh;
  background: var(--pitch);
  color: var(--cream);
  font-family: 'Barlow', system-ui, sans-serif;
  display: flex;
  justify-content: center;
  padding: 2rem 1.25rem 3rem;
}

.ce-frame { width: 100%; max-width: 30rem; }

.ce-mark {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  color: var(--muted);
  margin: 0 0 2.5rem;
}

.ce-title {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: clamp(2.2rem, 10vw, 3rem);
  line-height: 1;
  margin: 0 0 0.4rem;
}

/* a standing way through to a related screen (chat 44) */
.ce-elsewhere {
  display: block;
  margin: 0 0 1.25rem;
  padding: 0.7rem 0.85rem;
  border: 1px solid var(--rule);
  border-left: 3px solid var(--lamp);
  border-radius: 0.6rem;
  background: rgba(255, 255, 255, 0.03);
  color: var(--cream);
  text-decoration: none;
  font-size: 0.92rem;
}
.ce-elsewhere:active { background: rgba(233, 161, 59, 0.1); }

.ce-lede { font-size: 0.95rem; color: var(--muted); margin: 0 0 2rem; }

.ce-callout {
  margin: 0 0 1.75rem;
  padding: 0.8rem 0.9rem;
  background: var(--raised);
  border-left: 2px solid var(--lamp);
  font-size: 0.95rem;
  line-height: 1.5;
}

.ce-callout a { color: var(--lamp); }

.ce-tactics { display: flex; gap: 1rem; margin-bottom: 1.25rem; }

.ce-select { flex: 1; display: block; }

.ce-select span {
  display: block;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.9rem;
  color: var(--muted);
  margin-bottom: 0.35rem;
}

.ce-select select {
  width: 100%;
  box-sizing: border-box;
  background: var(--raised);
  color: var(--cream);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0.7rem 0.6rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.1rem;
}

.ce-select select:focus-visible { outline: 2px solid var(--lamp); outline-offset: 2px; }

.ce-go {
  width: 100%;
  margin-bottom: 2.5rem;
  background: var(--lamp);
  color: #14100A;
  border: 0;
  border-radius: 2px;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.1rem;
  padding: 0.85rem 1rem;
  cursor: pointer;
}

.ce-go:disabled { opacity: 0.35; cursor: default; }

.ce-go:focus-visible { outline: 2px solid var(--cream); outline-offset: 3px; }

.ce-error, .ce-flash {
  margin: 0 0 1rem;
  padding: 0.65rem 0.85rem;
  background: var(--raised);
  font-size: 0.95rem;
  line-height: 1.45;
}

.ce-error { border-left: 2px solid #D4674A; }
.ce-flash { border-left: 2px solid #2E7D52; }

.ce-h2 {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.05rem;
  color: var(--muted);
  margin: 0 0 0.5rem;
  padding-bottom: 0.4rem;
  border-bottom: 1px solid var(--rule);
  display: flex;
  justify-content: space-between;
}

.ce-h2 span { color: var(--lamp); }

.ce-list { list-style: none; margin: 0 0 2.25rem; padding: 0; }

.ce-list li {
  display: flex;
  align-items: center;
  gap: 0.85rem;
  padding: 0.6rem 0;
  border-bottom: 1px solid var(--rule);
}

.ce-pos {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.85rem;
  color: var(--muted);
  width: 2.6rem;
  flex: none;
}

.ce-name {
  flex: 1;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.1rem;
  display: flex;
  flex-direction: column;
}

.ce-name small {
  font-family: 'Barlow', system-ui, sans-serif;
  font-weight: 400;
  font-size: 0.8rem;
  color: var(--muted);
}

.ce-rating {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.4rem;
  text-align: right;
  display: flex;
  flex-direction: column;
  line-height: 1;
}

.ce-rating small {
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--muted);
  margin-top: 0.15rem;
}
.ce-bank {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  padding: 0.85rem 0;
  border-top: 1px solid var(--rule);
  border-bottom: 1px solid var(--rule);
  margin-bottom: 1.25rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
}

.ce-bank strong { font-size: 1.6rem; }

.ce-bank span { color: var(--muted); font-weight: 600; }

.ce-window {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.85rem;
  padding: 0.2rem 0.5rem;
  border-radius: 2px;
}

.ce-window.open { background: #2E7D52; color: #fff; }
.ce-window.shut { background: #7A3B2E; color: #fff; }

.ce-tabs { display: flex; gap: 0.5rem; margin: 0 0 1rem; }

.ce-tab {
  flex: 1;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1rem;
  padding: 0.6rem;
  background: transparent;
  color: var(--muted);
  border: 1px solid var(--rule);
  border-radius: 2px;
  cursor: pointer;
}

.ce-tab.on { color: var(--pitch); background: var(--lamp); border-color: var(--lamp); }

.ce-filters { display: flex; flex-wrap: wrap; gap: 0.4rem; margin: 0 0 1rem; }

.ce-filter {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.85rem;
  padding: 0.25rem 0.6rem;
  background: transparent;
  color: var(--muted);
  border: 1px solid var(--rule);
  border-radius: 2px;
  cursor: pointer;
}

.ce-filter.on { color: var(--lamp); border-color: var(--lamp); }

.ce-deal {
  flex: none;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.9rem;
  padding: 0.45rem 0.7rem;
  background: transparent;
  color: var(--lamp);
  border: 1px solid var(--lamp);
  border-radius: 2px;
  cursor: pointer;
  min-width: 6.5rem;
}

.ce-deal:disabled { color: var(--muted); border-color: var(--rule); cursor: default; }

.ce-deal.confirm { background: var(--lamp); color: var(--pitch); }

.ce-why { display: block; font-size: 0.75rem; color: var(--muted); margin-top: 0.15rem; }

.ce-note { font-size: 0.9rem; color: var(--muted); margin: 0 0 1rem; line-height: 1.5; }
.ce-list li.star { background: var(--raised); }

/* what kind of player he is (chat 40) */
.ce-profile {
  color: var(--lamp);
  font-weight: 600;
}
.ce-profile::after { content: ' · '; color: var(--muted); font-weight: 400; }

.ce-kind {
  margin: 0.35rem 0 0.6rem;
  font-size: 0.8rem;
  line-height: 1.35;
  color: var(--muted);
}
.ce-kind b { color: var(--lamp); display: block; }
.ce-kind span { display: block; }

.ce-star {
  display: inline-block;
  /* the name is a flex column, which stretches an inline-block child across
     the whole row -- the Star chip was a full-width orange bar (chat 40) */
  align-self: flex-start;
  margin-left: 0;
  background: var(--lamp);
  color: #14100A;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.68rem;
  padding: 0.05rem 0.35rem;
  border-radius: 2px;
  vertical-align: 0.1em;
}

.ce-talks {
  background: var(--raised);
  border: 1px solid var(--lamp);
  border-radius: 3px;
  padding: 0.85rem;
  margin: 0 0 1.25rem;
}

.ce-bidrow { display: flex; gap: 0.5rem; margin-bottom: 0.6rem; }

.ce-bid {
  flex: 1;
  min-width: 0;
  background: var(--pitch);
  color: var(--cream);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0.6rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.1rem;
}

.ce-reply {
  margin: 0 0 0.6rem;
  padding: 0.5rem 0.6rem;
  border-left: 2px solid var(--lamp);
  font-size: 0.9rem;
  line-height: 1.45;
}

/* ===========================================================================
   POLISH (chat 42)
   The market is the busiest screen of the week and read as a wall of names.
   Position chips in colour, the rating as a badge, prices as pills, rounded
   rows. Colour only -- prices, rules and who is listed are untouched.
=========================================================================== */
.ce-pos {
  width: auto;
  min-width: 2.6rem;
  text-align: center;
  font-size: 0.72rem;
  padding: 0.2rem 0.4rem;
  border-radius: 999px;
  background: var(--raised);
  border: 1px solid var(--rule);
  color: var(--cream);
}
.ce-pos.gk  { background: #3A2B12; border-color: #E9A13B66; color: #E9A13B; }
.ce-pos.def { background: #16283A; border-color: #4A7FB066; color: #7FB3E3; }
.ce-pos.mid { background: #1B3427; border-color: #3E9A6866; color: #6FC79A; }
.ce-pos.fwd { background: #3A1E18; border-color: #D4674A66; color: #E28A70; }

.ce-list li {
  gap: 0.6rem;
  padding: 0.6rem 0.5rem;
  border-bottom: 1px solid #1C2A22;
  border-radius: 12px;
}
.ce-list li.star {
  background: linear-gradient(90deg, #3A2B1233, var(--raised));
  border-bottom-color: #E9A13B33;
}

.ce-rating { font-size: 1.25rem; }

.ce-deal {
  border-radius: 999px;
  padding: 0.45rem 0.85rem;
  min-width: 6.2rem;
}
.ce-deal.confirm { border-radius: 999px; }

.ce-filter { border-radius: 999px; }
.ce-tabs button { border-radius: 999px; }
.ce-bank { border-radius: 14px; }
.ce-star { border-radius: 999px; padding: 0.05rem 0.45rem; }

/* the rating badge: what he is now, and what he could be */
.ce-rate {
  flex: none;
  min-width: 2.5rem;
  text-align: center;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.15rem;
  line-height: 1;
  color: var(--cream);
  background: var(--raised);
  border: 1px solid var(--rule);
  border-radius: 10px;
  padding: 0.3rem 0.35rem;
}

.ce-rate small {
  display: block;
  font-size: 0.68rem;
  font-weight: 600;
  color: var(--muted);
  margin-top: 0.1rem;
}

/* nothing to say under a dead button */
.ce-why:empty { display: none; }
`
