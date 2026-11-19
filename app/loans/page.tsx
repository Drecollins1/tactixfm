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
  const { loading: authLoading, signedIn, manager } = useManager({ requireAuth: true })
  const loans = useLoans(!authLoading && signedIn)
  const [openClub, setOpenClub] = useState<LoanClub | null>(null)
  const [squad, setSquad] = useState<LoanPlayer[] | null>(null)

  const open = useCallback(async (club: LoanClub | null) => {
    setOpenClub(club)
    setSquad(null)
    if (club) setSquad(await loans.squadOf(club.id))
  }, [loans])

  return (
    <main className="ln-page">
      <style>{loanCss}</style>
      <p className="ln-back"><a href="/market">&larr; Back to the market</a></p>
      <h1 className="ln-title">Loans</h1>
      <p className="ln-lede">
        Borrow a player from any club, in any league or any tier, until the end
        of the season. You have {fmt(manager?.coins ?? 0)} coins. Two in and
        two out at a time, and one agreement with each club a season.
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
          onAct={(id, action) => void loans.act(id, action)}
        />
      )}
    </main>
  )
}
