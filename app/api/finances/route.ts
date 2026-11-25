/**
 * Tactix FM — match finances  (/api/finances)
 *
 * WHAT THE WAGE SCREENS READ, and the only place they read it from. Three
 * questions, answered together because they are always asked together:
 *
 *   what does my squad cost       the bill per league match, and the men it
 *                                 is counted over
 *   what happened last match      the statements that have settled and not
 *                                 yet been dismissed -- the pop-up's list
 *   what do I owe                 arrears, and whether hardship protection
 *                                 is open
 *
 * GET returns all of it. POST dismisses a statement, and nothing else.
 *
 * THE CLUB IS DERIVED HERE, NEVER SENT. The caller supplies a bearer token
 * and a list of statement ids; this route finds the manager from the token,
 * the club from the manager, and refuses to touch a row whose club_id and
 * payer_manager_id are not both his. A manager cannot dismiss, or read,
 * another club's finances by changing an id in a request.
 *
 * AND A DISMISSAL DISMISSES ONLY THE BATCH IT WAS SHOWN. Not "everything
 * undismissed for this club": a statement that settles while the dialog is
 * open would be swallowed unread, which is a figure the manager was never
 * shown being marked as seen. The client sends back the ids it displayed and
 * this marks those.
 *
 * DISPLAY-ONLY AND CHARGED ARE DIFFERENT THINGS, and `mode` says which. A
 * preview carries a real bill and moves nothing; the screens must say so in
 * words rather than show a deduction that did not happen.
 */
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'

export const dynamic = 'force-dynamic'

/** One settled statement, as the pop-up and the history show it. */
export interface Statement {
  id: string
  /** 'preview' while wages are shown and charged to nobody; 'charge' after */
  mode: 'preview' | 'charge'
  opponent: string
  home: boolean
  round: number | null
  season: number | null
  league: string
  kickedOffAt: string
  result: 'win' | 'draw' | 'loss' | 'forfeit' | null
  squadCount: number
  bill: number
  balanceBefore: number | null
  income: number | null
  wagesPaid: number | null
  reliefApplied: number
  debtRepaid: number
  unpaidAdded: number
  debtAfter: number | null
  balanceAfter: number | null
}

export interface Finances {
  ok: boolean
  /** false during the approved display-only season: bills shown, nothing taken */
  charging: boolean
  activatedAt: string | null
  club: { id: string; name: string } | null
  coins: number
  /** what the squad would cost at today's prices, for the next league match */
  bill: number
  squadCount: number
  /** the part of the bill that is the club's own men, which is what relief caps */
  ownBill: number
  /** the figure hardship is measured against: the LAST RECORDED bill */
  thresholdBill: number
  debt: number
  protectedNow: boolean
  /** why the club cannot enter protection, when it cannot. null means it can */
  entryBlock: string | null
  /** set when entry is blocked by a borrowed player, so the screen can offer
   *  the one thing that fixes it */
  borrowed: { playerId: string; playerName: string; loanId: string | null } | null
  pending: Statement[]
  recent: Statement[]
}

type Row = Record<string, unknown>

const n = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v))
const nn = (v: unknown): number | null =>
  v === null || v === undefined ? null : Number(v)

function statement(r: Row): Statement {
  return {
    id: String(r.id),
    mode: r.mode === 'charge' ? 'charge' : 'preview',
    opponent: String(r.opponent_name ?? ''),
    home: Boolean(r.home),
    round: nn(r.round),
    season: nn(r.season_number),
    league: String(r.league_name ?? ''),
    kickedOffAt: String(r.kicked_off_at),
    result: (r.result ?? null) as Statement['result'],
    squadCount: n(r.squad_count),
    bill: n(r.wage_bill),
    balanceBefore: nn(r.balance_before),
    income: nn(r.income),
    wagesPaid: nn(r.wages_paid),
    reliefApplied: n(r.relief_applied),
    debtRepaid: n(r.debt_repaid),
    unpaidAdded: n(r.unpaid_added),
    debtAfter: nn(r.debt_after),
    balanceAfter: nn(r.balance_after),
  }
}

const COLUMNS =
  'id, mode, opponent_name, home, round, season_number, league_name,'
  + ' kicked_off_at, result, squad_count, wage_bill, balance_before, income,'
  + ' wages_paid, relief_applied, debt_repaid, unpaid_added, debt_after,'
  + ' balance_after'

/** The manager behind a bearer token, and the club he runs. */
async function who(request: Request) {
  const header = request.headers.get('authorization') ?? ''
  const token = header.toLowerCase().startsWith('bearer ')
    ? header.slice(7).trim() : ''
  if (!token) return { error: 'You are not signed in.', status: 401 } as const

  const { data, error } = await supabaseAdmin.auth.getUser(token)
  if (error || !data?.user)
    return { error: 'Your session has expired. Sign in again.', status: 401 } as const
  const managerId = data.user.id

  const { data: club } = await supabaseAdmin
    .from('clubs')
    .select('id, name, league_tier')
    .eq('claimed_by', managerId)
    .maybeSingle()

  return { managerId, club: club ?? null } as const
}

