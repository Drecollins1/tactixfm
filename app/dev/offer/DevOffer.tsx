/**
 * Tactix FM — /dev/offer: the Buy-or-Loan chooser, every state, no database.
 *
 * THE REAL COMPONENT. components/OfferChoice.tsx is what app/club/[id]
 * renders, and it is what this page renders: a hand-built copy in a harness
 * is not the component, which is how a paint-order bug once hid for a whole
 * release. Nothing here touches Supabase, so it is safe at any width on any
 * machine.
 *
 * Gated the same way /dev/loans is: not served where VERCEL_ENV says this is
 * production.
 */
'use client'

import { useState } from 'react'
import OfferChoice, { type LoanTerms, type LoanLoad } from '../../../components/OfferChoice'
import { whenBack } from '../../../components/LoanBoard'

const RETURNS = '2026-11-29T21:00:00.000Z'

const terms = (o: Partial<LoanTerms>): LoanTerms => ({
  id: 'p1', cap: 12000, min: 6000, away: false, no_fee: false,
  not_for_sale: false, squad_role: 'Reserve', asked: null, ...o,
})

interface Case {
  title: string
  note: string
  name: string
  noFee: boolean
  hasBid: boolean
  terms: LoanTerms | null
  load: LoanLoad
  clubHuman: boolean | null
}

const CASES: Case[] = [
  {
    title: 'A computer club',
    note: 'It answers at once and will not take less than its floor.',
    name: 'E. Owusu', noFee: false, hasBid: false,
    terms: terms({}), load: 'ready', clubHuman: false,
  },
  {
    title: 'A managed club',
    note: 'A person answers, so there is no floor to show — only the ceiling.',
    name: 'K. Mensah', noFee: false, hasBid: false,
    terms: terms({ cap: 25000, min: 12500 }), load: 'ready', clubHuman: true,
  },
  {
    title: 'A graduate under a resale hold',
    note: 'no_fee is a resale hold: no price, so no purchase. A club\'s own '
      + 'academy graduate carries it too, not only somebody nobody owns, which '
      + 'is why the words are not "free agent". He may still be borrowed for '
      + 'nothing. The first version hid this whole chooser.',
    name: 'T. Adeyemi', noFee: true, hasBid: false,
    terms: terms({ no_fee: true, cap: 0, min: 0 }), load: 'ready', clubHuman: false,
  },
  {
    title: 'A bid already in',
    note: 'No second bid, but the loan is still open to him.',
    name: 'S. Banda', noFee: false, hasBid: true,
    terms: terms({}), load: 'ready', clubHuman: false,
  },
  {
    title: 'Unavailable: in their eleven',
    note: 'Buy is fine; the loan says why not.',
    name: 'J. Phiri', noFee: false, hasBid: false,
    terms: terms({ squad_role: 'Starting XI' }), load: 'ready', clubHuman: false,
  },
  {
    title: 'Already asked for',
    note: 'propose_loan would raise ALREADY_PROPOSED.',
    name: 'M. Dube', noFee: false, hasBid: false,
    terms: terms({ asked: { id: 'l1', fee: 6000 } }), load: 'ready', clubHuman: false,
  },
  {
    title: 'Still loading',
    note: 'Nothing is offered and nothing can be submitted until the terms are real.',
    name: 'A. Sow', noFee: false, hasBid: false,
    terms: null, load: 'loading', clubHuman: null,
  },
  {
    title: 'Loading failed',
    note: 'It says so and offers another go — no cap of zero, no made-up date.',
    name: 'A. Sow', noFee: false, hasBid: false,
    terms: null, load: 'failed', clubHuman: null,
  },
]

function One({ c }: { c: Case }) {
  const [mode, setMode] = useState<'choose' | 'buy' | 'loan'>('choose')
  const [fee, setFee] = useState('0')
  const [said, setSaid] = useState<string | null>(null)
  return (
    <section className="dv-case">
      <h2>{c.title}</h2>
      <p className="dv-note">{c.note}</p>
      <div className="dv-row">
        <span className="dv-name">{c.name}</span>
        {c.hasBid && <span className="ce-bid">You bid 9,000</span>}
      </div>
      <OfferChoice
        name={c.name}
        noFee={c.noFee}
        hasBid={c.hasBid}
        terms={c.terms}
        load={c.load}
        clubHuman={c.clubHuman}
        back={whenBack(RETURNS)}
        coins={140000}
        busy={false}
        mode={mode}
        fee={fee}
        said={said}
        onMode={setMode}
        onFee={setFee}
        onAsk={() => setSaid(c.clubHuman === false
          ? 'Agreed. He is yours until the season ends.'
          : 'Asked. They have 24 hours to answer.')}
        onRetry={() => setSaid('Tried again (fixture: nothing is fetched here).')}
      />
      {mode !== 'choose' && (
        <button className="dv-back" onClick={() => { setMode('choose'); setSaid(null) }}>
          &larr; back to the two choices
        </button>
      )}
    </section>
  )
}

export default function DevOffer() {
  return (
    <main className="dv">
      <style>{css}</style>
      <h1>Buy or Loan — every state</h1>
      <p className="dv-note">
        Fixtures only. No database, no session, nothing written.
      </p>
      {CASES.map((c) => <One key={c.title} c={c} />)}
    </main>
  )
}

const css = `
.dv { max-width: 560px; margin: 0 auto; padding: 16px;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  background: #11170F; color: #EAF2EC; min-height: 100vh; }
.dv h1 { font-size: 1.3rem; margin: 0 0 4px; }
.dv h2 { font-size: 1rem; margin: 0 0 2px; }
.dv-note { font-size: 0.8rem; opacity: 0.65; margin: 0 0 8px; line-height: 1.45; }
.dv-case { border: 1px solid rgba(255,255,255,0.14); border-radius: 10px;
  padding: 12px; margin: 14px 0; }
.dv-row { display: flex; gap: 8px; align-items: center; margin-bottom: 4px; }
.dv-name { font-weight: 700; }
.dv-back { margin-top: 8px; background: none; border: 0; color: inherit;
  opacity: 0.6; font: inherit; cursor: pointer; padding: 6px 0; min-height: 44px; }
.ce-bid { font-size: 0.78rem; opacity: 0.8; }
.ce-form { display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;
  margin:0.6rem 0 0.2rem; }
.ce-form label { font-size:0.8rem; opacity:0.65; }
.ce-form input { flex:1; min-width:6rem; background:#0B0F09; color:#EAF2EC;
  border:1px solid rgba(255,255,255,0.22); border-radius:999px;
  padding:0.4rem 0.7rem; font-family:inherit; font-size:1rem; }
.ce-form small { flex-basis:100%; font-size:0.75rem; opacity:0.65; line-height:1.5; }
.ce-form small.ce-said { opacity:0.95; color:#EAF2EC; }
.ce-go { background:#E8C86A; color:#14100A; border:0; border-radius:999px;
  padding:0.4rem 1rem; font-family:inherit; font-weight:700; font-size:0.95rem;
  cursor:pointer; }
.ce-go:disabled { opacity:0.4; }
.ce-two .ce-go { flex:1 1 0; min-height:44px; }
`
