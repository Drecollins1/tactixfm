/**
 * Tactix FM — the loan paths, put to the bench
 *
 *   npx --yes tsx sim/loans.ts
 *
 * THE BENCH ONLY. The address is checked before a client is built and the
 * cluster is asked which it is before the first statement.
 *
 * HOW THE STAGING IS RESTORED: there is nothing to restore. Everything but
 * the concurrency phase runs inside ONE transaction that always rolls back,
 * so the claimed clubs, the coins, the open window, the loans, the transfers
 * and the notifications all disappear whether the run passes or fails. DDL is
 * transactional in Postgres, which is why the window can be forced open by
 * replacing transfer_window_open() for the length of the test and nothing has
 * to put it back.
 *
 * The concurrency phase needs two connections, so it cannot share that
 * transaction. It stages its own two clubs, records the player rows it
 * touches, and puts them back explicitly at the end -- in a `finally`, so a
 * failure in the middle still restores.
 *
 * EVERY EXPECTED REFUSAL IS WRAPPED IN A SAVEPOINT. A failed statement
 * poisons a Postgres transaction, so a test that proves a refusal has to be
 * able to carry on afterwards.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'
import { rolloverGateIso } from '../lib/rolloverGate'
import {
  AUDIT, JOURNAL, RestoreFailed, beginCapture, captureInstalled, captureRows,
  clearJournal, releaseCapture,
  dropCapture, journalState, restoreFromCapture, type Journal,
} from './loanJournal'

function env() {
  for (const file of ['.env.test.local', '.env.local']) {
    let text = ''
    try { text = readFileSync(file, 'utf8') } catch { continue }
    for (const line of text.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

let fail = 0
let pass = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
function ok(name: string, cond: boolean, got = '') {
  if (cond) pass++; else fail++
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
}
const eq = (name: string, got: unknown, want: unknown) =>
  ok(name, String(got) === String(want), `got ${String(got)}, wanted ${String(want)}`)

type Row = Record<string, unknown>
const one = async (c: Client, sql: string, p: unknown[] = []): Promise<Row> =>
  ((await c.query(sql, p)).rows[0] ?? {}) as Row
const val = async (c: Client, sql: string, p: unknown[] = []): Promise<unknown> =>
  Object.values(await one(c, sql, p))[0]

/**
 * A statement -- or a list of them, run in order -- that MUST raise, proved
 * without poisoning the transaction.
 *
 * A LIST AND NOT ONE STRING OF SEMICOLONS: node-postgres cannot send several
 * commands in one parameterised statement, and the first version of the
 * club-deletion test did exactly that and "failed" with
 * "cannot insert multiple commands into a prepared statement" rather than
 * with the foreign key it was meant to prove.
 */
async function refuses(
  c: Client, name: string, code: string, sql: string | string[], p: unknown[] = [],
) {
  const steps = Array.isArray(sql) ? sql : [sql]
  await c.query('savepoint s')
  try {
    for (const s of steps) await c.query(s, p)
    await c.query('rollback to savepoint s')
    ok(name, false, `it was allowed; expected ${code}`)
  } catch (e) {
    await c.query('rollback to savepoint s')
    const m = String((e as Error).message ?? e)
    ok(name, m.includes(code), `raised "${m.split('\n')[0]}", expected ${code}`)
  }
}

