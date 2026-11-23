'use client'

/**
 * Tactix FM — loans  (/loans)
 *
 * The session and the shell. Everything you can see is in
 * components/LoanBoard, and the loading and the four actions are in
 * lib/useLoans, so the same markup can be shown with controlled fixtures at
 * /dev/loans rather than by agreeing a real loan with a real manager. That is
 * the shape /offers already uses.
 *
 * The wrapper is `ln-page`, not the house `ce-page`: app/globals.css caps
 * `body > main.ce-page` at 30rem above 700px, and that cap is on the parent,
 * so it would beat this page's own max-width. Dashboard, Squad, Market and
 * Offers each escape the panel the same way.
 */

import { useCallback, useState } from 'react'
import LoanBoard, { loanCss } from '../../components/LoanBoard'
import { useLoans, type LoanClub, type LoanPlayer } from '../../lib/useLoans'
import { useManager } from '../../lib/useManager'

const fmt = (n: number) => n.toLocaleString('en-GB')

export default function LoansPage() {
  const { loading: authLoading, signedIn, manager, refresh } = useManager({ requireAuth: true })
  const loans = useLoans(!authLoading && signedIn)
  const [openClub, setOpenClub] = useState<LoanClub | null>(null)
  const [squad, setSquad] = useState<LoanPlayer[] | null>(null)

  const open = useCallback(async (club: LoanClub | null) => {
    setOpenClub(club)
    setSquad(null)
    if (club) setSquad(await loans.squadOf(club.id))
  }, [loans])

  /**
   * THE BALANCE IS RE-READ AFTER AN ACTION, because a fee moves coins and
   * this page prints the total twice -- in the lede and in the sheet, where
   * it sits directly above the box a manager types the next fee into.
   *
   * useLoans.load() refreshes the loans; it has no reason to know about the
   * manager. So accepting a 25,000-coin request reloaded the lists and left
   * "You have 200,000 coins" on screen next to a balance that was really
   * 225,000 -- seen on the bench, signed in, after accepting through this
   * screen. In the other direction it is worse than untidy: a manager who
   * has just paid a fee would be told he can afford one he cannot.
   */
  const act = useCallback(async (
    id: string, action: 'accept' | 'refuse' | 'withdraw' | 'return',
  ) => {
    await loans.act(id, action)
    await refresh()
    /**
     * And the open club's list, for the same reason onAsk reloads it: it
     * carries "you have asked for him" per man. Taking a request back from
     * the list above left that line on the card below, so the sheet said he
     * was already asked for when he was not.
     */
    if (openClub) setSquad(await loans.squadOf(openClub.id))
  }, [loans, refresh, openClub])

  return (
    <main className="ln-page">
      <style>{loanCss}</style>
      <p className="ln-back"><a href="/market">&larr; Back to the market</a></p>
      <h1 className="ln-title">Loans</h1>
      <p className="ln-lede">
        Borrow a player from any club, in any league or any tier, until the end
        of the season. You have {fmt(manager?.coins ?? 0)} coins. Two in and
        two out at a time, and one agreement with each club a season.{' '}
        {/* 112: and the other direction, which the screen could not say
            before. Offering is done on your own squad screen, where the man
            is, rather than here -- so the lede points at it. */}
        To offer one of yours, open <a href="/squad">your squad</a> and tap{' '}
        <b>Available for loan</b>.
      </p>

      {authLoading || loans.loading ? (
        <p className="ln-lede">Loading.</p>
      ) : (
        <LoanBoard
          coins={Number(manager?.coins ?? 0)}
          returnsAt={loans.returnsAt}
          clubs={loans.clubs}
          here={loans.here}
          away={loans.away}
          made={loans.made}
          received={loans.received}
          past={loans.past}
          listed={loans.listed}
          listedTotal={loans.listedTotal}
          listedMore={loans.listedMore}
          listedBusy={loans.listedBusy}
          listedError={loans.listedError}
          onMoreListed={() => void loans.moreListed()}
          notice={loans.notice}
          busy={loans.busy}
          openClub={openClub}
          squad={squad}
          onOpenClub={(c) => void open(c)}
          onAsk={async (man, fee) => {
            const done = await loans.ask(man.id, fee)
            // the list carries "you have asked for him", so it is reloaded
            // rather than guessed at
            if (done && openClub) setSquad(await loans.squadOf(openClub.id))
          }}
          onAct={(id, action) => void act(id, action)}
        />
      )}
    </main>
  )
}
