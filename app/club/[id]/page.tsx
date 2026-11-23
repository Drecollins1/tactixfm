'use client'

/**
 * Tactix FM — another club's squad  (/club/[id])
 *
 * WHY (chat 42, Ola): "managers should be able to approach another team to buy
 * players". Any club in the game can be opened from the league table, and
 * every man in it can be bid for.
 *
 * What he is worth is shown on purpose (Ola's decision): a manager should know
 * what a sensible bid looks like. What the club will actually take is another
 * matter -- a computer club wants 110% of it, and a human can ask whatever he
 * likes.
 *
 * The rules are the database's, not this page's: make_offer refuses a shut
 * window, a squad already down to 18, a second keeper, a club with a match in
 * play, and a second bid for the same man.
 */

import { useCallback, useEffect, useState } from 'react'
import { useParams, useSearchParams } from 'next/navigation'
import { supabase } from '../../../lib/supabase'
import { useManager } from '../../../lib/useManager'
import { whenBack } from '../../../components/LoanBoard'
import OfferChoice from '../../../components/OfferChoice'
import { installDevMock } from '../../../lib/devMock'

/** one man as the loans route describes him (111) */
interface LoanMan {
  id: string
  cap: number
  min: number
  away: boolean
  no_fee: boolean | null
  not_for_sale: boolean | null
  squad_role: string | null
  asked: unknown | null
  /** 112: his own manager has offered him for loan */
  loan_listed?: boolean | null
}

interface Man {
  id: string
  name: string
  age: number
  position: string
  overall_rating: number
  potential_rating: number | null
  profile: string | null
  squad_role: string | null
  injured_for: number | null
  no_fee: boolean | null
  /** his manager says he cannot be bought at any price (108) */
  not_for_sale?: boolean | null
  worth: number | null
  offer: { fee: number; status: string; counter_fee: number | null } | null
}

const fmt = (n: number) => n.toLocaleString('en-GB')

