'use client'

/**
 * Tactix FM — loading and answering loans  (110)
 *
 * The session half of the Loans screen, kept apart from the markup for the
 * same reason lib/useOffers.ts is: components/LoanBoard.tsx can then be shown
 * with controlled fixtures at /dev/loans rather than by agreeing a real loan
 * with a real manager, and there is one copy of each.
 *
 * It decides nothing. propose_loan and answer_loan hold the window, the caps,
 * the fee ceiling, the squad arithmetic, the keeper minimums, the
 * one-agreement-per-pair and whether a match is in play; this reports what
 * they say.
 */

import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'

export interface LoanRow {
  id: string
  player_id: string | null
  owner_club_id: string | null
  borrow_club_id: string | null
  fee: number
  status: string
  player_name: string | null
  owner_club_name: string | null
  borrow_club_name: string | null
  expires_at: string | null
  returned_at: string | null
  /** 111: why a computer club said no, kept on the row */
  decision_note?: string | null
}

export interface LoanClub {
  id: string
  name: string
  tier: string | null
  badge: string | null
  league: string | null
  /**
   * 111. Managed by a person, who has 24 hours to answer, or a computer
   * club, which answers while you wait. The screen says which, because the
   * two are a different thing to do and waiting for one that will never
   * reply is the worst of the two to get wrong.
   */
  human: boolean
}

export interface LoanPlayer {
  id: string
  name: string
  age: number
  position: string
  overall_rating: number
  squad_role: string | null
  injured_for: number | null
  no_fee: boolean | null
  not_for_sale: boolean | null
  owner_club_id: string | null
  /** the most this manager may offer for him, from loan_fee_cap */
  cap: number
  /**
   * 111: the least a COMPUTER club will take, from loan_min_fee -- half the
   * cap, rounded up to 500, never above it. 0 for a no_fee man, who may only
   * ever be borrowed for nothing. Meaningless at a managed club, which makes
   * up its own mind, and the screen only shows it for a computer one.
   */
  min: number
  /** already somebody else's borrowed man */
  away: boolean
  asked: { id: string; fee: number } | null
  /**
   * 112: his manager has advertised him as available for loan. A WILLINGNESS
   * TO BE ASKED and nothing else -- not an acceptance, not a reservation, and
   * not a promise. An unlisted man can still be asked for in exactly the same
   * way, which is why this only ever adds a badge and never takes an action
   * away.
   */
  loan_listed?: boolean | null
}

/**
 * A MAN IN THE SHOP WINDOW (112): advertised, askable right now, and carrying
 * his own club with him.
 *
 * The club travels on the row because the window crosses every league and
 * tier, so there is no one open club to read it from -- and the sheet needs
 * it for the two things it says that differ by club: whose squad he is in,
 * and whether an answer comes in 24 hours or at once.
 */
export interface ListedPlayer extends LoanPlayer {
  clubId: string
  clubName: string
  tier: string | null
  league: string | null
  human: boolean
}

async function token(): Promise<string | undefined> {
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token
}

