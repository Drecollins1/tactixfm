/**
 * Tactix FM — Buy or Loan, the two things you can do about another club's
 * player (111, Ola: "offer two clear choices").
 *
 * LIFTED OUT OF app/club/[id]/page.tsx SO IT CAN BE RENDERED. That page
 * needs a session, a real club id and production data to draw a single
 * pixel, so the chooser could only ever be checked by reading it. A
 * hand-built copy in a harness is not the component -- that lesson cost a
 * paint-order bug once already -- so the page now renders THIS, and
 * /dev/offer renders this too, with fixtures and no database.
 *
 * It decides nothing. propose_loan and make_offer decide; this shows what
 * they have already said and what they will allow.
 */
'use client'

/** one man as the loans route describes him */
export interface LoanTerms {
  id: string
  cap: number
  min: number
  away: boolean
  no_fee: boolean | null
  not_for_sale: boolean | null
  squad_role: string | null
  asked: unknown | null
  /**
   * 112: his own manager has offered him for loan. It changes nothing about
   * what is allowed -- every player can be asked for -- so it only ever adds
   * a sentence, and the sentence says the limit too: offering him is not
   * agreeing to anything.
   */
  loan_listed?: boolean | null
}

export type LoanLoad = 'idle' | 'loading' | 'ready' | 'failed'

export interface OfferChoiceProps {
  /** his name, only for the labels a screen reader reads */
  name: string
  /** his resale hold is on (no_fee): no price, so no purchase -- which says
   *  nothing about borrowing him */
  noFee: boolean
  /** a bid already in: no second bid, which also says nothing about borrowing */
  hasBid: boolean
  terms: LoanTerms | null
  load: LoanLoad
  /** null until the terms say; a computer club answers at once */
  clubHuman: boolean | null
  /** the exact sentence the Loans screen uses, passed in rather than rebuilt */
  back: string
  coins: number
  busy: boolean
  mode: 'choose' | 'buy' | 'loan'
  fee: string
  said: string | null
  /**
   * Where to go and look when the answer is UNKNOWN. A rejected fetch does
   * not mean the server did nothing -- the request may have been accepted
   * and only the reply lost -- so the screen sends him to check rather than
   * telling him it failed.
   */
  saidHref?: string | null
  saidLabel?: string | null
  onMode: (m: 'choose' | 'buy' | 'loan') => void
  onFee: (v: string) => void
  onAsk: () => void
  onRetry: () => void
}

/** why he cannot be borrowed; undefined means NOT KNOWN YET */
export function loanBlock(t: LoanTerms | null): string | null | undefined {
  if (!t) return undefined
  if (t.away) return 'He is already out on loan.'
  if (t.not_for_sale) return 'His club have marked him not for sale.'
  if (t.squad_role === 'Starting XI') return 'He is in their starting eleven.'
  if (t.asked) return 'You have already asked for him.'
  return null
}

const fmt = (n: number) => n.toLocaleString('en-GB')

export default function OfferChoice(p: OfferChoiceProps) {
  const why = loanBlock(p.terms)
  const canBuy = !p.noFee && !p.hasBid
  const canLoan = p.load === 'ready' && why === null
  const ready = p.load === 'ready'

  if (p.mode === 'choose') {
    return (
      <div className="ce-form ce-two">
        <button className="ce-go" onClick={() => p.onMode('buy')} disabled={!canBuy}>
          Buy
        </button>
        <button className="ce-go" disabled={!canLoan}
          onClick={() => {
            p.onMode('loan')
            p.onFee(String(
              p.terms && p.clubHuman === false && !p.terms.no_fee ? p.terms.min : 0))
          }}>
          {p.load === 'loading' ? 'Loan…' : 'Loan'}
        </button>
        <small>
          {p.load === 'loading' ? 'Fetching the loan terms for this club.'
            : p.load === 'failed' ? 'The loan terms would not load.'
            : !canBuy && canLoan
              ? (p.noFee
                /**
                 * NOT "a free agent". `no_fee` is a resale hold, and it is
                 * carried by a club's own academy graduate as much as by
                 * anyone nobody owns -- calling him a free agent tells a
                 * manager his club does not have him, which is false.
                 * What is true is the narrow thing: no price, so no
                 * purchase, and a loan for nothing if the rules allow it.
                 */
                ? 'He cannot be bought at the moment, but he may be borrowed for no fee.'
                : 'You already have a bid in for him, so there is nothing more to buy — but he can still be borrowed.')
              : canBuy && ready && !canLoan
                ? `Buy him outright. ${why ?? ''}`
                : 'Buy him outright, or borrow him until the end of the season and give him back.'}
        </small>
        {p.load === 'failed' && (
          <button className="ce-go" onClick={p.onRetry}>Try again</button>
        )}
      </div>
    )
  }

  if (p.mode !== 'loan') return null

  return (
    <div className="ce-form">
      {!ready ? (
        <small className="ce-said">
          {p.load === 'failed'
            ? 'The loan terms would not load, so there is nothing to agree to yet.'
            : 'Loading the loan terms.'}
        </small>
      ) : why ? (
        <small className="ce-said">{why}</small>
      ) : (
        <>
          <label htmlFor="loanfee">Loan fee</label>
          <input
            id="loanfee"
            inputMode="numeric"
            value={p.fee}
            disabled={Boolean(p.terms?.no_fee)}
            aria-label={`Loan fee for ${p.name}`}
            onChange={(e) => p.onFee(e.target.value.replace(/[^0-9]/g, ''))}
          />
          <button className="ce-go" onClick={p.onAsk} disabled={p.busy}>
            {p.busy ? 'Asking' : 'Ask for him'}
          </button>
          {/**
            * Every number comes from the loaded terms, and there is no
            * `?? 0` anywhere: a cap of nothing is a sentence about his
            * price, not about a page that has not loaded yet.
            */}
          <small>
            {/* 112: say it before the fee box, and say what it is worth --
                a manager who followed "Request loan" from the market needs
                to know the club offered him AND that they still decide */}
            {p.terms!.loan_listed && p.clubHuman === true
              ? <>His manager has <b>offered him for loan</b>, but he answers
                  each request himself.{' '}</>
              : null}
            He goes back on <b>{p.back}</b>.{' '}
            {p.terms!.no_fee
              ? 'He can only be borrowed for nothing.'
              : <>Most you may offer: <b>{fmt(p.terms!.cap)}</b>.{' '}
                {p.clubHuman === false && <>They will not take less than{' '}
                  <b>{fmt(p.terms!.min)}</b>, and they answer at once.</>}
                {p.clubHuman === true && <>Their manager has 24 hours to answer.</>}</>}
            {' '}No refund if you send him back early. You have {fmt(p.coins)} coins.
          </small>
        </>
      )}
      {p.said && (
        <small className="ce-said">
          {p.said}
          {p.saidHref && (
            <> <a href={p.saidHref}>{p.saidLabel ?? 'Open Loans'}</a></>
          )}
        </small>
      )}
    </div>
  )
}