export default function OtherClubPage() {
  const params = useParams<{ id: string }>()
  /**
   * ?player=<id> opens the composer for that man as the page loads (chat 73).
   *
   * The market's new "At other clubs" half is where he is found; this page is
   * where an offer is actually built, because it already has the swap picker
   * and the balance. A second composer in the market would be a second thing
   * to keep in step, so the row links here and the composer opens itself.
   *
   * By id, never by name. The generator repeats surnames heavily -- three
   * C. Asantes and four K. Adeyemis are in the game today -- so a name would
   * open the wrong man's negotiation.
   */
  const query = useSearchParams()
  const wanted = query.get('player')
  /**
   * ?ask=loan OPENS THE LOAN SIDE STRAIGHT AWAY (112).
   *
   * The market's "Request loan" link sets it, for a man whose own manager has
   * offered him: he has already said which of the two he wants, so asking
   * him again is a tap for nothing.
   *
   * IT IS A SHORTCUT AND NOT A SECOND FLOW. Same page, same OfferChoice, same
   * terms loaded from /api/loans and the same propose_loan at the end -- the
   * only difference is which side of the chooser is showing when it opens.
   * And it decides nothing: if the loan is not allowed, the panel says why,
   * exactly as it does when the Loan button is tapped by hand.
   */
  const askLoanFirst = query.get('ask') === 'loan'

  /**
   * WHERE HE CAME FROM (chat 76).
   *
   * The link at the top of this page has always gone to the league table,
   * which is where this page used to be reachable from. Arriving from the
   * market's "At other clubs" list, that is the wrong way home: it loses the
   * half he was browsing and the filter he had set.
   *
   * So the market puts its own query in `from` and this rebuilds the way
   * back. REBUILDS, not follows: only `half` and `pos` are taken, and the
   * destination is always /market. A query parameter that could be turned
   * into any address is an open door, and there is no reason to leave one
   * for the sake of a back link.
   */
  const backToMarket = (() => {
    const from = query.get('from')
    if (from === null) return null
    const q = new URLSearchParams()
    try {
      const given = new URLSearchParams(from)
      if (given.get('half') === 'clubs') q.set('half', 'clubs')
      const pos = String(given.get('pos') ?? '').toUpperCase()
      if (/^[A-Z]{2,3}$/.test(pos) && pos !== 'ALL') q.set('pos', pos)
      /* 112: and the offered-for-loan filter, which is the third one the
         market keeps in its query. Taken the same way as the other two --
         one exact value and nothing else, never copied through -- because
         this parameter must not be a way to point the back link anywhere. */
      if (given.get('loan') === '1') q.set('loan', '1')
    } catch { /* a malformed from is simply ignored */ }
    const s = q.toString()
    return s ? `/market?${s}` : '/market'
  })()
  const clubId = String(params?.id ?? '')
  const { loading: authLoading, signedIn, manager } = useManager({ requireAuth: true })

  const [loading, setLoading] = useState(true)
  const [club, setClub] = useState<{ name: string; tier: string | null; human: boolean } | null>(null)
  const [players, setPlayers] = useState<Man[]>([])
  /** my own squad, so a man can go the other way in the deal (chat 42) */
  const [ownSquad, setOwnSquad] = useState<Man[]>([])
  const [swap, setSwap] = useState<Man | null>(null)
  const [pickingSwap, setPickingSwap] = useState(false)
  const [mineClub, setMineClub] = useState(false)
  const [picked, setPicked] = useState<Man | null>(null)
  const [fee, setFee] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  /**
   * BUY OR LOAN (111, Ola). "Make an offer" used to mean one thing, and the
   * only way to borrow was to find the man again on the Loans tab. Tapping
   * it now asks which, and Buy is the flow that was always here, untouched.
   *
   * The loan side calls /api/loans -- the SAME route and therefore the same
   * propose_loan the Loans tab uses. Nothing about a loan is decided on this
   * page; it only asks, and shows what the database says.
   */
  /**
   * Scripted answers, on localhost and only when a tab has asked for them --
   * see lib/devMock.ts. In a useState initialiser because that runs during
   * the FIRST RENDER, before any effect on this page or in useManager, which
   * is the only moment early enough to be in front of their fetches.
   * It returns on any other host, so there is nothing of it on the live site.
   */
  useState(() => { installDevMock(); return null })

  const [mode, setMode] = useState<'choose' | 'buy' | 'loan'>('choose')
  const [loanFee, setLoanFee] = useState('0')
  const [loanSaid, setLoanSaid] = useState<string | null>(null)
  /** where to look when the answer is unknown; null when there is nothing to check */
  const [loanSaidHref, setLoanSaidHref] = useState<string | null>(null)
  const [loanInfo, setLoanInfo] = useState<Map<string, LoanMan> | null>(null)
  const [returnsAt, setReturnsAt] = useState<string | null>(null)
  const [loanLoad, setLoanLoad] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle')
  /** whether the club being looked at is managed, from the loans route */
  const [loanClubHuman, setLoanClubHuman] = useState<boolean | null>(null)

  const loadLoanInfo = useCallback(async () => {
    setLoanLoad('loading')
    try {
      const { data } = await supabase.auth.getSession()
      const t = data.session?.access_token
      if (!t) { setLoanLoad('failed'); return }
      const res = await fetch(`/api/loans?club=${clubId}`, {
        headers: { authorization: `Bearer ${t}` },
      })
      const j = await res.json()
      if (!j?.ok) { setLoanLoad('failed'); return }
      const m = new Map<string, LoanMan>()
      for (const x of (j.players ?? []) as LoanMan[]) m.set(String(x.id), x)
      setLoanInfo(m)
      setReturnsAt(j.returnsAt ?? null)
      setLoanClubHuman(j.club?.human ?? null)
      setLoanLoad('ready')
      /**
       * 112: AND FILL THE FEE BOX, when the market sent us straight to the
       * loan side. Tapping Loan by hand does this in the chooser, from the
       * terms it already has; arriving with ?ask=loan there were none yet,
       * so it is done here, at the one moment they exist.
       *
       * A computer club's floor rather than nothing, because it answers at
       * once and will not haggle -- the same decision the chooser makes, and
       * loan_min_fee is the figure decide_loan_ai measures against.
       */
      if (askLoanFirst && wanted) {
        const him = m.get(String(wanted))
        setLoanFee(String(him && j.club?.human === false && !him.no_fee ? him.min : 0))
      }
    } catch {
      setLoanLoad('failed')
    }
  }, [clubId, askLoanFirst, wanted])
  const load = useCallback(async () => {
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) return
      const res = await fetch(`/api/offers?club=${clubId}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      const body = await res.json()
      if (!body.ok) {
        setNotice(body.error ?? 'Could not load that club.')
        return
      }
      setClub({ name: body.club.name, tier: body.club.tier, human: body.club.human })
      setMineClub(Boolean(body.mine))
      const men = (body.players ?? []) as Man[]
      setPlayers(men)
      setOwnSquad((body.ownSquad ?? []) as Man[])

      /**
       * Open the chooser for the man the market sent us to.
       *
       * 111: THE TERMS ARE FETCHED HERE TOO. They used to be fetched only
       * when the button was tapped, so arriving from the market -- which is
       * the whole point of `?player=` -- opened the panel with no cap, no
       * floor and no return date, and the Loan side had nothing to show.
       *
       * And the gate is `not_for_sale` alone now. `no_fee` and an existing
       * bid stop a PURCHASE, not a loan, and skipping the open for them left
       * a borrowable man with no way in from this screen.
       */
      if (wanted) {
        const him = men.find((m) => m.id === wanted)
        if (him && !him.not_for_sale) {
          setPicked(him)
          /* 112: and on the Loan side at once when the link said so. The
             fee box is filled in by loadLoanInfo, which is the only thing
             that knows a computer club's floor. */
          setMode(askLoanFirst ? 'loan' : 'choose')
          setLoanSaid(null); setLoanSaidHref(null)
          setFee(him.worth ? String(Math.round(him.worth * 1.1)) : '')
          void loadLoanInfo()
        }
      }
    } catch {
      setNotice('Could not reach the server.')
    } finally {
      setLoading(false)
    }
  }, [clubId, wanted, askLoanFirst, loadLoanInfo])

  useEffect(() => {
    if (!authLoading && signedIn) void load()
  }, [authLoading, signedIn, load])

  /**
   * Why he cannot be borrowed, in the order propose_loan decides it.
   *
   * `undefined` means NOT KNOWN YET, which is a different thing from "he can
   * be": until the terms are loaded nothing is offered and nothing is
   * submitted. A page that guessed here would be guessing about a payment.
   */
  function loanBlock(id: string): string | null | undefined {
    const info = loanInfo?.get(id)
    if (!info) return undefined
    if (info.away) return 'He is already out on loan.'
    if (info.not_for_sale) return 'His club have marked him not for sale.'
    if (info.squad_role === 'Starting XI') return 'He is in their starting eleven.'
    if (info.asked) return 'You have already asked for him.'
    return null
  }

  /**
   * BUY AND LOAN ARE DIFFERENT QUESTIONS (111, Ola).
   *
   * A man under a resale hold (`no_fee`) has no price, so no purchase to make
   * the market -- and a man you already have a bid in for cannot be bid for
   * twice. Neither of those says anything about borrowing him, and the first
   * version of this hid the whole chooser for both, so a graduate who could
   * be borrowed for nothing had no way to be asked for from this screen at
   * all. Each limit now applies to its own button.
   */
  const canBuy = (p: Man) => !p.not_for_sale && !p.no_fee && !p.offer
  const canLoan = (p: Man) => !p.not_for_sale && loanBlock(p.id) === null

  async function askLoan() {
    if (!picked) return
    setBusy(true)
    setLoanSaid(null); setLoanSaidHref(null)
    try {
      const { data } = await supabase.auth.getSession()
      const t = data.session?.access_token
      const res = await fetch('/api/loans', {
        method: 'POST',
        headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          playerId: picked.id,
          fee: Math.max(0, Math.round(Number(loanFee) || 0)),
        }),
      })
      const j = await res.json()
      if (!j?.ok) { setLoanSaid(String(j?.error ?? 'That did not work.')); return }
      const r = (j.result ?? {}) as { status?: string; why?: string }
      /* a computer club answers at once; a manager has 24 hours */
      setLoanSaid(
        r.status === 'accepted' ? 'Agreed. He is yours until the season ends.'
          : r.status === 'refused' ? (r.why ?? 'They said no.')
          : r.why ?? 'Asked. They have 24 hours to answer.')
      await loadLoanInfo()
    } catch {
      /**
       * A SUBMISSION THAT CANNOT LEAVE THE PHONE MUST STILL SAY SO. There
       * was no catch here: a fetch that rejects -- no signal, the server
       * gone -- threw out of this function, the button went back to "Ask for
       * him" and NOTHING appeared. A manager would tap it again, and again,
       * with no way to tell whether the first one had gone through.
       *
       * Found by the dev mock the moment it started failing closed on an
       * unscripted write: the request was refused, which is exactly what a
       * dead connection looks like from in here, and the screen said
       * nothing at all.
       */
      /**
       * WE DO NOT KNOW WHAT HAPPENED, AND THE WORDS MUST NOT PRETEND WE DO.
       *
       * The first version of this said "That did not reach them", which is a
       * claim nothing here can support: a rejected fetch covers a request
       * that never arrived AND one the server accepted whose reply was lost
       * on the way back. In the second case the loan is agreed, the fee is
       * paid and the player has moved -- and a manager told it failed would
       * ask again, which is how one pair-per-season gets used up on a loan
       * he already has.
       *
       * So: say it is unknown, send him where the truth is, and resubmit
       * NOTHING automatically. Ola's wording, 23 Nov.
       */
      setLoanSaid('We couldn’t confirm the result. Check your Loans before trying again.')
      setLoanSaidHref('/loans')
    } finally {
      setBusy(false)
    }
  }

  async function offer() {
    if (!picked) return
    const amount = Math.round(Number(fee))
    // With a man in the deal the balance may be nothing, or less than nothing
    // when he is worth more than the player wanted (chat 42).
    if (!Number.isFinite(amount) || (!swap && amount < 1)) {
      setNotice(swap ? 'Name a balance, even if it is 0.' : 'Offer a real amount.')
      return
    }
    setBusy(true)
    setNotice(null)
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) return
      const res = await fetch('/api/offers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ playerId: picked.id, fee: amount, swapPlayerId: swap?.id ?? null }),
      })
      const body = await res.json()
      if (!body.ok) {
        setNotice(body.error ?? 'That did not work.')
        return
      }
      const result = body.result ?? {}
      setNotice(
        result.status === 'accepted'
          ? `${picked.name} is yours for ${fmt(amount)}.`
          : result.status === 'countered'
            ? `They want ${fmt(Number(result.counter))}. It is on your offers list.`
            : result.status === 'rejected'
              ? 'They said no.'
              : `Offer sent to ${club?.name}. They have 24 hours.`,
      )
      setPicked(null)
      setFee('')
      setSwap(null)
      setPickingSwap(false)
      await load()
    } catch {
      setNotice('Could not reach the server.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="ce-page">
      <style>{css}</style>
      <div className="ce-frame">
        <p className="ce-top">
          {backToMarket
            ? <a href={backToMarket}>&larr; Back to the market</a>
            : <a href="/table">&larr; Back to the table</a>}
        </p>

        {loading ? (
          <p className="ce-lede">Loading.</p>
        ) : !club ? (
          <p className="ce-lede">{notice ?? 'No such club.'}</p>
        ) : (
          <>
            <p className="ce-league">{club.tier ?? ''}</p>
            <h1 className="ce-title">{club.name}</h1>
            <p className="ce-lede">
              {mineClub
                ? 'This is your own club.'
                : club.human
                  ? 'Managed by a real manager. An offer goes to him and he has 24 hours to answer.'
                  : 'A computer club. It answers an offer at once.'}
            </p>

            {notice && <p className="ce-said">{notice}</p>}

            <ul className="ce-squad">
              {players.map((p) => {
                const open = picked?.id === p.id
                return (
                  <li key={p.id} className={open ? 'open' : undefined}>
                    <div className="ce-row">
                      <span className="ce-pos">{p.position}</span>
                      <span className="ce-name">
                        {p.name}
                        <small>
                          {p.profile ? `${p.profile} · ` : ''}
                          {p.age} yrs · {p.squad_role ?? 'Reserve'}
                          {(p.injured_for ?? 0) > 0 ? ' · injured' : ''}
                        </small>
                      </span>
                      <span className="ce-rate">
                        {p.overall_rating}
                        <small>{p.potential_rating ?? ''}</small>
                      </span>
                    </div>

                    {!mineClub && (
                      <div className="ce-deal">
                        <span className="ce-worth">
                          {p.no_fee
                            ? 'Free agent'
                            : p.worth === null
                              ? ''
                              : `Worth ${fmt(p.worth)}`}
                        </span>
                        {/*
                          NOT FOR SALE (108). The words replace the button
                          rather than greying it, because there is nothing to
                          try: make_offer refuses him in the database, and a
                          disabled control that might work on a second tap
                          would be a worse lie than no control at all.
                        */}
                        {/**
                          * 111: a standing bid is still SHOWN, but it no
                          * longer replaces the way in -- it stops another
                          * bid, not a loan.
                          */}
                        {p.offer && (
                          <span className="ce-bid">
                            {p.offer.status === 'countered'
                              ? `They want ${fmt(Number(p.offer.counter_fee))}`
                              : `You bid ${fmt(p.offer.fee)}`}
                          </span>
                        )}
                        {p.not_for_sale ? (
                          <span className="ce-bid nfs">Not for sale</span>
                        ) : (
                          <button
                            className="ce-pill"
                            onClick={() => {
                              setPicked(open ? null : p)
                              setFee(p.worth ? String(Math.round(p.worth * 1.1)) : '')
                              setNotice(null)
                              setMode('choose')
                              setLoanSaid(null); setLoanSaidHref(null)
                              if (loanLoad !== 'ready') void loadLoanInfo()
                            }}
                          >
                            {open ? 'Cancel' : 'Make an offer'}
                          </button>
                        )}
                      </div>
                    )}

                    {/**
                      * THE TWO CHOICES (111). Buy is the flow that was
                      * always here. Loan asks the same propose_loan the
                      * Loans tab asks, through the same route.
                      *
                      * The chooser and the loan panel live in
                      * components/OfferChoice.tsx so that /dev/offer can
                      * render the real thing rather than a copy of it.
                      */}
                    {open && (
                      <OfferChoice
                        name={p.name}
                        noFee={Boolean(p.no_fee)}
                        hasBid={Boolean(p.offer)}
                        terms={loanInfo?.get(p.id) ?? null}
                        load={loanLoad}
                        clubHuman={loanClubHuman}
                        back={whenBack(returnsAt)}
                        coins={Number(manager?.coins ?? 0)}
                        busy={busy}
                        mode={mode}
                        fee={loanFee}
                        said={loanSaid}
                        saidHref={loanSaidHref}
                        onMode={setMode}
                        onFee={setLoanFee}
                        onAsk={() => void askLoan()}
                        onRetry={() => void loadLoanInfo()}
                      />
                    )}

                    {open && mode === 'buy' && (
                      <div className="ce-form">
                        <label htmlFor="fee">{swap ? 'Balance in coins' : 'Your offer'}</label>
                        <input
                          id="fee"
                          inputMode="numeric"
                          value={fee}
                          onChange={(e) =>
                            setFee(
                              swap
                                ? e.target.value.replace(/[^0-9-]/g, '')
                                : e.target.value.replace(/[^0-9]/g, ''),
                            )
                          }
                        />
                        <button className="ce-go" onClick={() => void offer()} disabled={busy}>
                          {busy ? 'Sending' : 'Send'}
                        </button>
                        <small>
                          You have {fmt(manager?.coins ?? 0)} coins.
                        </small>

                        {/*
                          A MAN THE OTHER WAY (chat 42, Ola). The balance is
                          what is left over once the two are set against each
                          other, and it may be negative -- if yours is worth
                          more, they pay you the difference.
                        */}
                        <div className="ce-swap">
                          {swap ? (
                            <p className="ce-swapline">
                              Plus <b>{swap.name}</b> ({swap.position} {swap.overall_rating}
                              {swap.worth ? `, worth ${fmt(swap.worth)}` : ''}).{' '}
                              <button
                                className="ce-plainbtn"
                                onClick={() => {
                                  setSwap(null)
                                  setFee(p.worth ? String(Math.round(p.worth * 1.1)) : '')
                                }}
                              >
                                Take him out
                              </button>
                            </p>
                          ) : (
                            <button
                              className="ce-plainbtn"
                              onClick={() => setPickingSwap(!pickingSwap)}
                            >
                              {pickingSwap ? 'Never mind' : 'Add one of your players'}
                            </button>
                          )}

                          {pickingSwap && !swap && (
                            <ul className="ce-swaplist">
                              {ownSquad.map((m) => (
                                <li key={m.id}>
                                  <button
                                    className="ce-swappick"
                                    onClick={() => {
                                      setSwap(m)
                                      setPickingSwap(false)
                                      // what is left once the two are set
                                      // against each other, their man at the
                                      // 110% a computer club asks
                                      const want = p.worth ? Math.round(p.worth * 1.1) : 0
                                      setFee(String(want - (m.worth ?? 0)))
                                    }}
                                  >
                                    <span className="ce-pos">{m.position}</span>
                                    <span className="ce-name">
                                      {m.name}
                                      <small>{m.squad_role ?? 'Reserve'}</small>
                                    </span>
                                    <span className="ce-rate">{m.overall_rating}</span>
                                    <span className="ce-swapworth">
                                      {m.worth ? fmt(m.worth) : ''}
                                    </span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}

                          {swap && (
                            <small className="ce-balance">
                              {Number(fee) > 0
                                ? `You pay ${fmt(Math.abs(Number(fee) || 0))} on top of him.`
                                : Number(fee) < 0
                                  ? `They pay you ${fmt(Math.abs(Number(fee) || 0))} on top of him.`
                                  : 'A straight swap, nothing either way.'}
                            </small>
                          )}
                        </div>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </div>
    </main>
  )
}

const css = `
/* a man the other way in the deal (chat 42) */
.ce-swap { grid-column: 1 / -1; margin-top: 0.5rem; padding-top: 0.5rem; border-top: 1px solid var(--rule); }
.ce-plainbtn { background: none; border: 0; padding: 0; color: var(--lamp); text-decoration: underline; font: inherit; cursor: pointer; }
.ce-swapline { margin: 0; font-size: 0.82rem; line-height: 1.4; }
.ce-swaplist { list-style: none; margin: 0.5rem 0 0; padding: 0; max-height: 13rem; overflow-y: auto; border: 1px solid var(--rule); border-radius: 8px; }
.ce-swaplist li + li { border-top: 1px solid var(--rule); }
.ce-swappick { display: flex; align-items: center; gap: 0.5rem; width: 100%; padding: 0.45rem 0.6rem; background: none; border: 0; color: inherit; font: inherit; text-align: left; cursor: pointer; min-height: 44px; }
.ce-swappick:hover { background: rgba(255,255,255,0.04); }
.ce-swapworth { margin-left: auto; font-size: 0.75rem; color: var(--muted); }
.ce-balance { display: block; margin-top: 0.45rem; color: var(--muted); }


.ce-page {
  --pitch:#0B1712; --raised:#132019; --rule:#26372D; --cream:#EDE7D9; --muted:#869A8D; --lamp:#E9A13B;
  min-height:100dvh; background:var(--pitch); color:var(--cream);
  font-family:'Barlow', system-ui, sans-serif; display:flex; justify-content:center;
  padding:2rem 1.25rem 3rem;
}
.ce-frame { width:100%; max-width:30rem; }
.ce-top { margin:0 0 1rem; font-size:0.9rem; }
.ce-top a { color:var(--muted); }
.ce-league {
  margin:0 0 0.15rem; font-family:'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight:700; font-size:0.8rem; letter-spacing:0.14em; text-transform:uppercase; color:var(--lamp);
}
.ce-title {
  font-family:'Barlow Semi Condensed', system-ui, sans-serif; font-weight:700;
  font-size:2.2rem; line-height:1; margin:0 0 0.5rem;
}
.ce-lede { font-size:0.92rem; color:var(--muted); margin:0 0 1.25rem; }
.ce-said {
  margin:0 0 1rem; padding:0.6rem 0.75rem; background:var(--raised);
  border-left:2px solid var(--lamp); border-radius:10px; font-size:0.9rem;
}
.ce-squad { list-style:none; margin:0; padding:0; }
.ce-squad li { border-bottom:1px solid #1C2A22; padding:0.6rem 0.25rem; border-radius:12px; }
.ce-squad li.open { background:var(--raised); }
.ce-row { display:flex; align-items:center; gap:0.6rem; }
.ce-pos {
  flex:none; min-width:2.6rem; text-align:center; font-size:0.72rem; padding:0.2rem 0.4rem;
  border-radius:999px; background:var(--raised); border:1px solid var(--rule);
  font-family:'Barlow Semi Condensed', system-ui, sans-serif; font-weight:700;
}
.ce-name {
  flex:1; min-width:0; font-family:'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight:700; font-size:1.05rem; display:flex; flex-direction:column;
}
.ce-name small { font-family:'Barlow', system-ui, sans-serif; font-weight:400; font-size:0.75rem; color:var(--muted); }
.ce-rate {
  flex:none; min-width:2.4rem; text-align:center;
  font-family:'Barlow Semi Condensed', system-ui, sans-serif; font-weight:700; font-size:1.15rem;
  background:var(--raised); border:1px solid var(--rule); border-radius:10px; padding:0.25rem 0.3rem;
}
.ce-rate small { display:block; font-size:0.65rem; color:var(--muted); }
.ce-deal { display:flex; align-items:center; gap:0.6rem; margin-top:0.4rem; padding-left:3.2rem; }
.ce-worth { flex:1; font-size:0.8rem; color:var(--muted); }
.ce-bid.nfs { color: var(--ink-dim, #9aa0a6); font-style: italic; }
.ce-bid { font-size:0.8rem; color:var(--lamp); font-weight:600; }
.ce-pill {
  background:var(--raised); color:var(--cream); border:1px solid var(--rule); border-radius:999px;
  padding:0.35rem 0.8rem; font-family:'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight:600; font-size:0.85rem; cursor:pointer;
}
.ce-form { display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap; margin:0.6rem 0 0.2rem; padding-left:3.2rem; }
.ce-form label { font-size:0.8rem; color:var(--muted); }
.ce-form input {
  flex:1; min-width:6rem; background:var(--pitch); color:var(--cream);
  border:1px solid var(--rule); border-radius:999px; padding:0.4rem 0.7rem;
  font-family:inherit; font-size:1rem;
}
.ce-form small { flex-basis:100%; font-size:0.75rem; color:var(--muted); }
.ce-go {
  background:var(--lamp); color:#14100A; border:0; border-radius:999px; padding:0.4rem 1rem;
  font-family:'Barlow Semi Condensed', system-ui, sans-serif; font-weight:700; font-size:0.95rem; cursor:pointer;
}
.ce-go:disabled { opacity:0.5; }
/* BUY OR LOAN (111). Two equal taps, side by side on a phone -- big enough
   to hit and the same size as each other, because neither is the lesser
   choice. The caption drops below them on its own line, as every other
   caption in this form does. */
.ce-two .ce-go { flex:1 1 0; min-height:44px; }
.ce-form small.ce-said { flex-basis:100%; color:var(--cream); opacity:0.95; }
`
