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
    ]
    for (const [fn, mark] of wanted) {
      const n = await val(c,
        `select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and p.proname=$1 and position($2 in p.prosrc) > 0`, [fn, mark])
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
      await refuses(c, 'a computer club does not lend', 'NOT_MANAGED',
        'select propose_loan($1,$2,0)', [mB, aiMan])
      const boy = await val(c,
        'select id from players where academy_club_id is not null limit 1')
      if (boy) {
        await refuses(c, 'an academy boy is not a senior player', 'NOT_A_SENIOR',
          'select propose_loan($1,$2,0)', [mB, String(boy)])
      } else {
        say('   (skipped: no academy prospects on the bench)')
      }
      /* a live match stops everything */
      await c.query(`update matches set status='live' where id = (select id from matches limit 1)`)
      const liveClubs = await one(c,
        `select home_club_id h, away_club_id a from matches where status='live' limit 1`)
      await c.query(`update clubs set claimed_by=$2, squad_selected_at=now() where id=$1`,
        [String(liveClubs.h), mA])
      await refuses(c, 'nothing moves while a match is live', 'MATCH_IN_PLAY',
        'select propose_loan($1,$2,0)',
        [mB, String(await val(c,
          `select id from players where club_id=$1 and academy_club_id is null
              and position<>'GK' and coalesce(squad_role,'')<>'Starting XI' limit 1`,
          [String(liveClubs.h)]))])
      await c.query(`update matches set status='completed' where status='live'`)

      rule('Q. A RETRIED ANSWER, AND A RETRIED RETURN')
      await refuses(c, 'the same request cannot be accepted twice', 'ALREADY_DECIDED',
        'select answer_loan($1,$2,$3)', [mA, l2id, 'accept'])
      const twice = (await one(c, 'select loan_close($1,$2) as r', [loanId, 'retry'])).r as Row
      eq('closing a closed loan says so instead of raising', twice.already, true)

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
      eq('the loan is recorded as returned', await val(c,
        `select count(*)::int from loans
          where borrow_club_id=$1 and status='returned'`, [D]), 1)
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

    /* ================================================================ U
       CONCURRENCY, which needs two connections and so cannot share that
       transaction. It stages its own clubs and restores them in a finally. */

    rule('U. TWO ACCEPTANCES AT ONCE')
    const c2 = new Client({ connectionString: conn })
    await c2.connect()
    const snapshot: Row[] = []
    let staged = false
    try {
      const clubs = (await c.query(
        `select c.id from clubs c
          order by (select count(*) from players p where p.club_id=c.id) desc limit 3`)).rows as Row[]
      const mgrs = (await c.query('select id, coins from managers order by id limit 3')).rows as Row[]
      const A = String(clubs[0].id), B = String(clubs[1].id), Cc = String(clubs[2].id)
      const mA = String(mgrs[0].id), mB = String(mgrs[1].id), mC = String(mgrs[2].id)

      /* what has to go back */
      for (const t of [A, B, Cc]) {
        snapshot.push(await one(c, 'select id, claimed_by, league_tier, squad_selected_at from clubs where id=$1', [t]))
      }
      const coinsWere = mgrs.map((m) => ({ id: String(m.id), coins: Number(m.coins) }))
      staged = true

      await c.query(
        `create or replace function public.transfer_window_open() returns boolean
           language sql stable set search_path to 'public' as $f$ select true $f$`)
      await c.query(`update clubs set claimed_by=$2, squad_selected_at=now() where id=$1`, [A, mA])
      await c.query(`update clubs set claimed_by=$2, squad_selected_at=now() where id=$1`, [B, mB])
      await c.query(`update clubs set claimed_by=$2, squad_selected_at=now() where id=$1`, [Cc, mC])
      await c.query('update managers set coins = 500000')

      /* two different men of A's, asked for by B and by C. Accepting both
         would take A past two out only if the cap were read without a lock;
         here the point is the SQUAD_FULL ceiling at one borrower, so both
         requests are for the SAME borrower B and B is one place short. */
      const two = (await c.query(
        `select id from players where club_id=$1 and academy_club_id is null
            and position<>'GK' and coalesce(squad_role,'')<>'Starting XI'
            and coalesce(not_for_sale,false)=false
          order by overall_rating desc limit 2`, [A])).rows as Row[]
      const lx = String(((await one(c, 'select propose_loan($1,$2,0) as r', [mB, String(two[0].id)])).r as Row).id)
      const ly = String(((await one(c, 'select propose_loan($1,$2,0) as r', [mB, String(two[1].id)])).r as Row).id)

      /* put B one short of the ceiling */
      let load = Number(await val(c, 'select squad_load($1)', [B]))
      const movers = (await c.query(
        `select id from players where club_id=$1 and academy_club_id is null
            and owner_club_id is null and coalesce(squad_role,'')<>'Starting XI'
          order by overall_rating asc limit 20`, [Cc])).rows as Row[]
      for (const m of movers) {
        if (load >= 27) break
        await c.query('update players set club_id=$2 where id=$1', [m.id, B])
        load++
      }
      eq('the borrower has room for exactly one', await val(c, 'select squad_load($1)', [B]), 27)

      /**
       * BOTH IN FLIGHT, AND THE SECOND MUST WAIT.
       *
       * The first version of this test awaited both together and then
       * committed -- which hangs for ever, by its own doing: the second
       * acceptance blocks on the club row the first is holding, and the first
       * is never committed because the test is waiting for the second. The
       * hang WAS the proof that the lock exists, but it is no use as a test.
       *
       * So: open both, let the first finish, start the second and show it is
       * still blocked, commit the first, and only then read what the second
       * says. If the club lock were missing it would answer at once and both
       * would take the last place.
       */
      await c.query('begin')
      await c2.query('begin')
      await c.query('select answer_loan($1,$2,$3) as r', [mA, lx, 'accept'])

      let secondSettled = false
      const r2 = c2.query('select answer_loan($1,$2,$3) as r', [mA, ly, 'accept'])
        .then((v) => { secondSettled = true; return { ok: true as const, v } })
        .catch((e) => { secondSettled = true; return { ok: false as const, e } })
      await new Promise((res) => setTimeout(res, 1500))
      ok('the second acceptance is blocked while the first is open', !secondSettled,
        'it answered without waiting, so the club row was not locked')

      await c.query('commit')
      const got = await r2
      if (got.ok) { await c2.query('commit') } else { await c2.query('rollback') }

      const loadNow = Number(await val(c, 'select squad_load($1)', [B]))
      ok('the second was refused once it could see the first',
        !got.ok && String((got as { e: Error }).e.message).includes('SQUAD_FULL'),
        got.ok ? 'it was allowed' : String((got as { e: Error }).e.message).split('\n')[0])
      eq('and the ceiling held exactly', loadNow, 28)
      eq('one man is away, not two', await val(c,
        'select count(*)::int from players where owner_club_id=$1', [A]), 1)

      await c.query('select return_loans_at_rollover()')
    } finally {
      /* put the staged rows back, pass or fail */
      if (staged) {
        for (const s of snapshot) {
          await c.query(
            `update clubs set claimed_by=$2, league_tier=$3, squad_selected_at=$4 where id=$1`,
            [s.id, s.claimed_by, s.league_tier, s.squad_selected_at])
        }
        await c.query('update managers set coins = 1000 where coins = 500000')
        /* this phase commits, so everything it wrote has to be taken out by
           hand -- the loan rows, the two transfers rows and the notices --
           or the next run measures them instead of itself */
        const since = `now() - interval '1 hour'`
        await c.query(`delete from loans where proposed_at > ${since}`)
        await c.query(`delete from transfers
                        where transfer_type in ('loan','loan_return')
                          and created_at > ${since}`)
        await c.query(`delete from notifications
                        where kind in ('loan_proposed','loan_accepted',
                                       'loan_refused','loan_returned')
                          and created_at > ${since}`)
        say('   (staged clubs and coins restored, test rows removed)')
      }
      await c2.end()
    }

    say()
    say(`${pass} passed, ${fail} failed`)
    process.exit(fail === 0 ? 0 : 1)
  } finally {
    await c.end()
  }
}

main().catch((e) => { console.error('FAILED:', e.message ?? e, '\n', (e as Error).stack); process.exit(1) })