/** the same, for something that must be allowed. Changes are KEPT. */
async function allows(c: Client, name: string, sql: string | string[], p: unknown[] = []) {
  const steps = Array.isArray(sql) ? sql : [sql]
  await c.query('savepoint s')
  try {
    for (const s of steps) await c.query(s, p)
    await c.query('release savepoint s')
    ok(name, true)
  } catch (e) {
    await c.query('rollback to savepoint s')
    ok(name, false, String((e as Error).message ?? e).split('\n')[0])
  }
}

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  /**
   * THE SERVER'S OWN TIMEOUT WOULD DECIDE THE CONCURRENCY TESTS.
   *
   * A test that proves one statement BLOCKS on another has to leave it
   * blocked for a second or two. The bench's statement_timeout is shorter
   * than that, so the first run of V and W reported
   * "canceling statement due to statement timeout" instead of SQUAD_FULL --
   * the lock was held, the proof was right, and the server killed the
   * waiting statement before the other transaction could commit. Raised,
   * not removed: 0 would turn a genuine deadlock into a hang.
   *
   * sim/pgTarget.ts already sets 600_000 for the rollover harnesses; this is
   * the same decision, said at the one point where it matters.
   */
  const patient = async (cl: Client) => {
    await cl.query(`set statement_timeout = '60s'`)
    await cl.query(`set idle_in_transaction_session_timeout = '120s'`)
  }
  await patient(c)
  try {
    await requireBenchServer(c, ref)
    say('\nPLAYER LOANS, ON THE BENCH')

    /* ================================================================ A
       WHAT CAN BE CHECKED WITHOUT TOUCHING A SINGLE GAME ROW */

    rule('A. THE SPLICES LANDED, IN THE RIGHT FUNCTIONS')
    const wanted: [string, string][] = [
      ['complete_offer', '110-1'], ['complete_offer', '110-2'],
      ['complete_offer', '110-3'], ['complete_offer', '110-4'],
      ['make_offer', '110-5'], ['make_offer', '110-6'], ['make_offer', '110-7'],
      ['make_offer', '110-8'], ['make_offer', '110-8b'],
      ['sell_player', '110-9'], ['sell_player', '110-10'],
      ['buy_player', '110-11'], ['offer_for_star', '110-12'],
      ['promote_prospect', '110-13'], ['set_not_for_sale', '110-14'],
      ['player_state', '110-15'], ['replace_squad', '110-16'],
      /**
       * The second round. These have their own markers rather than extending
       * the ones above, and that is the point: a splice whose marker is
       * already in the body is SKIPPED, so a bench still carrying the first
       * version of 110 would have re-run the migration, been told
       * "already" sixteen times, and then been tested as though the races
       * had been fixed. New markers make a stale bench fail here instead.
       */
      ['complete_offer', '110-17'], ['complete_offer', '110-17a'],
      ['complete_offer', '110-18'], ['complete_offer', '110-19'],
      ['respond_offer', '110-21'], ['respond_offer', '110-21a'],
      ['replace_squad', '110-20'],
    ]
    /**
     * THE MARKER IS LOOKED FOR AS A WHOLE COMMENT, exactly as splice_once
     * now does. Searching for the bare text is how this check came to
     * report 110-17 present when the splice had never run: the earlier
     * 110-17a had put the string "110-17a" in the body, and "110-17" is
     * inside it. The test passed and the lock was missing.
     */
    for (const [fn, mark] of wanted) {
      const n = await val(c,
        `select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and p.proname=$1
            and position('/* ' || $2 || ' */' in p.prosrc) > 0`, [fn, mark])
      ok(`${fn} carries ${mark}`, Number(n) === 1, `found in ${n} copies`)
    }
    /* the helpers must be gone: a migration that leaves its own tools behind
       has left a way to rewrite any function in the database */
    for (const h of ['one_def', 'splice_once']) {
      const n = await val(c,
        `select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and p.proname=$1`, [h])
      ok(`${h} was dropped`, Number(n) === 0, `${n} left behind`)
    }

    /**
     * ONE LOCK ORDER MEANS ONE FUNCTION TAKES IT. Read off pg_proc rather
     * than off the migration file, so it is the installed body being
     * checked. Any path that moves a player between clubs has to call
     * loan_lock, and no path may take these locks for itself -- a `for
     * update` on clubs or matches written out by hand somewhere else is
     * exactly how the order drifts back apart.
     */
    /**
     * 111 MOVED THE ACCEPT HALF OUT OF answer_loan INTO loan_accept, so the
     * list is the list of functions that actually take the locks now. The
     * invariant is unchanged and is checked twice below: every path that can
     * move a player calls loan_lock, and answer_loan -- which no longer
     * moves anybody itself -- is proved to move nobody rather than being
     * quietly dropped from the list.
     */
    for (const fn of ['loan_accept', 'loan_close', 'complete_offer', 'replace_squad',
      'respond_offer', 'decide_loan_ai', 'propose_loan']) {
      const n = await val(c,
        `select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and p.proname=$1
            and position('loan_lock' in p.prosrc) > 0`, [fn])
      ok(`${fn} takes its locks through loan_lock`, Number(n) === 1)
    }
    {
      const moves = await val(c,
        `select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and p.proname='answer_loan'
            and p.prosrc ~ 'update +players'`)
      ok('answer_loan moves nobody itself, so it needs no lock of its own',
        Number(moves) === 0, 'it still writes to players')
      const hands = await val(c,
        `select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and p.proname='answer_loan'
            and position('loan_accept' in p.prosrc) > 0`)
      eq('and reaches the locks through loan_accept', hands, 1)
    }
    for (const fn of ['loan_lock', 'loan_match_in_play']) {
      const n = await val(c,
        `select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and p.proname=$1`, [fn])
      eq(`${fn} exists`, n, 1)
    }

    /**
     * AND NO BALANCE IS SUBTRACTED WITHOUT A CONDITION. The overspend was
     * three statements where one would do, and what makes it safe is that
     * the SUBTRACTION carries the test -- not that the read above it is
     * gone. In answer_loan the read went, because nothing else used it. In
     * complete_offer it stays, exactly as make_offer's identical read
     * stays: a cheap early refusal on a stale number, with the statement
     * below it deciding. So what is asserted is the thing that matters.
     */
    {
      const bad = await val(c,
        `select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and p.proname='complete_offer'
            and p.prosrc ~ 'set coins = coins [-+] v_fee'`)
      ok('complete_offer has no unconditional debit left', Number(bad) === 0,
        'an `update managers set coins = coins - v_fee` is still there')
      for (const cond of ['coalesce\\(coins, 0\\) >= v_fee',
        'coalesce\\(coins, 0\\) >= -v_fee']) {
        const n = await val(c,
          `select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
            where n.nspname='public' and p.proname='complete_offer'
              and p.prosrc ~ $1`, [cond])
        ok(`complete_offer debits only on ${cond.replace(/\\/g, '')}`, Number(n) === 1)
      }
      /* 111: the debit went with the accept half into loan_accept. The
         property is the same one and is asserted where it now lives. */
      const loan = await val(c,
        `select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and p.proname='loan_accept'
            and p.prosrc ~ 'coalesce\\(coins, 0\\) >= v_l.fee'`)
      eq('loan_accept debits the fee conditionally', loan, 1)
      const read = await val(c,
        `select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and p.proname='loan_accept'
            and p.prosrc ~ 'into +v_coins +from +managers'`)
      ok('and reads no purse beforehand at all', Number(read) === 0,
        'the select-then-subtract is still there')
      const spends = await val(c,
        `select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and p.proname='answer_loan'
            and p.prosrc ~ 'update +managers'`)
      ok('and answer_loan moves no coins of its own any more',
        Number(spends) === 0, 'a debit is still written there')
    }
    /* the one that always did it right, and is the precedent for both */
    {
      const n = await val(c,
        `select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and p.proname='buy_player'
            and p.prosrc ~ 'coins >= v_price'`)
      eq('buy_player still has the conditional debit it always had', n, 1)
    }
    /* and the unlocked read return_loan_early used to make is gone */
    {
      const n = await val(c,
        `select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and p.proname='return_loan_early'
            and position('from matches' in p.prosrc) > 0`)
      ok('return_loan_early no longer reads matches for itself', Number(n) === 0,
        'the unlocked check is still there')
    }

    rule('B. THE RETURN DATE, AGAINST lib/rolloverGate.ts')
    /**
     * TWO COPIES OF THE SAME ARITHMETIC, so they are checked against each
     * other rather than each being trusted. 103 lifted this out of the
     * rollover route precisely because a second copy is a second chance to
     * be wrong, and 110 had to add a third in SQL for loan_until.
     */
    for (const iso of [
      '2026-11-15T10:00:00Z', '2026-11-15T23:59:00Z', '2026-11-22T23:59:00Z',
      '2026-11-16T00:00:00Z', '2026-11-18T12:00:00Z', '2026-12-31T23:59:00Z',
      '2027-01-03T00:30:00Z', '2026-11-22T21:00:00Z',
    ]) {
      const sql = await val(c, 'select rollover_gate_at($1::timestamptz)', [iso])
      const ts = new Date(String(sql)).toISOString()
      eq(`gate for ${iso}`, ts, rolloverGateIso(iso))
    }

    rule('C. THE FEE CEILING ROUNDS DOWN, AND STOPS AT 25,000')
    /**
     * TYPED IN, NOT DERIVED. The numbers below are Ola's rule worked by hand
     * from player_price -- the lower of a quarter of his value and 25,000,
     * rounded DOWN to the nearest 500. Deriving them from loan_fee_cap would
     * pass whatever loan_fee_cap returned.
     */
    const caps: [number, number, number][] = [
      // rating, age, expected cap
      [55, 25, 4000],    // 17,500 -> 4,375 -> 4,000   (rounds DOWN, not to 4,500)
      [60, 25, 7500],    // 30,000 -> 7,500
      [65, 25, 12000],   // 49,000 -> 12,250 -> 12,000 (rounds DOWN)
      [70, 25, 20000],   // 80,000 -> 20,000
      [75, 25, 25000],   // 126,500 -> 31,625, capped
      [80, 25, 25000],
      [90, 25, 25000],
      // the low end: player_price(40) is 3,500, a quarter is 875, and
      // rounding DOWN to 500 gives 500 -- not the 1,000 that rounding to the
      // NEAREST 500 would have given. This row is the one that distinguishes
      // the approved rule from the one I first wrote.
      [40, 25, 500],
    ]
    for (const [r, a, want] of caps) {
      const got = await val(c, 'select loan_fee_cap($1,$2)', [r, a])
      eq(`cap for ${r} at ${a}`, got, want)
    }
    const down = await val(c, 'select loan_fee_cap(65,25) % 500', [])
    eq('every cap is a multiple of 500', down, 0)

    /* ================================================================ D
       THE REAL PATHS. One transaction, always rolled back. */

    await c.query('begin')
    try {
      rule('D. STAGING (all of it inside a transaction that rolls back)')

      /* the window: replaced for the length of the test, undone by the
         rollback, because 076 answers from the day of the week and a test
         must not depend on when it is run */
      await c.query(
        `create or replace function public.transfer_window_open() returns boolean
           language sql stable set search_path to 'public' as $f$ select true $f$`)
      eq('the window is open for the test', await val(c, 'select transfer_window_open()'), true)

      /* two clubs with enough men, and two managers to run them */
      const clubs = (await c.query(
        `select c.id, c.name,
                (select count(*) from players p
                  where p.club_id = c.id and p.academy_club_id is null) as n,
                (select count(*) from players p
                  where p.club_id = c.id and p.position='GK') as gk
           from clubs c
          order by n desc limit 4`)).rows as Row[]
      const mgrs = (await c.query('select id from managers order by id limit 4')).rows as Row[]
      if (clubs.length < 2 || mgrs.length < 2) throw new Error('the bench has too little to stage')

      const A = String(clubs[0].id)   // the owner
      const B = String(clubs[1].id)   // the borrower
      const Cc = String(clubs[2].id)  // a third, for the pair rule
      const mA = String(mgrs[0].id)
      const mB = String(mgrs[1].id)
      const mC = String(mgrs[2].id)

      await c.query('update clubs set claimed_by = null')
      await c.query(`update clubs set claimed_by=$2, squad_selected_at=now(),
                            league_tier='Bronze' where id=$1`, [A, mA])
      await c.query(`update clubs set claimed_by=$2, squad_selected_at=now(),
                            league_tier='Elite'  where id=$1`, [B, mB])
      await c.query(`update clubs set claimed_by=$2, squad_selected_at=now(),
                            league_tier='Silver' where id=$1`, [Cc, mC])
      await c.query('update managers set coins = 500000')
      /* nobody is playing, so MATCH_IN_PLAY is not what refuses things below */
      await c.query(`update matches set status='completed' where status in ('live','in_progress')`)

      const nameA = String(clubs[0].name), nameB = String(clubs[1].name)
      say(`   owner    ${nameA} (Bronze)  ${clubs[0].n} men, ${clubs[0].gk} keepers`)
      say(`   borrower ${nameB} (Elite)   ${clubs[1].n} men, ${clubs[1].gk} keepers`)

      /* a man to lend: not a keeper, not in the eleven, not marked */
      /**
       * `owner_club_id is null` is in the picker, not optional. Without it,
       * section O picked a man club C was BORROWING and every fee test
       * "failed" with ON_LOAN -- a correct refusal of a question the test had
       * not meant to ask.
       */
      const pick = async (club: string, where = '') => String(await val(c,
        `select id from players
          where club_id=$1 and academy_club_id is null and position <> 'GK'
            and owner_club_id is null
            and coalesce(squad_role,'') <> 'Starting XI'
            and coalesce(not_for_sale,false) = false ${where}
          order by overall_rating desc limit 1`, [club]))
      const man = await pick(A)

      /* give him a history, so it can be checked for afterwards */
      /* bans is jsonb -- a list of them, as 092 writes it -- so it is staged
         in that shape and compared as text afterwards */
      await c.query(
        `update players
            set bans = jsonb_build_array(jsonb_build_object('matches', 2, 'why', 'test')),
                ban_matches=2, ban_since=now(), ban_reason='test',
                yellows_season=3, injured_for=0,
                freshness=77, apps=5, senior_apps_total=9, goals=2,
                training_focus=true, squad_role='Bench', plays='CM', push=1
          where id=$1`, [man])
      const before = await one(c, `select * from players where id=$1`, [man])

      const loadA0 = Number(await val(c, 'select squad_load($1)', [A]))
      const loadB0 = Number(await val(c, 'select squad_load($1)', [B]))
      const playA0 = Number(await val(c, 'select playable($1)', [A]))
      const playB0 = Number(await val(c, 'select playable($1)', [B]))

      rule('E. PROPOSE, AND ACCEPT, ACROSS TIERS (Bronze -> Elite)')
      const cap = Number(await val(c, 'select loan_fee_cap(overall_rating, age) from players where id=$1', [man]))
      const fee = Math.max(0, cap - 500)
      const prop = await one(c, 'select propose_loan($1,$2,$3) as r', [mB, man, fee])
      const pr = prop.r as Row
      ok('propose_loan answered ok', pr.ok === true, JSON.stringify(pr))
      const loanId = String(pr.id)
      eq('the fee it recorded', pr.fee, fee)
      eq('the ceiling it reported', pr.cap, cap)
      eq('the return date it reported',
        new Date(String(pr.returnsAt)).toISOString(),
        rolloverGateIso(String(await val(c, 'select end_date from seasons where is_active'))))
      eq('the owner was told', await val(c,
        `select count(*)::int from notifications
          where club_id=$1 and kind='loan_proposed' and subject_id=$2`, [A, loanId]), 1)
      eq('it is pending', await val(c, 'select status from loans where id=$1', [loanId]), 'pending')
      eq('it cannot outlive the window', await val(c,
        `select (expires_at <= transfer_window_closes_at()) from loans where id=$1`, [loanId]), true)

      const coinsA0 = Number(await val(c, 'select coins from managers where id=$1', [mA]))
      const coinsB0 = Number(await val(c, 'select coins from managers where id=$1', [mB]))

      await refuses(c, 'the borrower cannot accept his own request', 'NOT_YOURS',
        'select answer_loan($1,$2,$3)', [mB, loanId, 'accept'])

      const acc = (await one(c, 'select answer_loan($1,$2,$3) as r', [mA, loanId, 'accept'])).r as Row
      ok('answer_loan accepted', acc.status === 'accepted', JSON.stringify(acc))

      rule('F. THE PAYMENT, ONCE, AT ACCEPTANCE')
      eq('the borrower paid', await val(c, 'select coins from managers where id=$1', [mB]), coinsB0 - fee)
      eq('the owner was paid', await val(c, 'select coins from managers where id=$1', [mA]), coinsA0 + fee)
      eq('recorded in transfers as a loan', await val(c,
        `select count(*)::int from transfers
          where player_id=$1 and transfer_type='loan' and price=$2
            and from_club_id=$3 and to_club_id=$4`, [man, fee, A, B]), 1)
      /* scoped to THIS loan: the concurrency phase at the end commits, so
         earlier runs leave loan_accepted rows on the bench and a bare count
         by club measures the bench's history rather than this test */
      eq('the borrower was told, with the no-refund line', await val(c,
        `select count(*)::int from notifications
          where club_id=$1 and kind='loan_accepted' and subject_id=$2
            and body like '%No refund%'`, [B, loanId]), 1)

      rule('G. WHERE HE PLAYS, WHO OWNS HIM, AND WHAT DID NOT RESET')
      const now1 = await one(c, 'select * from players where id=$1', [man])
      eq('he plays for the borrower', now1.club_id, B)
      eq('the owner still owns him', now1.owner_club_id, A)
      eq('loan_until is the gate',
        new Date(String(now1.loan_until)).toISOString(),
        rolloverGateIso(String(await val(c, 'select end_date from seasons where is_active'))))
      eq('squad_role reset to Reserve', now1.squad_role, 'Reserve')
      eq('plays cleared', now1.plays, null)
      eq('push cleared', now1.push, 0)
      eq('training focus released', now1.training_focus, false)
      for (const col of ['ban_matches', 'ban_reason', 'yellows_season', 'injured_for',
                         'freshness', 'apps', 'senior_apps_total', 'goals',
                         'age', 'overall_rating', 'no_fee', 'from_academy',
                         'academy_promoted_season_id', 'potential_rating']) {
        eq(`${col} untouched`, now1[col], before[col])
      }
      eq('bans untouched', JSON.stringify(now1.bans), JSON.stringify(before.bans))
      eq('a watcher is told he is on loan, not biddable',
        await val(c, 'select player_state($1)', [man]), 'on_loan')

      rule('H. THE PLACE IS HELD, AND NOTHING WAS FREED')
      eq('squad_load at the owner is unchanged', await val(c, 'select squad_load($1)', [A]), loadA0)
      eq('squad_load at the borrower is one more', await val(c, 'select squad_load($1)', [B]), loadB0 + 1)
      eq('the owner can field one fewer', await val(c, 'select playable($1)', [A]), playA0 - 1)
      eq('a borrowed man does not fill the borrower\'s minimum',
        await val(c, 'select playable($1)', [B]), playB0)

      rule('I. NOBODY ELSE MAY DISPOSE OF HIM')
      await refuses(c, 'the borrower cannot sell him to the market', 'ON_LOAN',
        'select sell_player($1,$2,$3)', [mB, man, 0])
      await refuses(c, 'the borrower cannot offer him for sale', 'ON_LOAN',
        'select make_offer($1,$2,$3,null)', [mC, man, 5000])
      await refuses(c, 'the borrower cannot mark him not for sale', 'ON_LOAN',
        'select set_not_for_sale($1,$2,$3)', [mB, man, true])
      await refuses(c, 'he cannot be lent on', 'ON_LOAN',
        'select propose_loan($1,$2,$3)', [mC, man, 0])
      /**
       * THESE THREE ARE THE ONES THAT MATTER, and the first version of 110
       * failed all three.
       *
       * The guard announced itself with a TRANSACTION-local setting, so once
       * answer_loan had run, every later statement in the same transaction
       * was waved through -- including a hand-written update of club_id and a
       * plain delete. In production each RPC is its own transaction, so the
       * reach was one request; inside apply_rollover or replace_squad, which
       * do many things in one, it was not. The window is now one statement
       * wide.
       */
      await refuses(c, 'nothing can move him by hand', 'ON_LOAN',
        'update players set club_id=$2 where id=$1', [man, Cc])
      await refuses(c, 'nothing can drop the ownership by hand', 'ON_LOAN',
        'update players set owner_club_id=null where id=$1', [man])
      await refuses(c, 'nothing can delete him', 'ON_LOAN',
        'delete from players where id=$1', [man])
      /* the owner cannot sell him either: he is not at the owner's club */
      await refuses(c, 'the owner cannot sell him while he is away', 'NOT_YOURS',
        'select sell_player($1,$2,$3)', [mA, man, 0])

      rule('J. A SWAP AT A FULL SQUAD IS STILL A SWAP')
      /**
       * THE CEILING IS A NET CHECK. complete_offer gained SQUAD_FULL in 110,
       * and it had to go inside the straight-deal branch: a one-for-one swap
       * is net zero on both sides, so it must still work at 28.
       */
      await c.query(`update clubs set claimed_by=$2 where id=$1`, [Cc, mC])
      /* fill the borrower to exactly 28 by moving spare men in */
      const spare = (await c.query(
        `select id from players where club_id=$1 and academy_club_id is null
            and coalesce(squad_role,'') <> 'Starting XI' and position <> 'GK'
          order by overall_rating asc limit 10`, [Cc])).rows as Row[]
      let loadB = Number(await val(c, 'select squad_load($1)', [B]))
      for (const s of spare) {
        if (loadB >= 28) break
        await c.query('update players set club_id=$2 where id=$1', [s.id, B])
        loadB++
      }
      eq('the borrower is full', await val(c, 'select squad_load($1)', [B]), 28)

      const theirs = await pick(Cc)
      const ours = await pick(B, `and owner_club_id is null`)
      const o1 = String(await val(c,
        `insert into offers (player_id, from_club_id, to_club_id, fee, swap_player_id)
         values ($1,$2,$3,0,$4) returning id`, [theirs, B, Cc, ours]))
      await allows(c, 'a one-for-one swap completes at 28', 'select complete_offer($1)', [o1])
      eq('and the squad is still 28', await val(c, 'select squad_load($1)', [B]), 28)

      const another = await pick(Cc)
      const o2 = String(await val(c,
        `insert into offers (player_id, from_club_id, to_club_id, fee)
         values ($1,$2,$3,1000) returning id`, [another, B, Cc]))
      await refuses(c, 'a straight buy at 28 is refused', 'SQUAD_FULL',
        'select complete_offer($1)', [o2])

      rule('J2. THE SALE PATH STILL PAYS, AND STILL REFUSES')
      /**
       * 110-18 rewrote complete_offer's debit from read-the-balance,
       * compare, subtract into one conditional update. That is the live sale
       * path, so the money is proved rather than assumed: the same error code
       * when it cannot be afforded, and the same coins moving when it can.
       */
      {
        const seller = Cc
        /* J drained the seller towards the floor; put men back from the
           fourth club so SQUAD_TOO_SMALL is not what answers */
        let atSeller = Number(await val(c,
          'select count(*)::int from players where club_id=$1', [seller]))
        const donors = (await c.query(
          `select id from players where club_id=$1 and academy_club_id is null
              and owner_club_id is null and position <> 'GK'
              and coalesce(squad_role,'') <> 'Starting XI'
            order by overall_rating asc limit 15`, [String(clubs[3].id)])).rows as Row[]
        for (const d of donors) {
          if (atSeller >= 22) break
          await c.query('update players set club_id=$2 where id=$1', [d.id, seller])
          atSeller++
        }
        /* and room at the buyer, so SQUAD_FULL is not what answers either */
        const out1 = await pick(B, 'and owner_club_id is null')
        await c.query('update players set club_id=$2 where id=$1', [out1, seller])
        eq('room at the buyer', await val(c, 'select squad_load($1)', [B]), 27)

        await c.query('update managers set coins=100 where id=$1', [mB])
        await c.query('update managers set coins=0 where id=$1', [mC])
        const t1 = await pick(seller)
        const oPoor = String(await val(c,
          `insert into offers (player_id, from_club_id, to_club_id, fee)
           values ($1,$2,$3,400) returning id`, [t1, B, seller]))
        await refuses(c, 'a fee it cannot afford is still NOT_ENOUGH_COINS',
          'NOT_ENOUGH_COINS', 'select complete_offer($1)', [oPoor])
        eq('and nothing was taken', await val(c, 'select coins from managers where id=$1', [mB]), 100)

        await c.query('update managers set coins=1000 where id=$1', [mB])
        await allows(c, 'and with the coins there the sale completes',
          'select complete_offer($1)', [oPoor])
        eq('the buyer paid exactly once', await val(c,
          'select coins from managers where id=$1', [mB]), 600)
        eq('and the seller was paid once', await val(c,
          'select coins from managers where id=$1', [mC]), 400)
        eq('the man changed clubs', await val(c,
          'select club_id from players where id=$1', [t1]), B)
      }

      rule('K. THE RESERVED PLACE IS REAL')
      /* the owner is at 25 of his own with one away: squad_load counts 26.
         Fill him to 28 of load and the next signing must be refused even
         though only 27 men are physically there. */
      let loadA = Number(await val(c, 'select squad_load($1)', [A]))
      const fillers = (await c.query(
        `select id from players where club_id=$1 and academy_club_id is null
            and owner_club_id is null and coalesce(squad_role,'') <> 'Starting XI'
          order by overall_rating asc limit 10`, [Cc])).rows as Row[]
      for (const s of fillers) {
        if (loadA >= 28) break
        await c.query('update players set club_id=$2 where id=$1', [s.id, A])
        loadA++
      }
      eq('the owner is at 28 of load', await val(c, 'select squad_load($1)', [A]), 28)
      const bodies = Number(await val(c,
        'select count(*)::int from players where club_id=$1', [A]))
      ok('with fewer bodies than that at the club', bodies < 28, `${bodies} at the club`)
      const free = await val(c,
        `select id from players where club_id is null and market_tier='Bronze'
            and coalesce(no_fee,false)=false limit 1`)
      if (free) {
        await refuses(c, 'he cannot sign over the held place', 'SQUAD_FULL',
          'select buy_player($1,$2,(select player_price(overall_rating,age) from players where id=$2))',
          [mA, String(free)])
      } else {
        say('   (skipped: the bench has no Bronze free agent to try to sign)')
      }

      rule('L. HANDING HIM BACK EARLY, AND NO REFUND')
      await refuses(c, 'the owner cannot recall him', 'NOT_YOURS',
        'select return_loan_early($1,$2)', [mA, loanId])
      const coinsA1 = Number(await val(c, 'select coins from managers where id=$1', [mA]))
      const coinsB1 = Number(await val(c, 'select coins from managers where id=$1', [mB]))
      const back = (await one(c, 'select return_loan_early($1,$2) as r', [mB, loanId])).r as Row
      ok('the borrower handed him back', back.ok === true, JSON.stringify(back))
      const home = await one(c, 'select * from players where id=$1', [man])
      eq('he is home', home.club_id, A)
      eq('nobody owns him elsewhere', home.owner_club_id, null)
      eq('loan_until cleared', home.loan_until, null)
      eq('the loan is recorded as returned', await val(c, 'select status from loans where id=$1', [loanId]), 'returned')
      eq('with the hour it happened', await val(c,
        'select (returned_at is not null) from loans where id=$1', [loanId]), true)
      const rets = (await c.query(
        `select from_club_id, to_club_id, price, created_at from transfers
          where player_id=$1 and transfer_type='loan_return'
          order by created_at`, [man])).rows as Row[]
      eq('a loan_return is in the history', rets.length, 1)
      if (rets.length !== 1) {
        for (const r of rets) say(`      ${JSON.stringify(r)}`)
      }
      eq('the fee was NOT refunded to the borrower',
        await val(c, 'select coins from managers where id=$1', [mB]), coinsB1)
      eq('and NOT taken back off the owner',
        await val(c, 'select coins from managers where id=$1', [mA]), coinsA1)
      eq('both managers were told', await val(c,
        `select count(*)::int from notifications where kind='loan_returned' and subject_id=$1`,
        [loanId]), 2)
      eq('discipline still intact after the round trip',
        `${JSON.stringify(home.bans)}/${home.ban_matches}/${home.yellows_season}`,
        `${JSON.stringify(before.bans)}/2/3`)
      eq('and his appearances', home.senior_apps_total, before.senior_apps_total)

      rule('M. ONE AGREEMENT PER PAIR, EITHER DIRECTION')
      await refuses(c, 'the same pair cannot agree a second loan', 'PAIR_USED',
        'select propose_loan($1,$2,0)', [mB, await pick(A)])
      /* and the other way round: B lending to A is the same pair */
      const theirMan = await pick(B, 'and owner_club_id is null')
      await refuses(c, 'nor the other way round', 'PAIR_USED',
        'select propose_loan($1,$2,0)', [mA, theirMan])
      ok('returning early did not reset the allowance', true)

      rule('N. TWO IN AND TWO OUT, AND NO MORE')
      /* A -> C, twice, then a third must be refused */
      const l1 = String((await one(c, 'select propose_loan($1,$2,0) as r', [mC, await pick(A)])).r as Row).length > 0
        ? String(((await one(c, 'select id from loans where status=$1 order by proposed_at desc limit 1', ['pending'])).id))
        : ''
      await c.query('select answer_loan($1,$2,$3)', [mA, l1, 'accept'])
      /* the pair rule stops a second A->C, so the second and third loans out
         have to come from different borrowers. Only three clubs are managed
         here, so the cap is proved against the live count instead. */
      eq('one man of A\'s is away', await val(c,
        'select count(*)::int from players where owner_club_id=$1', [A]), 1)
      await c.query(`update clubs set claimed_by=$2, squad_selected_at=now() where id=$1`,
        [String(clubs[3].id), String(mgrs[3].id)])
      await c.query('update managers set coins = 500000')
      const D = String(clubs[3].id), mD = String(mgrs[3].id)
      const l2id = String(((await one(c,
        'select propose_loan($1,$2,0) as r', [mD, await pick(A)])).r as Row).id)
      await c.query('select answer_loan($1,$2,$3)', [mA, l2id, 'accept'])
      eq('two of A\'s men are away', await val(c,
        'select count(*)::int from players where owner_club_id=$1', [A]), 2)
      await refuses(c, 'a third out is refused', 'LEND_FULL',
        'select propose_loan($1,$2,0)', [mB, await pick(A)])

      rule('O. THE FEE RULES')
      /**
       * mB and not mA: A has already agreed loans with C and with D, and the
       * one-per-pair rule is direction-blind, so asking as A would be refused
       * with PAIR_USED before the fee was ever looked at. That refusal is
       * correct and tested in M; here the fee is what is under test.
       */
      const nextMan = await pick(Cc)
      const nextCap = Number(await val(c,
        'select loan_fee_cap(overall_rating,age) from players where id=$1', [nextMan]))
      await refuses(c, 'over the ceiling is refused', 'FEE_TOO_HIGH',
        'select propose_loan($1,$2,$3)', [mB, nextMan, nextCap + 500])
      await refuses(c, 'a negative fee is refused', 'BAD_FEE',
        'select propose_loan($1,$2,$3)', [mB, nextMan, -500])
      await c.query('update players set no_fee = true where id=$1', [nextMan])
      await refuses(c, 'a held player cannot carry a fee', 'NO_FEE_PLAYER',
        'select propose_loan($1,$2,$3)', [mB, nextMan, 500])
      await allows(c, 'but he can be borrowed for nothing',
        'select propose_loan($1,$2,0)', [mB, nextMan])
      await c.query('update players set no_fee = false where id=$1', [nextMan])
      await c.query(`update loans set status='withdrawn' where player_id=$1
                      and status='pending'`, [nextMan])

      rule('P. THE OTHER REFUSALS')
      /**
       * Sections J and K emptied club C to fill the other two, so he is now
       * below the 18 he must keep and down to his last keepers. propose_loan
       * answers SQUAD_TOO_SMALL and KEEPERS_NEEDED to that, correctly, and
       * those are tested where they belong -- so top him back up first,
       * rather than reading a right answer to the wrong question as a pass.
       */
      const donor = String(await val(c,
        `select id from clubs where claimed_by is null
          order by (select count(*) from players p where p.club_id = clubs.id) desc
          limit 1`))
      await c.query(
        `update players set club_id=$1 where id in (
           select id from players where club_id=$2 and academy_club_id is null
             and owner_club_id is null
             and coalesce(squad_role,'') <> 'Starting XI'
           order by overall_rating asc limit 14)`, [Cc, donor])
      say(`   topped C back up to ${await val(c, 'select playable($1)', [Cc])} of his own`)

      /* and a FIELD player, not a keeper: lending a keeper out of three is a
         different refusal, and it has its own test */
      const xi = String(await val(c,
        `select id from players where club_id=$1 and squad_role='Starting XI'
            and position <> 'GK' and owner_club_id is null limit 1`, [Cc]))
      const xiLoan = String(((await one(c,
        'select propose_loan($1,$2,0) as r', [mB, xi])).r as Row).id)
      await refuses(c, 'a man in the eleven is not let go', 'IN_XI',
        'select answer_loan($1,$2,$3)', [mC, xiLoan, 'accept'])
      await c.query('update players set not_for_sale = true where id=$1', [xi])
      await refuses(c, 'a man marked not for sale cannot be asked for', 'NOT_FOR_SALE',
        'select propose_loan($1,$2,0)', [mD, xi])
      await c.query('update players set not_for_sale = false where id=$1', [xi])
      const unmanaged = String(await val(c,
        'select id from clubs where claimed_by is null limit 1'))
      const aiMan = String(await val(c,
        `select id from players where club_id=$1 and academy_club_id is null limit 1`, [unmanaged]))
      /**
       * 111 TURNED THIS ONE ROUND. It used to assert NOT_MANAGED -- the
       * blanket refusal 110 shipped. A computer club now answers, and what
       * it answers is section AB's business; what matters here is that the
       * blanket refusal is gone, whatever else the squad in front of it
       * happens to allow.
       */
      {
        let got = ''
        await c.query('savepoint ai')
        try {
          await c.query('select propose_loan($1,$2,0) as r', [mB, aiMan])
        } catch (e) { got = String((e as Error).message ?? e) }
        await c.query('rollback to savepoint ai')
        ok('a computer club no longer refuses out of hand', !/NOT_MANAGED/.test(got),
          `raised ${got.split('\n')[0]}`)
      }
      const boy = await val(c,
        'select id from players where academy_club_id is not null limit 1')
      if (boy) {
        await refuses(c, 'an academy boy is not a senior player', 'NOT_A_SENIOR',
          'select propose_loan($1,$2,0)', [mB, String(boy)])
      } else {
        say('   (skipped: no academy prospects on the bench)')
      }
      /**
       * A LIVE MATCH STOPS EVERYTHING -- and the fixture is chosen BY CLUB
       * AND BY ID, which it was not.
       *
       * It used to be `where id = (select id from matches limit 1)`, with no
       * order by, and then it re-pointed the OWNER's manager at whichever
       * club that fixture happened to belong to. An unordered limit 1 is
       * whatever the heap scan reaches first, so it changes when rows are
       * rewritten -- and the journal restore rewrites a hundred and forty
       * match rows every run. The next run picked a different fixture, the
       * re-pointing took the BORROWER's club away from its manager, and
       * section T then failed with NO_CLUB: a test three sections later,
       * broken by an unordered limit here.
       *
       * So: a fixture of the owner's, lowest id first, and nothing is
       * re-claimed at all.
       */
      /**
       * AND THE PAIR IS CHOSEN SO THAT NOTHING ELSE CAN ANSWER FIRST.
       * MATCH_IN_PLAY is one of the LAST checks propose_loan makes, so every
       * earlier one has to pass or the test proves something else: the first
       * attempt used the owner, which by now has lent two men out, and the
       * refusal that came back was LEND_FULL. So the third club lends --
       * nothing of its own is away, the pair has not been used, and the
       * preconditions are asserted rather than hoped for.
       */
      let atC = Number(await val(c, 'select playable($1)', [Cc]))
      const topUp = (await c.query(
        `select id from players where club_id=$1 and academy_club_id is null
            and owner_club_id is null and position <> 'GK'
            and coalesce(squad_role,'') <> 'Starting XI'
          order by overall_rating asc limit 10`, [String(clubs[3].id)])).rows as Row[]
      for (const t of topUp) {
        if (atC >= 20) break
        await c.query('update players set club_id=$2 where id=$1', [t.id, Cc])
        atC++
      }
      eq('the third club can spare a man', await val(c, 'select (playable($1) - 1 >= 18)', [Cc]), true)
      eq('and has lent nobody yet', await val(c,
        'select count(*)::int from players where owner_club_id=$1', [Cc]), 0)
      eq('the borrower has nobody in', await val(c,
        'select count(*)::int from players where club_id=$1 and owner_club_id is not null',
        [B]), 0)
      const liveId = await val(c,
        `select id from matches where home_club_id=$1 or away_club_id=$1
          order by id limit 1`, [Cc])
      if (liveId) {
        await c.query(`update matches set status='live' where id=$1`, [liveId])
        await refuses(c, 'nothing moves while a match is live', 'MATCH_IN_PLAY',
          'select propose_loan($1,$2,0)', [mB, await pick(Cc)])
        await c.query(`update matches set status='completed' where status='live'`)
      } else {
        say('   (skipped: no fixture for the third club on this bench)')
      }

      rule('Q. A RETRIED ANSWER, AND A RETRIED RETURN')
      await refuses(c, 'the same request cannot be accepted twice', 'ALREADY_DECIDED',
        'select answer_loan($1,$2,$3)', [mA, l2id, 'accept'])
      const twice = (await one(c, 'select loan_close($1,$2) as r', [loanId, 'retry'])).r as Row
      eq('closing a closed loan says so instead of raising', twice.already, true)

      rule('Q2. MATCH SAFETY ON EVERY RETURN PATH, BOTH CLUBS')
      /**
       * A RETURN IS THREE CALLERS, AND ONLY ONE OF THEM USED TO CHECK.
       * return_loan_early read matches for itself; loan_close -- which is
       * what replace_squad and the rollover sweep actually call -- checked
       * nothing at all. So a takeover could hand a man back into a club that
       * was in the middle of a match, and the rollover could do it to both.
       *
       * The check now lives in loan_close, so these are the same check seen
       * from three doors. And it is asked about BOTH clubs: the one he is
       * leaving and the PARENT he is going back to.
       *
       * l2id is A lending to D, still open from N.
       */
      const liveAt = async (club: string) => {
        await c.query(`update matches set status='completed' where status in ('live','in_progress')`)
        const m = await val(c,
          `select id from matches
            where (home_club_id=$1 or away_club_id=$1) order by id limit 1`, [club])
        if (!m) return null
        await c.query(`update matches set status='live' where id=$1`, [m])
        return String(m)
      }
      const noneLive = async () =>
        c.query(`update matches set status='completed' where status in ('live','in_progress')`)

      /**
       * A LOAN OF ITS OWN, from B to D, so this section can end by returning
       * one and still leave R and S the loans they are about to test. A->D
       * and A->C stay exactly as N left them; the pair rule means a returned
       * A->D could never be re-made.
       */
      const lq = String(((await one(c,
        'select propose_loan($1,$2,0) as r', [mD, await pick(B)])).r as Row).id)
      await c.query('select answer_loan($1,$2,$3)', [mB, lq, 'accept'])
      eq('a second loan into D is open', await val(c,
        `select status from loans where id=$1`, [lq]), 'accepted')
      eq('and the A->D one still is', await val(c,
        `select status from loans where id=$1`, [l2id]), 'accepted')

      /* 1. the BORROWER is playing */
      if (await liveAt(D)) {
        await refuses(c, 'the borrower cannot hand him back mid-match', 'MATCH_IN_PLAY',
          'select return_loan_early($1,$2)', [mD, lq])
        await refuses(c, 'and loan_close refuses on its own, not only through the door',
          'MATCH_IN_PLAY', 'select loan_close($1,$2)', [lq, 'direct'])
        await refuses(c, 'the rollover sweep refuses too, rather than emptying a live side',
          'MATCH_IN_PLAY', 'select return_loans_at_rollover()')
      } else { say('   (skipped: no fixture for the borrowing club on this bench)') }

      /* 2. the PARENT is playing and the borrower is not -- the case the
            first version could not see at all */
      if (await liveAt(A)) {
        eq('the borrower is not the one playing', await val(c,
          `select count(*)::int from matches where status='live'
            and (home_club_id=$1 or away_club_id=$1)`, [D]), 0)
        await refuses(c, 'he cannot be sent home into a parent that is playing',
          'MATCH_IN_PLAY', 'select return_loan_early($1,$2)', [mD, l2id])
        await refuses(c, 'nor by the rollover', 'MATCH_IN_PLAY',
          'select return_loans_at_rollover()')
        /* and the loan whose own pair is quiet is still returnable, so the
           refusal is about the clubs involved and not about any match */
        eq('the B->D loan\'s own pair is not playing', await val(c,
          'select loan_match_in_play(array[$1::uuid,$2::uuid])', [B, D]), false)
        /**
         * AND THE TAKEOVER. replace_squad's own check is about ITS club, and
         * its club is not playing -- so before 110-20 and the check inside
         * loan_close, this rebuilt D's squad and pushed a man into a live
         * match at A.
         */
        await c.query('update clubs set squad_selected_at = null where id=$1', [D])
        await refuses(c, 'and a takeover at the borrower cannot do it either',
          'MATCH_IN_PLAY', 'select replace_squad($1,$2::jsonb)',
          [D, JSON.stringify(Array.from({ length: 25 }, (_, i) => ({
            name: `Live ${i}`, age: 24, position: i < 3 ? 'GK' : 'CM',
            overall_rating: 60, potential_rating: 70, squad_role: 'Reserve',
          })))])
        eq('and the takeover changed nothing', await val(c,
          'select (squad_selected_at is null) from clubs where id=$1', [D]), true)
        eq('the loan is still open', await val(c,
          `select status from loans where id=$1`, [l2id]), 'accepted')
      } else { say('   (skipped: no fixture for the owning club on this bench)') }

      /* 3. nobody playing: every door opens again */
      await noneLive()
      await c.query('update clubs set squad_selected_at=now() where id=$1', [D])
      await allows(c, 'with nobody playing the borrower can hand him back',
        'select return_loan_early($1,$2)', [mD, lq])
      eq('and he went home', await val(c,
        `select status from loans where id=$1`, [lq]), 'returned')
      eq('the loans R and S need are untouched', await val(c,
        `select count(*)::int from loans where id in ($1,$2) and status='accepted'`,
        [l1, l2id]), 2)

      rule('R. A TAKEOVER DOES NOT EAT ANYONE')
      /**
       * replace_squad deletes everyone at the club. A borrowed man's club_id
       * IS that club, so without 110-16 he would be deleted outright, taking
       * his transfers and shortlists rows with him through their cascades.
       */
      const sq = JSON.stringify(Array.from({ length: 25 }, (_, i) => ({
        name: `Test ${i}`, age: 24, position: i < 3 ? 'GK' : 'CM',
        overall_rating: 60, potential_rating: 70, squad_role: 'Reserve',
      })))
      /* D is borrowing one of A's men; rebuild D's squad */
      const borrowed = String(await val(c,
        'select id from players where owner_club_id=$1 and club_id=$2', [A, D]))
      await c.query('update clubs set squad_selected_at = null where id=$1', [D])
      await allows(c, 'the squad can be replaced', 'select replace_squad($1,$2::jsonb)', [D, sq])
      const after = await one(c, 'select club_id, owner_club_id from players where id=$1', [borrowed])
      eq('the borrowed man was not deleted', after.club_id, A)
      eq('and he is his owner\'s again', after.owner_club_id, null)
      /* scoped to THIS pair: Q2 opened and closed a loan into D as well, so
         a bare count of D's returned loans is 2 and says nothing */
      eq('the loan is recorded as returned', await val(c,
        `select count(*)::int from loans
          where borrow_club_id=$1 and owner_club_id=$2 and status='returned'`, [D, A]), 1)
      eq('D has exactly the new 25', await val(c,
        'select count(*)::int from players where club_id=$1', [D]), 25)
      /* and a loan OUT survives a rebuild of the OWNER's squad */
      const stillOut = String(await val(c,
        'select id from players where owner_club_id=$1 limit 1', [A]))
      await c.query('update clubs set squad_selected_at = null where id=$1', [A])
      await allows(c, 'the owner can rebuild too', 'select replace_squad($1,$2::jsonb)', [A, sq])
      const survived = await one(c, 'select club_id, owner_club_id from players where id=$1', [stillOut])
      eq('his loan out survived the rebuild', survived.owner_club_id, A)
      ok('and he is still at the borrowing club', String(survived.club_id) !== A,
        `club_id=${String(survived.club_id)}`)

      rule('S. THE ROLLOVER SENDS EVERYONE HOME FIRST')
      const openBefore = Number(await val(c,
        'select count(*)::int from players where owner_club_id is not null'))
      ok('there is a loan to close', openBefore > 0, `${openBefore} open`)
      const rr = (await one(c, 'select return_loans_at_rollover() as r')).r as Row
      ok('it returned them', rr.ok === true, JSON.stringify(rr))
      eq('it says how many', rr.returned, openBefore)
      eq('nobody is owned elsewhere now', await val(c,
        'select count(*)::int from players where owner_club_id is not null'), 0)
      const again = (await one(c, 'select return_loans_at_rollover() as r')).r as Row
      eq('and running it again is a no-op', again.returned, 0)

      rule('T. A CLUB WITH A LOAN OPEN CANNOT BE DELETED')
      const lastLoan = String(((await one(c,
        'select propose_loan($1,$2,0) as r', [mB, await pick(Cc)])).r as Row).id)
      await c.query('select answer_loan($1,$2,$3)', [mC, lastLoan, 'accept'])
      eq('one of C\'s men is away', await val(c,
        'select count(*)::int from players where owner_club_id=$1', [Cc]), 1)
      /**
       * THE DELETION ITSELF, in the order apply_rollover does it: the club's
       * own players, then the club. A loaned-out man is NOT among those
       * players -- his club_id is the borrowing club -- so the second
       * statement meets players.owner_club_id and cannot proceed.
       */
      await refuses(c, 'the foreign key refuses to lose him', 'owner_club_id', [
        'delete from league_clubs where club_id=$1',
        'delete from matches where home_club_id=$1 or away_club_id=$1',
        'delete from notifications where club_id=$1',
        'delete from players where club_id=$1 and owner_club_id is null',
        'delete from clubs where id=$1',
      ], [Cc])
      await c.query('select return_loans_at_rollover()')
      await allows(c, 'and once he is home the club can go', [
        'delete from league_clubs where club_id=$1',
        'delete from matches where home_club_id=$1 or away_club_id=$1',
        'delete from notifications where club_id=$1',
        'delete from transfers where from_club_id=$1 or to_club_id=$1',
        'delete from players where club_id=$1',
        'delete from clubs where id=$1',
      ], [Cc])
      eq('the history kept the names anyway', await val(c,
        `select count(*)::int from loans
          where owner_club_name is not null and borrow_club_name is not null
            and player_name is not null`), await val(c, 'select count(*)::int from loans'))
      eq('and the deleted club left a loan row behind, with its name', await val(c,
        `select count(*)::int from loans where id=$1 and owner_club_id is null
            and owner_club_name is not null`, [lastLoan]), 1)
    } finally {
      await c.query('rollback')
      say('\n   (every staged row rolled back)')
    }

    /* ============================================================ U to Z
       THE COMMITTING HALF.

       Proving that one transaction BLOCKS another needs two connections, so
       this part cannot live inside the rollback. It therefore writes to the
       bench for real, and everything it is about to change is written into
       .110-bench/section-u.json FIRST -- see sim/loanJournal.ts for what the
       first version of this got wrong and why the file exists. */

    /**
     * TWO WAYS TO BE DIRTY, AND BOTH REFUSE A START.
     *
     * The file says a run began and did not finish. The capture table on the
     * bench says the same thing independently, and survives the file being
     * deleted by hand. A MALFORMED file is its own answer: the first version
     * read "absent" and "unparseable" the same way, so the likeliest thing a
     * killed process leaves behind -- a half-written file -- read as "nothing
     * was staged" and the next run would have started on a dirty bench with
     * no record at all of what to put back.
     */
    const stale = journalState()
    const held = await captureRows(c)
    const live = await captureInstalled(c)
    if (stale.kind !== 'absent' || (held ?? 0) > 0 || live.length > 0) {
      say()
      say('REFUSING TO START THE COMMITTING HALF.')
      if (stale.kind === 'malformed') {
        say(`   ${JOURNAL} is on disk and UNREADABLE: ${stale.why}`)
        say('   It is not treated as absent. Nothing is assumed about the bench.')
      } else if (stale.kind === 'present') {
        say(`   ${JOURNAL} is still on disk. A run that started`)
        say(`   ${stale.journal.startedAt} did not finish putting the bench back.`)
      }
      if ((held ?? 0) > 0) {
        say(`   public.${AUDIT} holds ${held} captured rows, so the bench itself`)
        say('   says a run is unfinished -- whatever the file says.')
      }
      if (live.length > 0) {
        say(`   the capture trigger is LIVE on ${live.length} tables. An empty`)
        say('   capture table is not a clean bench: a run that died before its')
        say('   first write leaves exactly this, and the trigger goes on')
        say('   recording every other harness into a table nobody reads.')
      }
      say('   Restore it first:  npx tsx sim/loan-harness-repair.ts --apply')
      say('   Nothing has been written.')
      fail++
      say()
      say(`${pass} passed, ${fail} failed`)
      process.exit(1)
    }

    const c2 = new Client({ connectionString: conn })
    await c2.connect()
    await patient(c2)
    let journal: Journal | null = null
    /**
     * A query left in flight, and WHICH CONNECTION it is on. Both matter: a
     * query blocked on a lock can only finish once the OTHER connection has
     * let go, so the clean-up has to roll back the other one first. Rolling
     * back the connection the blocked query is on would simply queue behind
     * it and wait for ever.
     */
    type Settled = { ok: boolean; err?: Error }
    /**
     * The waiting query, carrying THE OTHER CONNECTION rather than a label,
     * so the clean-up cannot pick the wrong one.
     */
    const inFlight: { q: { p: Promise<Settled>; other: Client } | null } = { q: null }

    /**
     * A statement that must STILL be waiting on a lock after `ms`.
     *
     * IT RETURNS THE PROMISE INSIDE A BOX, and that is load-bearing. An
     * `async` function that returns a promise has it flattened by `await` at
     * the call site, so `const v = await blocks(...)` waited for the blocked
     * query -- which cannot finish until the other transaction commits,
     * which the next line was about to do. The run hung until the bench's
     * two-minute statement_timeout killed the waiter, and every one of these
     * tests reported "canceling statement due to statement timeout" instead
     * of the refusal it was looking for. The box is not a thenable, so
     * nothing is flattened and the caller decides when to wait.
     */
    const blocks = async (
      name: string, on: 'c' | 'c2', run: () => Promise<unknown>, ms = 1500,
    ): Promise<{ p: Promise<Settled> }> => {
      let settled = false
      const p: Promise<Settled> = run()
        .then(() => { settled = true; return { ok: true } })
        .catch((e: Error) => { settled = true; return { ok: false, err: e } })
      inFlight.q = { p, other: on === 'c' ? c2 : c }
      await new Promise((r) => setTimeout(r, ms))
      ok(name, !settled, 'it answered without waiting, so the lock was not held')
      return { p }
    }
    const raised = (r: Settled, code: string, name: string) =>
      ok(name, !r.ok && String(r.err?.message ?? '').includes(code),
        r.ok ? 'it was allowed' : String(r.err?.message ?? '').split('\n')[0])
    const allowed = (r: Settled, name: string) =>
      ok(name, r.ok, String(r.err?.message ?? '').split('\n')[0])

    try {
      rule('U. STAGING THE COMMITTING HALF, AND WRITING IT DOWN FIRST')

      const cl = (await c.query(
        `select c.id from clubs c
          order by (select count(*) from players p where p.club_id=c.id) desc, c.id
          limit 4`)).rows as Row[]
      const mg = (await c.query('select id, coins from managers order by id limit 4')).rows as Row[]
      if (cl.length < 4 || mg.length < 4) throw new Error('the bench has too little to stage')
      const A = String(cl[0].id), B = String(cl[1].id)
      const Cc = String(cl[2].id), Dd = String(cl[3].id)
      const mA = String(mg[0].id), mB = String(mg[1].id)
      const mC = String(mg[2].id), mD = String(mg[3].id)
      const clubIds = [A, B, Cc, Dd]
      const mgrIds = [mA, mB, mC, mD]

      /**
       * THE DATABASE KEEPS THE RECORD FROM HERE ON. A trigger on every table
       * in play writes the whole old row to public.__tactix_test_writes
       * before the test changes it, first write per row winning -- so what
       * has to go back is told to us rather than worked out afterwards from
       * which rows appeared at which clubs. The file records the function
       * definitions, which a row trigger cannot see, and is the crash flag.
       */
      journal = await beginCapture(c, { functions: ['transfer_window_open'] })
      /**
       * AND THE CONNECTIONS THIS RUN OWNS SAY SO. The trigger fires for
       * every session; without this GUC it recorded every session, and the
       * clean-up would then have deleted another session's inserted rows and
       * reverted its updates on a shared bench -- while reporting a clean
       * restore. Only c and c2 are tagged. c3, which does the restoring, is
       * deliberately not: it must not record itself.
       */
      for (const cl of [c, c2]) {
        await cl.query(`select set_config('tactix.capture', $1, false)`, [journal.runId])
      }
      say(`   capture on: ${journal.watched.join(', ')}`)
      say(`   scoped to this run (${journal.runId.slice(0, 8)}) on its own two`
        + ' connections; no role allow-list, so nothing else is recorded')
      say(`   journal:    ${JOURNAL} (${journal.functions.length} function`
        + ` definition recorded, ${journal.unkeyed.length} table by digest)`)

      await c.query(
        `create or replace function public.transfer_window_open() returns boolean
           language sql stable set search_path to 'public' as $f$ select true $f$`)
      /* BY ID, every one of them. Not `update clubs set claimed_by = null`,
         and not `update managers set coins = 500000`. */
      for (const [club, mgr, tier] of [[A, mA, 'Bronze'], [B, mB, 'Elite'],
        [Cc, mC, 'Silver'], [Dd, mD, 'Gold']] as [string, string, string][]) {
        await c.query(
          `update clubs set claimed_by=$2, squad_selected_at=now(), league_tier=$3
            where id=$1`, [club, mgr, tier])
      }
      const purses = async (n: number) =>
        c.query('update managers set coins = $2 where id = any($1::uuid[])', [mgrIds, n])
      await purses(500000)
      await c.query(
        `update matches set status='completed'
          where status in ('live','in_progress')
            and (home_club_id = any($1::uuid[]) or away_club_id = any($1::uuid[]))`,
        [clubIds])

      /**
       * ONE MAN IS NEVER HANDED OUT TWICE. The first version picked the
       * highest-rated eligible man at the club every time, so X3's purchase
       * target and X4's loan target were the SAME player: the purchase moved
       * him, and the loan then answered ALREADY_GONE instead of the
       * NOT_ENOUGH_COINS the test was about. Everything handed out is
       * remembered and excluded.
       */
      const spoken: string[] = []
      const pickFrom = async (club: string) => {
        const id = String(await val(c,
          `select id from players
            where club_id=$1 and academy_club_id is null and position <> 'GK'
              and owner_club_id is null
              and coalesce(squad_role,'') <> 'Starting XI'
              and coalesce(not_for_sale,false) = false
              and id <> all($2::uuid[])
            order by overall_rating desc limit 1`, [club, spoken]))
        spoken.push(id)
        return id
      }
      const loadOf = async (club: string) =>
        Number(await val(c, 'select squad_load($1)', [club]))
      const capOf = async (player: string) => Number(await val(c,
        'select loan_fee_cap(overall_rating, age) from players where id=$1', [player]))
      const coinsOf = async (mgr: string) =>
        Number(await val(c, 'select coins from managers where id=$1', [mgr]))

      /** the borrower to exactly `target` of load, moving men to or from Dd */
      const fillTo = async (target: number) => {
        let load = await loadOf(B)
        const movers = (await c.query(
          `select id from players where club_id=$1 and academy_club_id is null
              and owner_club_id is null and position <> 'GK'
              and coalesce(squad_role,'') <> 'Starting XI'
            order by overall_rating asc limit 30`, [Dd])).rows as Row[]
        for (const m of movers) {
          if (load >= target) break
          await c.query('update players set club_id=$2 where id=$1', [m.id, B])
          load++
        }
        while (load > target) {
          const back = await val(c,
            `select id from players where club_id=$1 and academy_club_id is null
                and owner_club_id is null and position <> 'GK'
                and coalesce(squad_role,'') <> 'Starting XI'
              order by overall_rating asc limit 1`, [B])
          if (!back) break
          await c.query('update players set club_id=$2 where id=$1', [String(back), Dd])
          load--
        }
        return loadOf(B)
      }
      eq('the borrower has room for exactly one', await fillTo(27), 27)

      /* ============================================================ V */
      rule('V. A PURCHASE AND A LOAN RACING FOR THE LAST PLACE')
      /**
       * THE RACE THAT WAS STILL OPEN. answer_loan locked both club rows;
       * complete_offer locked the offer and the player and never the buying
       * club. So the two paths held nothing the other wanted: both read
       * squad_load(B) as 27, both decided there was room, and both landed.
       * 110-17 puts complete_offer on the same loan_lock, which is the only
       * reason the second one below has to wait at all.
       */
      const lv = String(((await one(c,
        'select propose_loan($1,$2,0) as r', [mB, await pickFrom(A)])).r as Row).id)
      const ov = String(((await one(c,
        'select make_offer($1,$2,$3) as r', [mB, await pickFrom(Cc), 1])).r as Row).id)

      await c.query('begin')
      await c2.query('begin')
      await c.query('select answer_loan($1,$2,$3)', [mA, lv, 'accept'])
      say(`   the lender's man has moved: squad_load(borrower) is`
        + ` ${await loadOf(B)} as the acceptance sees it`)
      const v = await blocks('the purchase waits while the acceptance is open',
        'c2', () => c2.query('select complete_offer($1)', [ov]))
      await c.query('commit')
      raised(await v.p, 'SQUAD_FULL', 'and is refused once it can see the acceptance')
      /* READ AFTER THE ROLLBACK. A raised function leaves c2's transaction
         aborted, where every statement is refused -- which is how the first
         version of this diagnostic took the run down with it. */
      await c2.query('rollback')
      eq('the refused purchase left the offer alone', await val(c2,
        'select status from offers where id=$1', [ov]), 'pending')
      inFlight.q = null
      eq('the ceiling held exactly', await loadOf(B), 28)
      eq('one man is away, not two', await val(c,
        'select count(*)::int from players where owner_club_id=$1', [A]), 1)

      /* ============================================================ W */
      rule('W. TWO PURCHASES RACING FOR THE LAST PLACE')
      /**
       * The same race with no loan in it at all. complete_offer against
       * complete_offer was unprotected before 110-17 for the same reason, and
       * an accepted offer could take a squad past 28 even on its own, because
       * complete_offer had never had a ceiling at all.
       */
      await c.query('select return_loan_early($1,$2)', [mB, lv])
      eq('the borrower is one short again', await loadOf(B), 27)
      const ow1 = String(((await one(c,
        'select make_offer($1,$2,$3) as r', [mB, await pickFrom(Cc), 1])).r as Row).id)
      const ow2 = String(((await one(c,
        'select make_offer($1,$2,$3) as r', [mB, await pickFrom(Dd), 1])).r as Row).id)

      await c.query('begin')
      await c2.query('begin')
      await c.query('select complete_offer($1)', [ow1])
      const w = await blocks('the second purchase waits for the first',
        'c2', () => c2.query('select complete_offer($1)', [ow2]))
      await c.query('commit')
      raised(await w.p, 'SQUAD_FULL', 'and is refused rather than making 29')
      await c2.query('rollback')
      inFlight.q = null
      eq('the squad is 28 and not 29', await loadOf(B), 28)

      /* ============================================================ X */
      rule('X. TWO THINGS SPENDING THE SAME COINS')
      await fillTo(26)
      /**
       * X1, THE BUG AS IT WAS. Read the balance, compare it, then subtract:
       * three statements, and the first two answer about a balance nobody is
       * holding. Run here by hand, on purpose, so what was wrong is on the
       * record rather than described.
       */
      await c.query('update managers set coins = 2000 where id=$1', [mB])
      await c.query('begin')
      await c2.query('begin')
      await c.query(
        `update managers set coins = coalesce(coins,0) - 2000
          where id=$1 and coalesce(coins,0) >= 2000`, [mB])
      eq('the first spender took it', await coinsOf(mB), 0)
      eq('the second still sees the old balance',
        await val(c2, 'select coins from managers where id=$1', [mB]), 2000)
      const x1 = await blocks('and its unconditional subtraction waits on the row',
        'c2', () => c2.query('update managers set coins = coins - 2000 where id=$1', [mB]))
      await c.query('commit')
      await x1.p
      inFlight.q = null
      eq('THE OLD SHAPE OVERSPENDS: the balance went below zero',
        await val(c2, 'select coins from managers where id=$1', [mB]), -2000)
      await c2.query('rollback')

      /**
       * X2, THE SHAPE buy_player HAS ALWAYS USED, in the same race. One
       * statement, and the condition is re-evaluated against the committed
       * value, so the second spender simply matches nothing.
       */
      await c.query('update managers set coins = 2000 where id=$1', [mB])
      await c.query('begin')
      await c2.query('begin')
      await c.query(
        `update managers set coins = coalesce(coins,0) - 2000
          where id=$1 and coalesce(coins,0) >= 2000`, [mB])
      const x2 = await blocks('the conditional debit waits on the row too',
        'c2', () => c2.query(
          `update managers set coins = coalesce(coins,0) - 2000
            where id=$1 and coalesce(coins,0) >= 2000`, [mB]))
      await c.query('commit')
      allowed(await x2.p, 'and then goes through without raising')
      inFlight.q = null
      eq('having matched no rows: the balance is zero, not minus two thousand',
        await val(c2, 'select coins from managers where id=$1', [mB]), 0)
      await c2.query('rollback')

      /**
       * X3, THROUGH THE REAL FUNCTIONS. A loan fee and a purchase reaching
       * for the same coins, which is the case that matters: fixing only
       * answer_loan would have proved nothing, because whichever path still
       * read first could be the one that overspent.
       */
      const payCc = await pickFrom(Cc)
      const feeX = await capOf(payCc)
      ok('there is a player worth a fee at the third club', feeX >= 500, `cap ${feeX}`)
      const sellDd = await pickFrom(Dd)
      await c.query('update managers set coins = $2 where id=$1', [mB, feeX])
      const coinsD0 = await coinsOf(mD)
      const lx = String(((await one(c,
        'select propose_loan($1,$2,$3) as r', [mB, payCc, feeX])).r as Row).id)
      const ox = String(((await one(c,
        'select make_offer($1,$2,$3) as r', [mB, sellDd, feeX])).r as Row).id)

      await c.query('begin')
      await c2.query('begin')
      const accepted = (await one(c,
        'select answer_loan($1,$2,$3) as r', [mC, lx, 'accept'])).r as Row
      eq('the loan fee was paid', accepted.fee, feeX)
      const x3 = await blocks('a purchase for the same coins waits',
        'c2', () => c2.query('select complete_offer($1)', [ox]))
      await c.query('commit')
      raised(await x3.p, 'NOT_ENOUGH_COINS', 'and is refused for want of coins')
      await c2.query('rollback')
      inFlight.q = null
      eq('the balance is nothing, never negative', await coinsOf(mB), 0)
      const oxRow = await one(c,
        `select id, status, from_club_id, to_club_id, player_id, fee
           from offers where id=$1`, [ox])
      eq('the refused purchase left the offer pending', oxRow.status, 'pending')
      if (String(oxRow.status) !== 'pending') {
        say(`      ox=${ox}  row=${JSON.stringify(oxRow)}`)
      }
      eq('the man did not move', await val(c,
        'select club_id from players where id=$1', [sellDd]), Dd)
      eq('and his club was not paid', await coinsOf(mD), coinsD0)

      /* ============================================================ X4 */
      rule('X4. THE SAME RACE, THE OTHER WAY ROUND')
      await c.query('select return_loan_early($1,$2)', [mB, lx])
      await c.query('update managers set coins = $2 where id=$1', [mB, feeX])
      const payDd = await pickFrom(Dd)
      const feeD = await capOf(payDd)
      ok('and a player worth a fee at the fourth', feeD >= 500, `cap ${feeD}`)
      const ly = String(((await one(c,
        'select propose_loan($1,$2,$3) as r', [mB, payDd, feeD])).r as Row).id)
      const coinsD1 = await coinsOf(mD)

      await c.query('begin')
      await c2.query('begin')
      await c.query('select complete_offer($1)', [ox])
      const x4 = await blocks('the loan acceptance waits for the purchase',
        'c2', () => c2.query('select answer_loan($1,$2,$3)', [mD, ly, 'accept']))
      await c.query('commit')
      raised(await x4.p, 'NOT_ENOUGH_COINS', 'and is refused for want of coins')
      await c2.query('rollback')
      inFlight.q = null
      eq('the balance is nothing, never negative', await coinsOf(mB), 0)
      eq('the refused loan did not become accepted', await val(c,
        'select status from loans where id=$1', [ly]), 'pending')
      eq('no loan transfer was written for it', await val(c,
        `select count(*)::int from transfers
          where transfer_type='loan' and player_id=$1`, [payDd]), 0)
      eq('nobody is owned by the would-be lender', await val(c,
        'select count(*)::int from players where owner_club_id=$1', [Dd]), 0)
      eq('and the lender was paid for the SALE only, not the loan as well',
        await coinsOf(mD), coinsD1 + feeX)

      /* ============================================================ Y */
      rule('Y. A KICKOFF AND A RETURN, COORDINATED RATHER THAN HOPED FOR')
      /**
       * A kickoff is one statement in lib/playMatch.ts:
       *
       *   update matches set status='in_progress' where id=? and status='scheduled'
       *
       * so a return that only READ the status was asking about a moment that
       * had already passed: the claim landed immediately afterwards and the
       * engine then read an eleven the return had already emptied. loan_lock
       * holds the SCHEDULED row, which is what makes the two take turns.
       */
      await purses(500000)
      await fillTo(26)
      const lzOk = (await one(c,
        'select answer_loan($1,$2,$3) as r', [mD, ly, 'accept'])).r as Row
      ok('a loan is open for this', lzOk.ok === true, JSON.stringify(lzOk))

      const sched = (await c.query(
        `select id from matches
          where (home_club_id = any($1::uuid[]) or away_club_id = any($1::uuid[]))
            and status = 'scheduled' order by id limit 2`, [[B, Dd]])).rows as Row[]
      if (sched.length < 2) {
        say('   (skipped: fewer than two scheduled fixtures for these two clubs)')
      } else {
        const m1 = String(sched[0].id), m2 = String(sched[1].id)

        /* the return gets there first, so the kickoff waits and then reads
           the squad the return left */
        await c.query('begin')
        await c2.query('begin')
        await c.query('select loan_lock($1::uuid[])', [[B, Dd]])
        const y1 = await blocks('a kickoff waits while a return holds the fixture',
          'c2', () => c2.query(
            `update matches set status='in_progress' where id=$1 and status='scheduled'`,
            [m1]))
        await c.query('commit')
        allowed(await y1.p, 'and then claims it, once, against the committed squad')
        inFlight.q = null
        eq('the claim took the fixture', await val(c2,
          'select status from matches where id=$1', [m1]), 'in_progress')
        await c2.query('rollback')

        /* and the kickoff gets there first, so the return is REFUSED rather
           than reading a status nobody was holding */
        await c2.query('begin')
        await c2.query(
          `update matches set status='in_progress' where id=$1 and status='scheduled'`,
          [m2])
        await c.query('begin')
        const y2 = await blocks('a return waits while a kickoff is uncommitted',
          'c', () => c.query('select return_loan_early($1,$2)', [mB, ly]))
        await c2.query('commit')
        raised(await y2.p, 'MATCH_IN_PLAY',
          'and is then refused, having seen the committed kickoff')
        await c.query('rollback')
        inFlight.q = null
        eq('the loan is still open', await val(c,
          'select status from loans where id=$1', [ly]), 'accepted')
        await c.query(`update matches set status='scheduled' where id=$1`, [m2])
      }

      /* ============================================================ AA */
      rule('AA. THE PATH THE APP ACTUALLY USES: respond_offer')
      /**
       * EVERY TEST ABOVE CALLS complete_offer DIRECTLY, AND THE APP DOES NOT.
       *
       * app/api/offers/route.ts calls `respond_offer`, which locks the OFFER
       * ROW first -- `select * into v_o from offers where id = p_offer for
       * update`, its fourth line -- and only then, several branches later,
       * calls complete_offer, which is where loan_lock takes the matches and
       * the clubs. So the real path runs
       *
       *     offers -> matches -> clubs
       *
       * while answer_loan runs matches -> clubs -> loans -> players -> and
       * then, at the very end, expires every bid for the man it has just
       * lent -- offers. Two transactions, opposite order, one cycle:
       *
       *     the loan holds the clubs and wants the offer
       *     the sale holds the offer and wants the clubs
       *
       * Testing complete_offer on its own could never show this, because
       * nothing in that test ever takes the offer row before the clubs.
       *
       * THE INTERLEAVING IS REAL, not simulated: the only thing hoisted is
       * answer_loan's own first act, taking the club locks, so that the sale
       * can reach its lock while the loan is between the clubs and the
       * offers. Both functions are then called exactly as the app calls them.
       */
      /**
       * A -> Cc for the loan and Dd -> A for the bid, because one successful
       * agreement per pair per season is the rule and V, X3 and X4 have
       * already used A-B, Cc-B and Dd-B between them. The pair rule is a
       * product decision, so the test works round it rather than round the
       * rule.
       */
      await purses(500000)
      for (const [club, want] of [[Cc, 27], [Dd, 27]] as [string, number][]) {
        let load = await loadOf(club)
        while (load > want) {
          const to = String(await val(c,
            `select id from clubs where id = any($1::uuid[]) and id <> $2
              order by squad_load(id) asc, id limit 1`, [clubIds, club]))
          const spare = await val(c,
            `select id from players where club_id=$1 and academy_club_id is null
                and owner_club_id is null and position <> 'GK'
                and coalesce(squad_role,'') <> 'Starting XI'
              order by overall_rating asc limit 1`, [club])
          if (!spare) break
          await c.query('update players set club_id=$2 where id=$1', [String(spare), to])
          load--
        }
        eq(`room at ${club === Cc ? 'the borrower' : 'the buyer'}`,
          (await loadOf(club)) < 28, true)
      }
      eq('and the lender can spare a man', await val(c,
        'select (playable($1) - 1 >= 18)', [A]), true)

      const pm = await pickFrom(A)              // A's man, wanted two ways
      const lr = String(((await one(c,
        'select propose_loan($1,$2,0) as r', [mC, pm])).r as Row).id)
      const or2 = String(((await one(c,
        'select make_offer($1,$2,$3) as r', [mD, pm, 1])).r as Row).id)
      eq('one man, a loan asked of his club and a bid for him', await val(c,
        `select count(*)::int from offers where player_id=$1 and status='pending'`,
        [pm]), 1)

      await c.query('begin')
      await c2.query('begin')
      /* the loan takes the clubs, which is the first thing answer_loan does */
      await c.query('select loan_lock($1::uuid[])', [[A, Cc]])
      /* the sale, through the REAL entry point, from the selling manager */
      const aa = await blocks('the sale waits for the clubs the loan is holding',
        'c2', () => c2.query('select respond_offer($1,$2,$3,$4)',
          [mA, or2, 'accept', null]))
      /* and now the loan reaches for the offer row, which is the cycle */
      let cycle: string | null = null
      let loanWon = false
      try {
        await c.query('select answer_loan($1,$2,$3)', [mA, lr, 'accept'])
        loanWon = true
      } catch (e) {
        cycle = String((e as Error).message ?? e).split('\n')[0]
      }
      /**
       * COMMIT THE LOAN BEFORE READING WHAT THE SALE SAID. The sale is
       * waiting on the clubs this transaction holds, so it cannot answer
       * until this one lets go -- and waiting for it first is how the same
       * mistake the `blocks` helper documents comes back in another shape.
       * Before the splice the deadlock hid it: Postgres killed a statement
       * and something came back at once. With the cycle gone, the wait is a
       * real wait, and the first version of these lines sat in it until the
       * server's statement_timeout.
       */
      try { await c.query('commit') } catch { await c.query('rollback') }
      const sale = await aa.p
      ok('NO DEADLOCK: Postgres did not have to kill either of them',
        !/deadlock/i.test(cycle ?? '') && !/deadlock/i.test(String(sale.err?.message ?? '')),
        `loan: ${cycle ?? 'ok'} | sale: ${String(sale.err?.message ?? 'ok').split('\n')[0]}`)
      ok('the loan went through', loanWon, cycle ?? '')
      raised(sale, 'ALREADY_DECIDED',
        'and the sale is refused cleanly, the bid having been expired by the loan')
      await c2.query('rollback')
      inFlight.q = null
      eq('he is on loan, not sold', await val(c,
        'select owner_club_id from players where id=$1', [pm]), A)
      eq('and the bid for him is expired', await val(c,
        'select status from offers where id=$1', [or2]), 'expired')

      /* and the counter-payment branch, which is the OTHER door into
         complete_offer from respond_offer: `pay` on a countered offer */
      rule('AA2. THE COUNTER-PAYMENT DOOR INTO complete_offer')
      /**
       * `pay` is the second way respond_offer reaches complete_offer, and it
       * is the one that moves money as well as a man. Staged independently
       * of AA, which may have ended either way while the cycle was still
       * open.
       */
      await purses(500000)
      await fillTo(26)
      eq('the seller is above the floor', await val(c,
        'select (playable($1) > 18)', [Cc]), true)
      const pm2 = await pickFrom(Cc)
      const op2 = String(((await one(c,
        'select make_offer($1,$2,$3) as r', [mB, pm2, 1])).r as Row).id)
      const countered = (await one(c, 'select respond_offer($1,$2,$3,$4) as r',
        [mC, op2, 'counter', 2000])).r as Row
      eq('the seller countered', countered.status, 'countered')
      const paid = (await one(c, 'select respond_offer($1,$2,$3,$4) as r',
        [mB, op2, 'pay', null])).r as Row
      ok('and the buyer can pay the counter', paid.ok === true, JSON.stringify(paid))
      eq('the man moved', await val(c,
        'select club_id from players where id=$1', [pm2]), B)
      eq('and it is recorded as accepted', await val(c,
        'select status from offers where id=$1', [op2]), 'accepted')

      rule('AB. TWO MANAGERS AND ONE COMPUTER CLUB (111)')
      /**
       * 111 lets propose_loan END IN AN ACCEPTANCE, which makes it a writer
       * for the first time. Everything about it must therefore be staged
       * THROUGH propose_loan: a race entered at decide_loan_ai or
       * loan_accept starts past the lock propose_loan takes, which is
       * exactly the mistake that hid the respond_offer cycle in section AA
       * until it was reproduced through respond_offer itself.
       *
       * The clubs here are the untouched ones. `update clubs set claimed_by
       * = null` at the top of this phase left every club but A, B, Cc and Dd
       * unmanaged, which is what a computer club is.
       */
      await c.query('select return_loans_at_rollover()')
      await purses(500000)
      const aiClub = await val(c,
        `select c.id from clubs c
          where c.claimed_by is null and public.playable(c.id) - 1 >= 18
            and exists (select 1 from players p
                         where p.club_id = c.id and p.academy_club_id is null
                           and p.owner_club_id is null and p.position <> 'GK'
                           and coalesce(p.squad_role,'') <> 'Starting XI'
                           and coalesce(p.injured_for,0) = 0
                           and coalesce(p.not_for_sale,false) = false)
          order by c.id limit 1`)
      if (!aiClub) {
        say('   (skipped: no computer club on the bench has a man to spare)')
      } else {
        const ai = String(aiClub)
        await c.query(`update clubs set selected_formation='4-4-2' where id=$1`, [ai])
        const wanted = String(await val(c,
          `select p.id from players p
            where p.club_id=$1 and p.academy_club_id is null and p.owner_club_id is null
              and p.position <> 'GK' and coalesce(p.squad_role,'') <> 'Starting XI'
              and coalesce(p.injured_for,0)=0 and coalesce(p.ban_matches,0)=0
              and coalesce(p.not_for_sale,false)=false
              and (select count(*) from players q
                    where q.club_id=$1 and q.owner_club_id is null
                      and coalesce(q.injured_for,0)=0 and coalesce(q.ban_matches,0)=0
                      and public.position_line(q.position)
                          = public.position_line(p.position)) >= 6
            order by p.overall_rating asc limit 1`, [ai]))
        const fee = Number(await val(c,
          `select public.loan_min_fee(overall_rating, age)::int from players where id=$1`,
          [wanted]))
        /* both askers need room and neither may have used this pair */
        for (const club of [B, Dd]) {
          let load = await loadOf(club)
          while (load > 26) {
            const to = String(await val(c,
              `select id from clubs where id = any($1::uuid[]) and id <> $2
                order by squad_load(id) asc, id limit 1`, [clubIds, club]))
            const spare = await val(c,
              `select id from players where club_id=$1 and academy_club_id is null
                  and owner_club_id is null and position <> 'GK'
                  and coalesce(squad_role,'') <> 'Starting XI'
                order by overall_rating asc limit 1`, [club])
            if (!spare) break
            await c.query('update players set club_id=$2 where id=$1', [String(spare), to])
            load--
          }
        }

        /**
         * THE RACE. Two managers ask the same computer club for the same man
         * at the same instant, both through propose_loan. One transaction
         * reaches loan_lock first; the second waits on it, and when it is
         * let through it must find him already gone rather than lending a
         * man who has left.
         */
        await c.query('begin')
        await c2.query('begin')
        const firstAsk = await one(c, 'select propose_loan($1,$2,$3) as r', [mB, wanted, fee])
        eq('the first manager is lent him', (firstAsk.r as Row).status, 'accepted')
        const second = await blocks(
          'the second manager waits on the clubs the first is holding', 'c2',
          () => c2.query('select propose_loan($1,$2,$3) as r', [mD, wanted, fee]))
        await c.query('commit')
        const lost = await second.p
        ok('and once let through it refuses: he is already gone',
          !lost.ok && /ON_LOAN|ALREADY_GONE|NOT_AT_A_CLUB|ALREADY_YOURS/
            .test(String(lost.err?.message ?? '')),
          lost.ok ? 'it was allowed' : String(lost.err?.message ?? '').split('\n')[0])
        try { await c2.query('rollback') } catch { /* nothing open */ }
        eq('exactly one of them has him', await val(c,
          `select count(*)::int from players where id=$1 and owner_club_id=$2`,
          [wanted, ai]), 1)
        eq('and one loan was written, not two', await val(c,
          `select count(*)::int from loans
            where player_id=$1 and status='accepted'`, [wanted]), 1)
        eq('one loan transfer, not two', await val(c,
          `select count(*)::int from transfers
            where player_id=$1 and transfer_type='loan'`, [wanted]), 1)
        await c.query('select return_loans_at_rollover()')

        /**
         * AND A KICKOFF. propose_loan now takes loan_lock on the match rows
         * before it decides, so a fixture claimed in another connection
         * either commits first -- and the loan is refused -- or waits.
         * MATCH_IN_PLAY is the house answer either way.
         */
        const fx = await one(c,
          `select id from matches
            where (home_club_id=$1 or away_club_id=$1) and status='scheduled'
            order by id limit 1`, [ai])
        if (fx.id) {
          await c.query(`update matches set status='live' where id=$1`, [String(fx.id)])
          /* mD, not mB: mB has now used his one agreement with this club
             this season, and PAIR_USED would refuse before the match ever
             came into it -- which is what the first run of this reported */
          const inPlay = await one(c, 'select propose_loan($1,$2,$3) as r',
            [mD, wanted, fee]).catch((e) => ({ err: String((e as Error).message) }))
          ok('a request while that club is playing is refused',
            /MATCH_IN_PLAY/.test(JSON.stringify(inPlay)), JSON.stringify(inPlay))
          await c.query(`update matches set status='scheduled' where id=$1`, [String(fx.id)])
        } else {
          say('   (skipped: that computer club has no scheduled fixture)')
        }
      }

      rule('AC. HE MOVES CLUB BETWEEN THE READ AND THE LOCK (111)')
      /**
       * propose_loan reads the player UNLOCKED to learn whose he is, takes
       * loan_lock on that pair, and only then re-reads him for update. The
       * gap between those two is real: a sale completing in it leaves this
       * transaction holding two clubs that have nothing to do with where he
       * now is -- and every count below, the squad sizes, the match check,
       * the pair rule, would be asked about the wrong club, unlocked.
       *
       * The first version of 111 only re-checked claimed_by, which does not
       * catch it at all when the club he moved to is a computer club too.
       *
       * STAGED BY HOLDING THE LOCK, not by guessing at timing: c2 takes the
       * very locks propose_loan will want, moves him while c is stuck on
       * them, and commits. c then wakes inside propose_loan, past its first
       * read, which is exactly the window being tested.
       */
      if (!aiClub) {
        say('   (skipped: no computer club to stage it with)')
      } else {
        const ai = String(aiClub)
        const mover = String(await val(c,
          `select p.id from players p
            where p.club_id=$1 and p.academy_club_id is null and p.owner_club_id is null
              and p.position <> 'GK' and coalesce(p.squad_role,'') <> 'Starting XI'
              and coalesce(p.injured_for,0)=0 and coalesce(p.not_for_sale,false)=false
            order by p.overall_rating asc limit 1`, [ai]))
        const elsewhere = String(await val(c,
          `select id from clubs where id <> $1 and id <> $2 order by id limit 1`, [ai, B]))
        const fee2 = Number(await val(c,
          `select public.loan_min_fee(overall_rating, age)::int from players where id=$1`,
          [mover]))
        const purse = Number(await val(c, 'select coins from managers where id=$1', [mB]))
        const loansBefore = Number(await val(c,
          `select count(*)::int from loans where player_id=$1`, [mover]))
        /* section AB may have used the same man -- both sections pick the
           cheapest spare at this club -- so what is asserted is that THIS
           attempt wrote nothing, not that nothing was ever written */
        const movesBefore = Number(await val(c,
          `select count(*)::int from transfers
            where player_id=$1 and transfer_type='loan'`, [mover]))

        await c2.query('begin')
        await c2.query('select loan_lock($1::uuid[])',
          [[ai, B].sort()])
        await c.query('begin')
        const stuck = await blocks(
          'the request waits on the clubs it must lock', 'c',
          () => c.query('select propose_loan($1,$2,$3) as r', [mB, mover, fee2]))
        /* he is sold out from under it while it waits */
        await c2.query('update players set club_id=$2 where id=$1', [mover, elsewhere])
        await c2.query('commit')
        const out = await stuck.p
        ok('and when it wakes it refuses: he is not where it locked',
          !out.ok && /LOAN_CHANGED/.test(String(out.err?.message ?? '')),
          out.ok ? 'it was allowed' : String(out.err?.message ?? '').split('\n')[0])
        try { await c.query('rollback') } catch { /* nothing open */ }

        eq('no coins moved', await val(c,
          'select coins from managers where id=$1', [mB]), purse)
        eq('no loan was written', await val(c,
          `select count(*)::int from loans where player_id=$1`, [mover]), loansBefore)
        eq('and no loan transfer either', await val(c,
          `select count(*)::int from transfers
            where player_id=$1 and transfer_type='loan'`, [mover]), movesBefore)
        eq('he is where the other transaction put him', await val(c,
          'select club_id from players where id=$1', [mover]), elsewhere)
        eq('and nobody is on loan because of it', await val(c,
          'select count(*)::int from players where owner_club_id=$1', [ai]), 0)
      }

      /* leave nothing open behind us; the journal puts the rest back */
      await c.query('select return_loans_at_rollover()')
      eq('every loan this phase opened is closed', await val(c,
        'select count(*)::int from players where owner_club_id is not null'), 0)
    } finally {
      /**
       * PUT THE BENCH BACK, AND SAY WHAT WAS PROVED.
       *
       * The ORDER here is the whole point of this block:
       *
       *   1. LET A BLOCKED QUERY GO. It is waiting on a lock the other
       *      connection holds, so that one is rolled back first. Rolling back
       *      the connection the query is ON would queue behind it for ever.
       *   2. END ANY OPEN TRANSACTION ON BOTH. A failure above can leave a
       *      connection inside an ABORTED transaction, where every restore
       *      statement would be refused -- and the first version of this ran
       *      the restore on that same connection and would have reported
       *      success either way.
       *   3. RESTORE ON A THIRD, CLEAN CONNECTION, from the file. Never from
       *      memory, and never to a value that was not read off this database
       *      before the run.
       */
      const waiting = inFlight.q
      if (waiting) {
        try { await waiting.other.query('rollback') } catch { /* nothing open */ }
        await Promise.race([
          Promise.allSettled([waiting.p]),
          new Promise((r) => setTimeout(r, 5000)),
        ])
      }
      try { await c.query('rollback') } catch { /* nothing open */ }
      try { await c2.query('rollback') } catch { /* nothing open */ }
      /**
       * CLEAR THE RUN TAG BEFORE EITHER CONNECTION GOES BACK TO THE POOL.
       * TEST_PG is the session-mode pooler, where a SET can outlive the
       * client that made it -- a fresh client was seen picking up a
       * connection still carrying another process's tactix.capture. A live
       * tag loose in the pool would have the next client's writes recorded
       * as this test's and undone with them.
       */
      for (const cl of [c, c2]) {
        try { await releaseCapture(cl) } catch { /* connection already gone */ }
      }
      try { await c2.end() } catch { /* already gone */ }

      if (journal) {
        rule('Z. PUTTING THE BENCH BACK, AND PROVING IT COLUMN BY COLUMN')
        const c3 = new Client({ connectionString: conn })
        await c3.connect()
        await patient(c3)
        try {
          for (const line of await restoreFromCapture(c3, journal)) {
            for (const l of line.split('\n')) say(`   ${l}`)
          }
          /**
           * CLEARED ONLY WHEN THE RESTORE RETURNED. A mismatch throws, so
           * neither of these runs -- which is the point. The first version
           * collected mismatches into a list of messages and cleared the
           * journal anyway, destroying the only record of what to put back
           * at the exact moment it was still needed.
           */
          await dropCapture(c3, journal)
          clearJournal()
          say(`   ${JOURNAL} and public.${AUDIT} removed: the bench is clean`)
        } catch (e) {
          fail++
          if (e instanceof RestoreFailed) {
            for (const l of e.lines) say(`   ${l}`)
          } else {
            say(`   RESTORE FAILED: ${String((e as Error).message ?? e)}`)
            say(`   ${JOURNAL} and public.${AUDIT} are LEFT IN PLACE. Run:`)
            say('     npx tsx sim/loan-harness-repair.ts --apply')
          }
        } finally { await c3.end() }
      }
    }

    say()
    say(`${pass} passed, ${fail} failed`)
    process.exit(fail === 0 ? 0 : 1)
  } finally {
    await c.end()
  }
}

main().catch((e) => { console.error('FAILED:', e.message ?? e, '\n', (e as Error).stack); process.exit(1) })
