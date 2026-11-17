'use client'

/**
 * Tactix FM — Transfer market  (/market)
 *
 * Coins only; no real money. Buy free agents from your tier's pool, sell your
 * own back into it for 70% of their price, and answer the bids other clubs
 * have made for your men.
 *
 * STARS (chat 39) are rated a band above the tier and are what coins are for.
 * A star is not simply bought: you make an OFFER against a price only he
 * knows, somewhere around the figure shown. Three offers a day each.
 *
 * Every price shown comes from the database, which is also what charges it,
 * and `expected` guards against a price changing in between. The window rule
 * lives in transfer_window_open(); this page only shows what the server says.
 *
 * WHAT CHANGED (chat 65-69), and what deliberately did not.
 *
 * Every man now carries a line saying where he came from. The data has sat in
 * `transfers` since 14 September with nothing reading it, so a squad of 26
 * strangers stayed 26 strangers. Offers moved in beside Buy and Sell instead
 * of behind a link, and the screen stopped being a 30rem column adrift in a
 * desktop window.
 *
 * Everything visible is in components/MarketScreen, so the same markup can be
 * shown filled with invented players at /dev/market. This file is the
 * session, the fetching and the two POSTs -- the only things here that can
 * reach the database.
 *
 * NOT CHANGED: buy, sell, the star haggle, the two-tap confirm, the blocks
 * (squad size, two keepers, a man in the eleven cannot be sold), the window,
 * or the prices.
 */

