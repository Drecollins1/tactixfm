/**
 * Tactix FM — rehearse 112_ROLLBACK.sql on the bench.
 *
 *   npx --yes tsx sim/rollback-112-rehearsal.ts
 *
 * Bench only, and EVERYTHING RUNS INSIDE ONE TRANSACTION THAT ROLLS BACK --
 * 112 is applied inside it, the rollback is run inside it, and the whole lot
 * is undone at the end, so the bench is exactly as it was either way. The
 * rollback's own `begin` and `commit` are skipped and this harness supplies
 * the transaction instead. DDL is transactional in Postgres, which is what
 * makes the whole rehearsal possible.
 *
 * WHAT IT HAS TO SHOW, beyond "it ran":
 *
 *   it counts first     the notice says how many adverts are about to be
 *                       lost, BEFORE anything is dropped.
 *   all of 112 goes     two columns, two functions, two triggers, one index.
 *   nothing else goes   108's not-for-sale rules, 110's ten markers and
 *                       111's five functions are all still there, by name
 *                       and by md5 -- because 112 replaced nothing, this is
 *                       the claim the rollback rests on.
 *   a loan SURVIVES     a man already out on loan keeps his owner, his
 *                       return date and his transfers row, and still goes
 *                       home at the rollover. No loan path ever read the
 *                       column being dropped.
 *   a request SURVIVES  a pending request is still pending and still
 *                       answerable afterwards. Unlike 111's rollback, this
 *                       one does NOT refuse while requests are open, and
 *                       that is deliberate: it removes nothing a request
 *                       depends on.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'
import { statements } from './sqlStatements'

const M112 = 'supabase/migrations/112_a_player_can_be_put_on_the_loan_list.sql'
const ROLLBACK = 'supabase/migrations/112_ROLLBACK.sql'

function env() {
  for (const file of ['.env.test.local', '.env.local']) {
    let t = ''
    try { t = readFileSync(file, 'utf8') } catch { continue }
    for (const line of t.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

let pass = 0
let fail = 0
const say = (s: string) => console.log(s)
const rule = (s: string) => console.log(`\n-- ${s} ${'-'.repeat(Math.max(0, 56 - s.length))}`)
const ok = (n: string, c: boolean, got = '') => {
  if (c) pass++; else fail++
  say(`   ${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '   -- ' + got}`)
}
const eq = (n: string, got: unknown, want: unknown) =>
  ok(n, String(got) === String(want), `got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`)

type Row = Record<string, unknown>
async function val(c: Client, sql: string, p: unknown[] = []): Promise<unknown> {
  const r = await c.query(sql, p)
  const row = r.rows[0] as Row | undefined
  return row ? Object.values(row)[0] : null
}

/** every function 112 must leave exactly as it found it */
const UNTOUCHED = [
  'set_not_for_sale', 'players_not_for_sale_guard', 'player_state',
  'propose_loan', 'answer_loan', 'loan_accept', 'decide_loan_ai',
  'loan_close', 'loan_fee_cap', 'loan_min_fee', 'loan_cover_ok', 'line_need',
]

