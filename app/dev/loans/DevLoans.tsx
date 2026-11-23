'use client'

/**
 * Tactix FM — the Loans screen with invented data  (/dev/loans)
 *
 * The REAL component, not a copy of its markup: a hand-built lookalike is how
 * a paint-order bug hid once before. Only the data is invented, and none of
 * the buttons do anything -- no handlers are passed.
 *
 * It exists because the Loans screen cannot otherwise be looked at on a phone
 * without two signed-in managers, two clubs with full squads and an open
 * transfer window, and because the states that matter most are the awkward
 * ones: a man who is already on loan, one in his club's eleven, one whose
 * resale hold is still on, a fee at its ceiling, and the sheet itself.
 */

import LoanBoard, { loanCss } from '../../../components/LoanBoard'
import type { LoanClub, ListedPlayer, LoanPlayer, LoanRow } from '../../../lib/useLoans'

/** 22:00 WAT on the next Sunday, so the date on screen is a real one */
function nextSunday(): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + ((7 - d.getUTCDay()) % 7))
  d.setUTCHours(21, 0, 0, 0)
  return d.toISOString()
}

const clubs: LoanClub[] = [
  { id: 'c1', name: 'Lusaka Warriors', tier: 'Elite', badge: null, league: 'Elite League 1', human: true },
  { id: 'c2', name: 'Da Newbreed FC', tier: 'Bronze', badge: null, league: 'Bronze League 1', human: true },
  { id: 'c3', name: 'Flaming F/C', tier: 'Gold', badge: null, league: 'Gold League 1', human: false },
  { id: 'c4', name: 'Jesus is lord', tier: 'Bronze', badge: null, league: 'Bronze League 2', human: false },
]

const row = (o: Partial<LoanRow>): LoanRow => ({
  id: 'l0', player_id: 'p0', owner_club_id: 'c2', borrow_club_id: 'c1',
  fee: 0, status: 'accepted', player_name: 'A Player',
  owner_club_name: 'Da Newbreed FC', borrow_club_name: 'Lusaka Warriors',
  expires_at: null, returned_at: null, ...o,
})

const man = (o: Partial<LoanPlayer>): LoanPlayer => ({
  id: 'p0', name: 'A Player', age: 24, position: 'CM', overall_rating: 68,
  squad_role: 'Reserve', injured_for: 0, no_fee: false, not_for_sale: false,
  owner_club_id: null, cap: 12000, min: 6000, away: false, asked: null, ...o,
})

/**
 * 112: A MAN IN THE SHOP WINDOW. He carries his own club, because the window
 * crosses every league and there is no open club to read it from.
 *
 * Every row here is one the route would have let through -- it asks
 * loan_listing_state and keeps only 'listed' -- so the dormant cases
 * (in the eleven, marked not for sale, two already out) are deliberately
 * NOT in this list. Where those are seen is the owner's own squad screen,
 * which says why nobody can see him.
 */
const up = (o: Partial<ListedPlayer>): ListedPlayer => ({
  ...man({}), loan_listed: true,
  clubId: 'c2', clubName: 'Da Newbreed FC', tier: 'Bronze',
  league: 'Bronze League 1', human: true, ...o,
})

