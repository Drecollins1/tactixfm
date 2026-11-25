'use client'
/**
 * Tactix FM — the wage screens, driven from fixtures  (/dev/finances)
 *
 * WHY THIS EXISTS. The preview deployment shares production's Supabase, so
 * there is no way to look at a wage statement on a phone by playing a match:
 * the only matches are real managers' matches and wages are not switched on.
 * This renders the real components with invented rows and touches no
 * database, which is how every other screen in this game has been checked on
 * a phone before it existed for anyone.
 *
 * Cases, via ?case= :
 *
 *   preview    the display-only season: a real bill, nothing taken
 *   charged    wages out of the coins, paid in full
 *   relief     a defeat while protected: the whole bill covered
 *   arrears    not enough coins: part paid, the rest owed
 *   two        two matches settled between visits
 *   borrowed   the hardship screen explaining a borrowed player
 */
import { useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import MatchFinances, { type FinanceStatement } from '../../../components/MatchFinances'
import WagesCard from '../../../components/WagesCard'

const BASE: FinanceStatement = {
  id: '11111111-1111-1111-1111-111111111111',
  mode: 'preview',
  opponent: 'Kano Pillars',
  home: true,
  round: 14,
  league: 'Bronze League 1',
  kickedOffAt: new Date().toISOString(),
  result: 'win',
  squadCount: 22,
  bill: 540,
  balanceBefore: 128400,
  income: 3000,
  wagesPaid: 0,
  reliefApplied: 0,
  debtRepaid: 0,
  unpaidAdded: 0,
  debtAfter: 0,
  balanceAfter: 131400,
}

const CASES: Record<string, FinanceStatement[]> = {
  preview: [BASE],
  charged: [{
    ...BASE, mode: 'charge', wagesPaid: 540, balanceAfter: 130860,
  }],
  relief: [{
    ...BASE, mode: 'charge', result: 'loss', income: 0,
    balanceBefore: 120, wagesPaid: 0, reliefApplied: 540,
    balanceAfter: 120, debtAfter: 4310,
  }],
  arrears: [{
    ...BASE, mode: 'charge', result: 'draw', income: 1000,
    balanceBefore: 90, wagesPaid: 1090, unpaidAdded: 0,
    balanceAfter: 0, debtAfter: 0,
  }],
  two: [
    { ...BASE, mode: 'charge', round: 13, result: 'loss', income: 0,
      wagesPaid: 540, balanceBefore: 4200, balanceAfter: 3660 },
    { ...BASE, id: '22222222-2222-2222-2222-222222222222', mode: 'charge',
      round: 14, opponent: 'Enyimba', home: false, result: 'win',
      income: 3000, wagesPaid: 540, balanceBefore: 3660, balanceAfter: 6120 },
  ],
  borrowed: [],
}

const CARD = {
  charging: false,
  coins: 131400,
  bill: 540,
  squadCount: 22,
  ownBill: 540,
  thresholdBill: 540,
  debt: 0,
  protectedNow: false,
  entryBlock: null as string | null,
  borrowed: null as { playerId: string; playerName: string; loanId: string | null } | null,
}

export default function DevFinances() {
  const params = useSearchParams()
  const which = params.get('case') ?? 'preview'
  const statements = CASES[which] ?? CASES.preview
  const [open, setOpen] = useState(true)
  const [closedWith, setClosedWith] = useState<string[] | null>(null)

  const card = useMemo(() => {
    if (which === 'borrowed')
      return {
        ...CARD, charging: true, coins: 120, debt: 4310,
        entryBlock: 'BORROWED_PLAYER',
        borrowed: { playerId: 'p1', playerName: 'Sadiq Umar', loanId: 'l1' },
      }
    if (which === 'relief')
      return { ...CARD, charging: true, coins: 120, debt: 4310, protectedNow: true }
    if (which === 'charged' || which === 'two' || which === 'arrears')
      return { ...CARD, charging: true }
    return CARD
  }, [which])

  return (
    <main style={{ padding: 16, maxWidth: 480, margin: '0 auto' }}>
      <h1 style={{ fontSize: '1.1rem', margin: '0 0 4px' }}>
        Wage screens — fixtures
      </h1>
      <p style={{ fontSize: '.82rem', opacity: .7, margin: '0 0 14px' }}>
        case <strong>{which}</strong>. Nothing here reads or writes the
        database.{' '}
        {Object.keys(CASES).map(k => (
          <a key={k} href={`?case=${k}`} style={{ marginRight: 8 }}>{k}</a>
        ))}
      </p>

      <WagesCard {...card} onReturn={() => setClosedWith(['return pressed'])} />

      {closedWith && (
        <p style={{ fontSize: '.8rem', opacity: .7, marginTop: 12 }}>
          dialog closed with: {closedWith.join(', ') || '(nothing)'}
        </p>
      )}
      {!open && statements.length > 0 && (
        <button type="button" style={{ marginTop: 12, minHeight: 44 }}
          onClick={() => { setOpen(true); setClosedWith(null) }}>
          Show the statement again
        </button>
      )}

      {open && statements.length > 0 && (
        <MatchFinances statements={statements}
          onClose={(ids) => { setOpen(false); setClosedWith(ids) }} />
      )}
    </main>
  )
}