async function fingerprints(c: Client): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const fn of UNTOUCHED) {
    out[fn] = String(await val(c,
      `select md5(replace(prosrc, chr(13), '')) from pg_proc
        where proname=$1 and pronamespace='public'::regnamespace`, [fn]))
  }
  return out
}

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)
    await c.query(`set statement_timeout = '180s'`)
    say('\nREHEARSING THE 112 ROLLBACK, ON THE BENCH')

    /**
     * 112 MAY OR MAY NOT BE ON THE BENCH ALREADY, and the rehearsal works
     * either way: it is applied inside the transaction when it is missing,
     * and used as it stands when it is there. Either way the transaction
     * rolls back and the bench ends exactly as it started -- which is what
     * the last section checks, against this reading rather than against
     * zero.
     */
    const had = Number(await val(c,
      `select count(*)::int from information_schema.columns
        where table_schema='public' and table_name='players'
          and column_name='loan_listed'`))
    say(`   the bench ${had === 1 ? 'already has' : 'does not have'} 112`)
    const before = await fingerprints(c)

    const back = statements(readFileSync(ROLLBACK, 'utf8'))
      .filter((s) => !/^\s*(begin|commit)\s*;?\s*$/i.test(s))
    say(`   the rollback is ${back.length} statements, its own begin/commit left out`)

    await c.query('begin')
    try {
      rule('112 GOES ON')
      /* idempotent: every object in it is `if not exists` or `create or
         replace`, so running it over a bench that already has it is a
         no-op with notices rather than an error */
      await c.query(readFileSync(M112, 'utf8'))
      eq('the column is there', await val(c,
        `select count(*)::int from information_schema.columns
          where table_schema='public' and table_name='players'
            and column_name='loan_listed'`), 1)

      rule('AND SOMETHING IS STAGED FOR IT TO LOSE')
      /* the window has to be open for a loan to be agreed at all */
      await c.query(
        `create or replace function public.transfer_window_open() returns boolean
           language sql stable set search_path to 'public' as $f$ select true $f$`)
      await c.query(`update matches set status='completed'
                      where status in ('live','in_progress')`)

      const mgrs = (await c.query('select id from managers order by id limit 2')).rows as Row[]
      const clubs = (await c.query(
        `select c.id from clubs c
          where public.playable(c.id) - 1 >= 18 order by c.id limit 2`)).rows as Row[]
      const A = String(clubs[0].id), B = String(clubs[1].id)
      const mA = String(mgrs[0].id), mB = String(mgrs[1].id)
      await c.query('update clubs set claimed_by = null')
      await c.query(`update clubs set claimed_by=$2, squad_selected_at=now() where id=$1`, [A, mA])
      await c.query(`update clubs set claimed_by=$2, squad_selected_at=now() where id=$1`, [B, mB])
      await c.query('update managers set coins = 500000')

      const pick = async (club: string, not: string[] = []) => String(await val(c,
        `select id from players
          where club_id=$1 and academy_club_id is null and position <> 'GK'
            and owner_club_id is null
            and coalesce(squad_role,'') <> 'Starting XI'
            and coalesce(not_for_sale,false) = false
            and id <> all($2::uuid[])
          order by overall_rating desc limit 1`, [club, not]))

      /* a man already out on loan, agreed through the real path */
      const lent = await pick(A)
      const p1 = (await one(c, 'select propose_loan($1,$2,$3) as r', [mB, lent, 0])).r as Row
      await c.query('select answer_loan($1,$2,$3)', [mA, String(p1.id), 'accept'])
      /* what his history looks like BEFORE the rollback, so afterwards it
         can be compared rather than guessed at */
      const loansBefore = Number(await val(c,
        `select count(*)::int from transfers
          where player_id=$1 and transfer_type='loan'`, [lent]))
      eq('a loan is running', await val(c,
        'select owner_club_id from players where id=$1', [lent]), A)

      /* a request still waiting for its answer */
      const wanted = await pick(A, [lent])
      await c.query('select set_loan_listed($1,$2,$3)', [mA, wanted, true])
      /* a second borrower, so the pair rule is not what refuses it */
      const third = (await c.query(
        `select c.id from clubs c where c.id <> $1 and c.id <> $2
            and public.playable(c.id) - 1 >= 18 order by c.id limit 1`,
        [A, B])).rows as Row[]
      const mC = String((await c.query(
        'select id from managers where id <> $1 and id <> $2 order by id limit 1',
        [mA, mB])).rows.map((r) => (r as Row).id)[0] ?? mB)
      const C = String(third[0].id)
      await c.query(`update clubs set claimed_by=$2, squad_selected_at=now() where id=$1`, [C, mC])
      const p2 = (await one(c, 'select propose_loan($1,$2,$3) as r', [mC, wanted, 0])).r as Row
      ok('and a request is waiting', p2.ok === true, JSON.stringify(p2))
      const pendingId = String(p2.id)

      /* and some adverts, so the notice has a number to print */
      const alsoUp = await pick(A, [lent, wanted])
      await c.query('select set_loan_listed($1,$2,$3)', [mA, alsoUp, true])
      eq('two players are advertised', await val(c,
        'select count(*)::int from players where loan_listed'), 2)

      rule('THE ROLLBACK ITSELF')
      const notices: string[] = []
      c.on('notice', (n) => notices.push(String(n.message ?? '')))
      for (const s of back) await c.query(s)
      say('   it ran')
      ok('it said how many adverts it was about to lose',
        notices.some((n) => n.includes('2 advert')),
        notices.join(' | ') || '(no notice)')

      eq('both columns are gone', await val(c,
        `select count(*)::int from information_schema.columns
          where table_schema='public' and table_name='players'
            and column_name in ('loan_listed','loan_listed_at')`), 0)
      eq('all five functions are gone', await val(c,
        `select count(*)::int from pg_proc
          where pronamespace='public'::regnamespace
            and proname in ('loan_listing_state','loan_listing_states',
                            'loan_window','loan_window_count',
                            'set_loan_listed')`), 0)
      eq('both trigger functions are gone', await val(c,
        `select count(*)::int from pg_proc
          where pronamespace='public'::regnamespace
            and proname in ('players_loan_listing_clears',
                            'clubs_manager_clears_listings')`), 0)
      eq('both triggers are gone', await val(c,
        `select count(*)::int from pg_trigger
          where tgname in ('players_loan_listing_clears',
                           'clubs_manager_clears_listings')
            and not tgisinternal`), 0)
      eq('and the index with them', await val(c,
        `select count(*)::int from pg_class
          where relname='players_loan_listed_idx'`), 0)

      rule('AND NOTHING ELSE MOVED')
      const after = await fingerprints(c)
      for (const fn of UNTOUCHED) {
        ok(`${fn} is byte for byte what it was`, after[fn] === before[fn],
          `${before[fn]} -> ${after[fn]}`)
      }
      eq('110 still carries its ten markers', await val(c,
        `select count(*)::int from pg_proc
          where pronamespace='public'::regnamespace and prosrc like '%/* 110-%'`), 10)
      eq('players.not_for_sale is still there', await val(c,
        `select count(*)::int from information_schema.columns
          where table_schema='public' and table_name='players'
            and column_name='not_for_sale'`), 1)
      eq('loans.decision_note (111) is still there', await val(c,
        `select count(*)::int from information_schema.columns
          where table_schema='public' and table_name='loans'
            and column_name='decision_note'`), 1)

      rule('THE RUNNING LOAN IS UNDISTURBED')
      eq('he is still at the borrowing club', await val(c,
        'select club_id from players where id=$1', [lent]), B)
      eq('still owned by his own club', await val(c,
        'select owner_club_id from players where id=$1', [lent]), A)
      eq('still with a return date', await val(c,
        'select loan_until is not null from players where id=$1', [lent]), true)
      /**
       * UNCHANGED, not "exactly one". The bench keeps whatever earlier
       * harness runs left behind, and this player had three loan rows
       * already -- an assertion of 1 was testing the bench's history, not
       * the rollback. What the rollback must not do is REMOVE any of them.
       */
      eq('and his loan history is untouched', await val(c,
        `select count(*)::int from transfers
          where player_id=$1 and transfer_type='loan'`, [lent]), loansBefore)

      rule('AND THE WAITING REQUEST IS STILL ANSWERABLE')
      eq('it is still pending', await val(c,
        'select status from loans where id=$1', [pendingId]), 'pending')
      const a2 = (await one(c, 'select answer_loan($1,$2,$3) as r',
        [mA, pendingId, 'accept'])).r as Row
      eq('and it can still be accepted, with 112 gone', a2.status, 'accepted')
      eq('he moved', await val(c,
        'select club_id from players where id=$1', [wanted]), C)

      rule('AND THEY BOTH STILL GO HOME')
      await c.query('select return_loans_at_rollover()')
      eq('nobody is owned elsewhere any more', await val(c,
        'select count(*)::int from players where owner_club_id is not null'), 0)
      eq('the first is back where he came from', await val(c,
        'select club_id from players where id=$1', [lent]), A)
      eq('and so is the second', await val(c,
        'select club_id from players where id=$1', [wanted]), A)
    } finally {
      await c.query('rollback')
      say('\n   rolled back')
    }

    rule('AND THE BENCH IS AS IT WAS')
    eq('112 is exactly as it was before this run', await val(c,
      `select count(*)::int from information_schema.columns
        where table_schema='public' and table_name='players'
          and column_name='loan_listed'`), had)
    const now = await fingerprints(c)
    ok('and every function is its old self',
      UNTOUCHED.every((fn) => now[fn] === before[fn]), 'one of them changed')
    eq('nobody is left on loan', await val(c,
      'select count(*)::int from players where owner_club_id is not null'), 0)
  } finally {
    await c.end()
  }
  say(`\n${pass} passed, ${fail} failed`)
  if (fail) process.exit(1)
}

const one = async (c: Client, sql: string, p: unknown[] = []): Promise<Row> =>
  ((await c.query(sql, p)).rows[0] ?? {}) as Row

main().catch((e) => { console.error(e); process.exit(1) })