import { Suspense, useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { supabase } from '../../lib/supabase'
import { useManager } from '../../lib/useManager'
import { useOffers } from '../../lib/useOffers'
import MarketScreen from '../../components/MarketScreen'
import type { PoolPlayer, SquadPlayer, Stat, OtherPlayer, ShortlistMan } from '../../components/MarketScreen'
import type { Move } from '../../lib/playerHistory'

const fmt = (n: number) => n.toLocaleString('en-GB')

/**
 * The boundary exists because this route is static and the screen reads
 * ?half and ?pos. Next requires a Suspense boundary above useSearchParams in
 * a prerendered page, or the build fails outright -- it did.
 */
export default function MarketPage() {
  return (
    <Suspense fallback={<main className="mk" />}>
      <Market />
    </Suspense>
  )
}

function Market() {
  const { loading: authLoading, signedIn } = useManager({
    requireAuth: true,
    // a manager names his club and picks his eleven before he plays (chat 40)
    requireSetup: true,
    requireSquad: true,
  })

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const [reply, setReply] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** the league's other squads: null until that half of Buy is opened */
  const [others, setOthers] = useState<OtherPlayer[] | null>(null)
  const [othersLoading, setOthersLoading] = useState(false)
  /** his shortlist (108): the ids come with the market, the list on demand */
  const [shortlist, setShortlist] = useState<ShortlistMan[] | null>(null)
  const [shortlistLoading, setShortlistLoading] = useState(false)

  const [data, setData] = useState({
    clubName: '', tier: '', squadPicked: true, windowOpen: false,
    windowOpensAt: null as string | null, windowClosesAt: null as string | null, coins: 0,
    squadMin: 18, squadMax: 28, offersADay: 3,
    pool: [] as PoolPlayer[], squad: [] as SquadPlayer[],
    history: {} as Record<string, Move[]>, stats: {} as Record<string, Stat>,
    offersMade: {} as Record<string, number>,
    shortlisted: [] as string[],
    shortlistCap: 40,
  })

  const offers = useOffers(!authLoading && signedIn)

  /**
   * A link straight to ?half=clubs -- Back from a club page, a refresh, or
   * a link somebody sent -- must arrive with the other squads already on
   * their way, not waiting for a button nobody is going to press again.
   */
  const wantsOthers = useSearchParams().get('half') === 'clubs'
  /** and the same for a link straight to the shortlist */
  const wantsList = useSearchParams().get('half') === 'list'

  const load = useCallback(async () => {
    const { data: session } = await supabase.auth.getSession()
    const token = session.session?.access_token
    if (!token) return

    try {
      const res = await fetch('/api/market', { headers: { Authorization: `Bearer ${token}` } })
      const body = await res.json()
      if (!body.ok) {
        setError(body.error ?? 'Could not load the market.')
        return
      }
      setData({
        clubName: body.clubName ?? '',
        tier: body.tier ?? '',
        squadPicked: Boolean(body.squadPicked),
        windowOpen: Boolean(body.windowOpen),
        // the two instants the database works out (076)
        windowOpensAt: (body.windowOpensAt as string | null) ?? null,
        windowClosesAt: (body.windowClosesAt as string | null) ?? null,
        coins: Number(body.coins ?? 0),
        squadMin: Number(body.squadMin ?? 18),
        squadMax: Number(body.squadMax ?? 28),
        offersADay: Number(body.offersADay ?? 3),
        pool: (body.pool ?? []) as PoolPlayer[],
        squad: (body.squad ?? []) as SquadPlayer[],
        history: (body.history ?? {}) as Record<string, Move[]>,
        stats: (body.stats ?? {}) as Record<string, Stat>,
        offersMade: (body.offersMade ?? {}) as Record<string, number>,
        shortlisted: (body.shortlisted ?? []) as string[],
        shortlistCap: Number(body.shortlistCap ?? 40),
      })
      setError(null)
    } catch {
      setError('Could not reach the server.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!authLoading && signedIn) void load()
  }, [authLoading, signedIn, load])

  /**
   * Pricing a whole league is nineteen squad_worth calls, and every ordinary
   * GET runs the pool top-ups, which generate players. So this is its own
   * request, made once, the first time he looks.
   */
  const loadOthers = useCallback(async () => {
    setOthersLoading(true)
    try {
      const { data: session } = await supabase.auth.getSession()
      const token = session.session?.access_token
      if (!token) return
      const res = await fetch('/api/market?others=1', { headers: { Authorization: `Bearer ${token}` } })
      const body = await res.json()
      if (!body.ok) {
        setError(body.error ?? 'Could not read the other squads.')
        return
      }
      setOthers((body.others ?? []) as OtherPlayer[])
    } catch {
      setError('Could not reach the server.')
    } finally {
      setOthersLoading(false)
    }
  }, [])

  /**
   * THE SHORTLIST, loaded on its own (108). The ordinary market GET runs the
   * pool top-ups, which generate players; opening a saved list must not.
   */
  const loadShortlist = useCallback(async () => {
    setShortlistLoading(true)
    try {
      const { data: session } = await supabase.auth.getSession()
      const token = session.session?.access_token
      if (!token) return
      const res = await fetch('/api/market?list=1', { headers: { Authorization: `Bearer ${token}` } })
      const body = await res.json()
      if (!body.ok) {
        setError(body.error ?? 'Could not read your shortlist.')
        return
      }
      setShortlist((body.shortlist ?? []) as ShortlistMan[])
    } catch {
      setError('Could not reach the server.')
    } finally {
      setShortlistLoading(false)
    }
  }, [])

  /**
   * ARRIVING STRAIGHT AT A HALF: Back from a club page, a refresh, or a link
   * somebody sent. One effect for both of them, so the shortlist does not add
   * a second copy of the same shape to this file.
   */
  useEffect(() => {
    if (authLoading || !signedIn) return
    if (wantsOthers && others === null) void loadOthers()
    if (wantsList && shortlist === null) void loadShortlist()
  }, [authLoading, signedIn, wantsOthers, others, loadOthers,
      wantsList, shortlist, loadShortlist])



  /**
   * Saving a man, or taking him off. The star is set from what comes BACK,
   * never from what was sent: the cap lives in the database, and a refusal
   * must leave the screen telling the truth.
   */
  async function onShortlist(playerId: string, on: boolean) {
    setBusy(true)
    setError(null)
    setFlash(null)
    try {
      const { data: session } = await supabase.auth.getSession()
      const token = session.session?.access_token
      if (!token) return
      const res = await fetch('/api/market', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: 'shortlist', playerId, on }),
      })
      const body = await res.json()
      if (!body.ok) {
        setError(body.error ?? 'Could not change your shortlist.')
        return
      }
      setData((d) => ({
        ...d,
        shortlisted: on
          ? Array.from(new Set([...d.shortlisted, playerId]))
          : d.shortlisted.filter((id) => id !== playerId),
      }))
      // the list itself is only re-read when he is looking at it
      if (shortlist !== null) await loadShortlist()
    } catch {
      setError('Could not reach the server.')
    } finally {
      setBusy(false)
    }
  }

  async function onDeal(action: 'buy' | 'sell', id: string, expected: number, name: string) {
    setBusy(true)
    setError(null)
    setFlash(null)
    try {
      const { data: session } = await supabase.auth.getSession()
      const token = session.session?.access_token
      if (!token) {
        setError('Your session has expired. Sign in again.')
        return
      }
      const res = await fetch('/api/market', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action, playerId: id, expected }),
      })
      const body = await res.json()
      if (!body.ok) {
        setError(body.error ?? 'That did not work.')
        return
      }
      setFlash(
        action === 'buy'
          ? `${name} is yours.`
          : `${name} sold${expected > 0 ? ` for ${fmt(expected)}` : ''}.`,
      )
      await load()
    } catch {
      setError('Could not reach the server.')
    } finally {
      setBusy(false)
    }
  }

  /** returns true when he agreed, so the haggle can close itself */
  async function onOffer(playerId: string, amount: number): Promise<boolean> {
    setBusy(true)
    setReply(null)
    try {
      const { data: session } = await supabase.auth.getSession()
      const token = session.session?.access_token
      if (!token) return false
      const res = await fetch('/api/market', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: 'offer', playerId, expected: amount }),
      })
      const body = await res.json()
      if (!body.ok) {
        setReply(body.error ?? 'That did not work.')
        return false
      }
      if (body.result?.signed) {
        const who = data.pool.find((p) => p.id === playerId)?.name ?? 'He'
        setFlash(`${who} has agreed. He is yours for ${fmt(amount)}.`)
        await load()
        return true
      }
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
      await load()
      return false
    } catch {
      setReply('Could not reach the server. Check your connection.')
      return false
    } finally {
      setBusy(false)
    }
  }

  return (
    <MarketScreen
      {...data}
      offers={offers}
      loading={authLoading || loading}
      error={error}
      flash={flash}
      reply={reply}
      busy={busy}
      onDeal={onDeal}
      onOffer={onOffer}
      onClearReply={() => setReply(null)}
      others={others}
      othersLoading={othersLoading}
      onLoadOthers={() => void loadOthers()}
      shortlist={shortlist}
      shortlistLoading={shortlistLoading}
      onLoadShortlist={() => void loadShortlist()}
      onShortlist={onShortlist}
    />
  )
}