export function useLoans(ready: boolean) {
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [returnsAt, setReturnsAt] = useState<string | null>(null)
  const [clubId, setClubId] = useState<string | null>(null)
  const [clubs, setClubs] = useState<LoanClub[]>([])
  const [here, setHere] = useState<LoanRow[]>([])
  const [away, setAway] = useState<LoanRow[]>([])
  const [made, setMade] = useState<LoanRow[]>([])
  const [received, setReceived] = useState<LoanRow[]>([])
  /**
   * 111: WHAT CAME OF THE ONES ALREADY ANSWERED. A computer club answers
   * while you wait, so the answer used to exist only in the reply to one
   * request -- gone the moment the tab closed. The route has always returned
   * `past`; nothing read it. Now the screen does.
   */
  const [past, setPast] = useState<LoanRow[]>([])
  /**
   * 112: THE SHOP WINDOW. Men whose own managers have advertised them, from
   * every club in the game, each one askable at the moment the route read
   * him. The route does the deciding -- loan_listing_state -- so a row that
   * is here is a row with a live advert behind it.
   */
  const [listed, setListed] = useState<ListedPlayer[]>([])
  /**
   * HOW MANY THERE ARE IN ALL, and whether another page is waiting.
   *
   * The route sends thirty at a time, counted and paged over the ELIGIBLE
   * rows rather than the flagged ones. The first version read sixty raw
   * adverts and filtered them afterwards, so sixty-one dormant ones placed
   * this morning would have hidden every live one placed last week -- a
   * browse that loses players silently, which nobody can see going wrong.
   */
  const [listedTotal, setListedTotal] = useState(0)
  const [listedMore, setListedMore] = useState(false)
  const [listedBusy, setListedBusy] = useState(false)
  /**
   * WHERE THE LAST PAGE STOPPED -- the exact man, not a page number.
   *
   * An offset means "skip the first thirty there are NOW", and the set
   * moves: somebody on page one withdraws his advert, every row below him
   * shifts up, and the row that was 31st is never returned by page two. A
   * cursor asks for "the rows after this man", so what changes above it
   * cannot cost anybody a row. Null means the end.
   */
  const [listedCursor, setListedCursor] = useState<string | null>(null)
  /**
   * AND WHY THE WINDOW IS NOT THERE, which is not the same as it being
   * empty. The route sends `listedError` rather than an empty list when it
   * could not read one, and the screen prints it where the list would be.
   */
  const [listedError, setListedError] = useState<string | null>(null)

  /**
   * THE WHOLE SCREEN, AND THE FIRST PAGE OF THE WINDOW WITH IT.
   *
   * THREE THINGS CAN GO WRONG AND EACH USED TO GO WRONG SILENTLY.
   *
   *   the fetch is rejected   -- the callback threw, so setLoading(false)
   *     never ran and the screen sat on "Loading." for ever. No message,
   *     no retry, nothing in the markup to say anything had happened.
   *   the body is not JSON    -- res.json() threw, with the same result.
   *   the window failed but   -- the route answers ok:true with the other
   *   the rest arrived           four lists intact and `listedError` set,
   *                              and this then wrote the empty `listed`,
   *                              the zero and the null cursor over adverts
   *                              a manager already had on screen. A fault
   *                              in one list emptied it.
   *
   * SO THE THREE PARTS ARE SEPARATE NOW:
   *
   *   1. the request. Guarded, and `loading` is settled in a `finally`
   *      whatever happens, so the screen is never stuck.
   *   2. the other lists. Written whenever the body is usable, because
   *      their data really did arrive and is worth showing.
   *   3. the window. Replaced -- rows, count and cursor together -- ONLY
   *      on a clean first page. On any failure it is left exactly as it
   *      was and `listedError` carries the reason, so a retry resumes
   *      rather than starting from nothing.
   */
  const load = useCallback(async () => {
    let j: Record<string, unknown> | null = null
    try {
      const t = await token()
      if (!t) { setListedError('You are not signed in.'); return }
      const r = await fetch('/api/loans', { headers: { authorization: `Bearer ${t}` } })
      j = await r.json() as Record<string, unknown>
    } catch {
      /**
       * A rejected fetch or a body that is not JSON. Nothing on screen is
       * touched: what he was reading is still true until something better
       * arrives.
       *
       * AND IT GOES IN THE NOTICE TOO, not only in the window's own error.
       * When the very first load fails there is nothing on the screen at
       * all, and a message hidden behind a chip he has to tap first is a
       * blank page as far as he can tell. The notice sits at the top of
       * the board where he is already looking.
       */
      setNotice('Could not reach the server. Pull down to try again, or tap'
        + ' Available for loan and then Try again.')
      setListedError('Could not reach the server. Try again.')
      return
    } finally {
      setLoading(false)
    }

    if (!j || typeof j !== 'object') {
      setNotice('The loan screen came back in a shape we did not expect.')
      setListedError('The loan screen came back in a shape we did not expect.')
      return
    }
    if (!j.ok) {
      setNotice(String(j.error ?? 'Could not load loans.'))
      setListedError(String(j.error ?? 'Could not load the loan list.'))
      return
    }

    /* ---- 2. the lists whose data arrived, whatever the window did ---- */
    setNotice(null)
    setReturnsAt((j.returnsAt as string | null) ?? null)
    setClubId((j.clubId as string | null) ?? null)
    setClubs((j.clubs as LoanClub[]) ?? [])
    setHere((j.in as LoanRow[]) ?? [])
    setAway((j.out as LoanRow[]) ?? [])
    setMade((j.made as LoanRow[]) ?? [])
    setReceived((j.received as LoanRow[]) ?? [])
    setPast((j.past as LoanRow[]) ?? [])

    /* ---- 3. and the window, only if it really came ---- */
    if (j.listedError) { setListedError(String(j.listedError)); return }
    if (!Array.isArray(j.listed)) {
      setListedError('The loan list came back in a shape we did not expect.')
      return
    }
    /**
     * A CLEAN FIRST PAGE REPLACES THE LOT, cursor included: the rows below
     * it may have moved, and keeping four stale pages under a fresh first
     * one is worse than asking for them again.
     */
    setListed(j.listed as ListedPlayer[])
    setListedTotal(Number(j.listedTotal ?? 0))
    setListedMore(Boolean(j.listedMore))
    setListedCursor((j.listedCursor as string | null) ?? null)
    setListedError(null)
  }, [])

  useEffect(() => { if (ready) void load() }, [ready, load])

  /**
   * THE NEXT PAGE OF THE WINDOW, appended.
   *
   * By page number and not by "everything after the last row I hold": the
   * ordering is `loan_listed_at desc, id`, which is stable, and the route
   * re-counts every time, so a page that comes back short simply ends the
   * list rather than leaving a gap nobody can reach.
   */
  const moreListed = useCallback(async () => {
    /**
     * NO CURSOR MEANS THE FIRST PAGE NEVER ARRIVED, so this is the retry
     * for it rather than nothing. The screen offers one button for both
     * cases -- "Show more" when there is a page below, "Try again" when
     * there is an error -- and it has to do the right thing for each.
     *
     * INSIDE THE BUSY FLAG AND A finally, like the other branch. It used
     * to be a bare `await load(); return` ABOVE the try, so the button
     * never showed it was working and anything load() threw escaped the
     * hook entirely. load() no longer throws, and this no longer trusts
     * that it never will.
     */
    if (!listedCursor) {
      setListedBusy(true)
      try { await load() } finally { setListedBusy(false) }
      return
    }
    setListedBusy(true)
    setListedError(null)
    try {
      const t = await token()
      if (!t) { setListedError('You are not signed in.'); return }
      const r = await fetch(`/api/loans?after=${encodeURIComponent(listedCursor)}`, {
        headers: { authorization: `Bearer ${t}` },
      })
      const j = await r.json().catch(() => null)
      /**
       * EVERY WAY THIS CAN GO WRONG ENDS IN A SENTENCE, and in the rows
       * already on screen staying where they are.
       *
       * A rejected fetch, a body that is not JSON, ok:false, a window the
       * server could not read, a `listed` that is not an array: each of
       * them used to be nothing at all -- the button would stop spinning
       * and the list would not grow, with no reason given and no way to
       * try again. AND THE CURSOR IS NOT MOVED on any of them, so the
       * retry asks for the same page rather than stepping over it.
       */
      if (!j || typeof j !== 'object') {
        setListedError('The loan list would not load. Try again.'); return
      }
      if (!j.ok) {
        setListedError(String(j.error ?? 'The loan list would not load.')); return
      }
      if (j.listedError) { setListedError(String(j.listedError)); return }
      if (!Array.isArray(j.listed)) {
        setListedError('The loan list came back in a shape we did not expect.')
        return
      }
      setListed((was) => {
        /* by id. A cursor cannot repeat a row, but a reload racing a
           "show more" can, and a duplicate key is a broken list. */
        const seen = new Set(was.map((p) => p.id))
        return [...was, ...(j.listed as ListedPlayer[]).filter((p) => !seen.has(p.id))]
      })
      setListedTotal(Number(j.listedTotal ?? 0))
      setListedMore(Boolean(j.listedMore))
      setListedCursor((j.listedCursor as string | null) ?? null)
    } catch {
      setListedError('Could not reach the server. Try again.')
    } finally {
      setListedBusy(false)
    }
  }, [listedCursor, load])

  /** one club's squad, with each man's ceiling. Loaded only when opened. */
  const squadOf = useCallback(async (club: string): Promise<LoanPlayer[]> => {
    const t = await token()
    const r = await fetch(`/api/loans?club=${club}`, {
      headers: { authorization: `Bearer ${t}` },
    })
    const j = await r.json()
    if (!j.ok) { setNotice(j.error); return [] }
    return (j.players ?? []) as LoanPlayer[]
  }, [])

  const send = useCallback(async (body: Record<string, unknown>): Promise<boolean> => {
    setBusy(true)
    try {
      const t = await token()
      const r = await fetch('/api/loans', {
        method: 'POST',
        headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const j = await r.json()
      setNotice(j.ok ? null : j.error)
      await load()
      return Boolean(j.ok)
    } finally {
      setBusy(false)
    }
  }, [load])

  return {
    loading, notice, busy, returnsAt, clubId, clubs,
    listed, listedTotal, listedMore, listedBusy, listedError, moreListed,
    here, away, made, received, past,
    reload: load, squadOf, send,
    ask: (playerId: string, fee: number) => send({ playerId, fee }),
    act: (loanId: string, action: 'accept' | 'refuse' | 'withdraw' | 'return') =>
      send({ loanId, action }),
  }
}