export async function GET(request: Request) {
  try {
    const me = await who(request)
    if ('error' in me)
      return NextResponse.json({ ok: false, error: me.error }, { status: me.status })
    if (!me.club)
      return NextResponse.json({ ok: true, charging: false, club: null })

    const clubId = String(me.club.id)

    const [act, mgr] = await Promise.all([
      supabaseAdmin.from('wage_activation').select('activated_at').maybeSingle(),
      supabaseAdmin.from('managers').select('coins').eq('id', me.managerId).maybeSingle(),
    ])

    /* the figures, all through the database's own functions so the screen and
       the charge can never disagree about them */
    const ask = async (fn: string, args: Row) => {
      const { data, error } = await supabaseAdmin.rpc(fn, args)
      if (error) throw new Error(`${fn}: ${error.message}`)
      return data
    }
    const coins = n(mgr.data?.coins)
    const tier = await ask('wage_club_tier', { p_club: clubId })
    const [bill, ownBill, count, debt, threshold, prot, block] = await Promise.all([
      ask('wage_bill_of', { p_club: clubId, p_tier: tier }),
      ask('wage_own_bill_of', { p_club: clubId, p_tier: tier }),
      ask('wage_squad_count', { p_club: clubId }),
      ask('wage_debt_of', { p_club: clubId }),
      ask('wage_threshold_bill', { p_club: clubId }),
      ask('wage_protected', { p_club: clubId }),
      ask('wage_entry_block', { p_club: clubId, p_coins: coins }),
    ])

    /**
     * THE BORROWED MAN, BY NAME, because the approved rule is that the screen
     * explains this exclusion in words and offers the way out of it. Only
     * looked up when it is actually the reason, so the common case costs
     * nothing.
     */
    let borrowed: Finances['borrowed'] = null
    if (block === 'BORROWED_PLAYER') {
      const { data: p } = await supabaseAdmin
        .from('players')
        .select('id, name, owner_club_id')
        .eq('club_id', clubId)
        .not('owner_club_id', 'is', null)
        .limit(1)
        .maybeSingle()
      if (p) {
        const { data: loan } = await supabaseAdmin
          .from('loans')
          .select('id')
          .eq('player_id', p.id)
          .eq('status', 'accepted')
          .limit(1)
          .maybeSingle()
        borrowed = {
          playerId: String(p.id),
          playerName: String(p.name),
          loanId: loan ? String(loan.id) : null,
        }
      }
    }

    const [pending, recent] = await Promise.all([
      supabaseAdmin.from('match_finances').select(COLUMNS)
        .eq('club_id', clubId).eq('payer_manager_id', me.managerId)
        .not('settled_at', 'is', null).is('dismissed_at', null)
        .order('kicked_off_at', { ascending: true }).limit(10),
      supabaseAdmin.from('match_finances').select(COLUMNS)
        .eq('club_id', clubId).eq('payer_manager_id', me.managerId)
        .not('settled_at', 'is', null)
        .order('kicked_off_at', { ascending: false }).limit(8),
    ])

    const out: Finances = {
      ok: true,
      charging: Boolean(act.data?.activated_at),
      activatedAt: act.data?.activated_at ? String(act.data.activated_at) : null,
      club: { id: clubId, name: String(me.club.name) },
      coins,
      bill: n(bill),
      squadCount: n(count),
      ownBill: n(ownBill),
      thresholdBill: n(threshold),
      debt: n(debt),
      protectedNow: Boolean(prot),
      entryBlock: block ? String(block) : null,
      borrowed,
      pending: ((pending.data ?? []) as unknown as Row[]).map(statement),
      recent: ((recent.data ?? []) as unknown as Row[]).map(statement),
    }
    return NextResponse.json(out)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not read your finances.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}

export async function POST(request: Request) {
  try {
    const me = await who(request)
    if ('error' in me)
      return NextResponse.json({ ok: false, error: me.error }, { status: me.status })
    if (!me.club)
      return NextResponse.json({ ok: false, error: 'You have no club.' }, { status: 400 })

    const body = (await request.json().catch(() => ({}))) as Row
    if (body.action !== 'dismiss')
      return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 })

    /**
     * THE BATCH, AND ONLY THE BATCH. The ids are the ones the client
     * displayed; the club and the manager are not taken from the request at
     * all. A row that is not this manager's at this club is not matched, so a
     * forged id dismisses nothing rather than somebody else's statement.
     */
    const raw = Array.isArray(body.ids) ? body.ids : []
    const ids = raw
      .map(v => String(v))
      .filter(v => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v))
      .slice(0, 50)
    if (ids.length === 0)
      return NextResponse.json({ ok: true, dismissed: 0 })

    const { data, error } = await supabaseAdmin
      .from('match_finances')
      .update({ dismissed_at: new Date().toISOString() })
      .in('id', ids)
      .eq('club_id', me.club.id)
      .eq('payer_manager_id', me.managerId)
      .is('dismissed_at', null)
      .not('settled_at', 'is', null)
      .select('id')

    if (error) throw new Error(error.message)
    return NextResponse.json({ ok: true, dismissed: (data ?? []).length })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not dismiss that.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