export default function DevLoans() {
  return (
    <main className="ln-page">
      <style>{loanCss}</style>
      <p className="ln-back"><a href="/market">&larr; Back to the market</a></p>
      <h1 className="ln-title">Loans</h1>
      <p className="ln-lede">
        Invented data, for looking at the screen. None of these clubs, players
        or deals are real and none of the buttons do anything.
      </p>
      <LoanBoard
        coins={84500}
        returnsAt={nextSunday()}
        clubs={clubs}
        received={[
          row({ id: 'r1', player_name: 'K. Afolabi', fee: 12000,
                owner_club_name: 'Da Newbreed FC', borrow_club_name: 'Flaming F/C',
                status: 'pending' }),
          row({ id: 'r2', player_name: 'O. Mensah', fee: 0,
                borrow_club_name: 'Jesus is lord', status: 'pending' }),
        ]}
        here={[row({ id: 'h1', player_name: 'C. Toure', fee: 25000,
                     owner_club_name: 'Lusaka Warriors' })]}
        away={[row({ id: 'a1', player_name: 'I. Mokoena', fee: 7500,
                     borrow_club_name: 'Flaming F/C' })]}
        made={[row({ id: 'm1', player_name: 'R. Owusu', fee: 4000,
                     owner_club_name: 'Jesus is lord', status: 'pending' })]}
        openClub={clubs[0]}
        squad={[
          /* 112: and one his manager has offered, so the badge can be seen
             inside a club's squad as well as in the window */
          man({ id: 'p1', name: 'B. Taiwo', position: 'ST', overall_rating: 74,
                cap: 25000, loan_listed: true }),
          man({ id: 'p2', name: 'T. Khumalo', position: 'CB', overall_rating: 71,
                cap: 20000, squad_role: 'Starting XI' }),
          man({ id: 'p3', name: 'G. Afolabi', position: 'LW', overall_rating: 66,
                cap: 12000, no_fee: true }),
          man({ id: 'p4', name: 'C. Eze', position: 'CDM', overall_rating: 69,
                cap: 12000, away: true, owner_club_id: 'c3' }),
          man({ id: 'p5', name: 'O. Asante', position: 'RM', overall_rating: 64,
                cap: 7500, not_for_sale: true }),
          man({ id: 'p6', name: 'K. Dlamini', position: 'CAM', overall_rating: 70,
                cap: 20000, asked: { id: 'x', fee: 2000 } }),
        ]}
      />

      {/**
        * 111: THE LIST ITSELF, which the squad view above hides. This is
        * where computer clubs appear -- the thing the lede has promised
        * since 110 and the screen did not do -- and where an answer that
        * arrived while the tab was shut is found again.
        */}
      <hr className="ln-rule" />
      <p className="ln-lede">
        Below: the same board with no club open, so the list and the answers
        already given can be looked at.
      </p>
      <LoanBoard
        coins={84500}
        returnsAt={nextSunday()}
        clubs={clubs}
        received={[]}
        here={[]}
        away={[]}
        made={[]}
        past={[
          row({ id: 'q1', player_name: 'D. Nkemelu', status: 'refused',
                owner_club_name: 'Flaming F/C',
                decision_note: 'Not for that. We would want 6,000 coins.' }),
          row({ id: 'q2', player_name: 'S. Bello', status: 'refused',
                owner_club_name: 'Jesus is lord',
                decision_note: 'We would have nobody left to cover his position.' }),
          row({ id: 'q3', player_name: 'A. Kone', status: 'returned',
                owner_club_name: 'Lusaka Warriors' }),
          row({ id: 'q4', player_name: 'P. Zulu', status: 'withdrawn',
                owner_club_name: 'Flaming F/C' }),
        ]}
        listed={[
          up({ id: 'w1', name: 'E. Obeng', position: 'CB', age: 27,
               overall_rating: 72, cap: 20000 }),
          up({ id: 'w2', name: 'M. Sowah', position: 'RW', age: 21,
               overall_rating: 66, cap: 12000, no_fee: true,
               clubId: 'c1', clubName: 'Lusaka Warriors', tier: 'Elite',
               league: 'Elite League 1' }),
          up({ id: 'w3', name: 'J. Banda', position: 'GK', age: 30,
               overall_rating: 69, cap: 15000,
               clubId: 'c5', clubName: 'Harare Kings', tier: 'Platinum',
               league: 'Platinum League 1' }),
          /* and one this manager has already asked for, so the card is
             disabled and says so rather than opening the sheet again */
          up({ id: 'w4', name: 'T. Mwansa', position: 'CM', age: 24,
               overall_rating: 70, cap: 17500,
               asked: { id: 'x', fee: 5000 } }),
        ]}
      />

      {/**
        * 112: AND THE SAME BOARD WITH NOTHING ADVERTISED, which is what
        * every manager sees on the first day. The empty window must not read
        * as "nobody can be borrowed" -- every club is still one tap away --
        * so it says so, and that sentence is what this third board is here
        * to show.
        */}
      <hr className="ln-rule" />
      <p className="ln-lede">
        Below: the window with nobody in it, which is the first day.
      </p>
      <LoanBoard
        coins={84500}
        returnsAt={nextSunday()}
        clubs={clubs}
        received={[]}
        here={[]}
        away={[]}
        made={[]}
        listed={[]}
      />
    </main>
  )
}
