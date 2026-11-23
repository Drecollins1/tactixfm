/**
 * Tactix FM — run 112's two release files on the bench, and prove they say
 * no when they should.
 *
 *   npx --yes tsx sim/release-112-run.ts
 *
 * Bench only, and EVERYTHING IS INSIDE ONE TRANSACTION THAT ROLLS BACK. The
 * bench ends exactly as it started, with 112 on it and the browser walk's
 * advert still standing.
 *
 * WHY IT EXISTS. Two read-only files get pasted into the production SQL
 * editor on release day, and a file that errors there -- or worse, prints
 * PASSED when something is wrong -- is found at the one moment nobody has
 * time to read it. So both are run here first, in both of the states they
 * will meet:
 *
 *   112_RELEASE_DAY.sql     against a database WITHOUT 112 (the rollback is
 *                           applied first), where every "already_applied"
 *                           must read 0 -- and against one WITH it, where
 *                           they must not.
 *   112_VERIFY_APPLIED.sql  against a database WITH 112 and no adverts,
 *                           where it must read PASSED.
 *
 * AND THE VERDICTS ARE PROVED AGAINST FAULTS. A verification nobody has
 * seen refuse is a verification nobody should trust: the grant is opened,
 * the lock order is removed, and a loan function is taught to read the
 * column -- and the file must catch each one.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

const RELEASE = 'supabase/migrations/112_RELEASE_DAY.sql'
const VERIFY = 'supabase/migrations/112_VERIFY_APPLIED.sql'
const M112 = 'supabase/migrations/112_a_player_can_be_put_on_the_loan_list.sql'
const ROLLBACK = 'supabase/migrations/112_ROLLBACK.sql'
const DRY = 'supabase/migrations/112_DRY_RUN.sql'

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
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (n: string, c: boolean, got = '') => {
  if (c) pass++; else fail++
  say(`   ${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '   -- ' + got}`)
}

type Row = { seq: number; item: string; value: string; note?: string; verdict?: string }

const run = async (c: Client, file: string): Promise<Row[]> =>
  (await c.query(readFileSync(file, 'utf8'))).rows as Row[]

const find = (rows: Row[], item: string): Row | undefined =>
  rows.find((r) => r.item === item)

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  await c.query(`set statement_timeout = '180s'`)
  try {
    await requireBenchServer(c, ref)
    say('\n112 RELEASE FILES, ON THE BENCH')

    await c.query('begin')
    try {
      /* the bench carries whatever the last harness left; the files are read
         against a known state, and the whole lot is rolled back */
      await c.query('update players set loan_listed=false, loan_listed_at=null'
        + ' where loan_listed')

      /* ============================================================== A0 */
      rule('A0. THE DRY RUN IS THE APPLY, CHARACTER FOR CHARACTER')
      {
        /**
         * A dry run is only worth running if it is the same text as the
         * apply. Two files meant to be identical and kept by hand are two
         * files that differ one day -- and that day is the day the dry run
         * passes and the apply does something else. So the wrapper is
         * generated and this asserts the generated file is current.
         */
        const dry = readFileSync(DRY, 'utf8').replace(/\r/g, '')
        const mig = readFileSync(M112, 'utf8').replace(/\r/g, '')
        ok('the dry run contains 112 verbatim', dry.includes(mig),
          'it has drifted -- npx tsx sim/make-112-dry-run.ts')
        ok('and it is wrapped so nothing is kept',
          /\bbegin;/.test(dry) && /\brollback;/.test(dry)
          && dry.indexOf('begin;') < dry.indexOf(mig)
          && dry.lastIndexOf('rollback;') > dry.indexOf(mig) + mig.length - 1,
          'the begin/rollback do not bracket the migration')
        ok('and it does NOT commit', !/\bcommit\s*;/i.test(dry),
          'there is a commit in the dry run')
      }

      /* ============================================================== A */
      rule('A. RELEASE DAY, AGAINST A DATABASE THAT ALREADY HAS 112')
      {
        const rows = await run(c, RELEASE)
        ok('it ran and returned a grid', rows.length > 20, `${rows.length} rows`)
        const taken = find(rows, 'names taken in all (must be 0)')
        ok('and it REFUSES: the names are taken',
          Number(taken?.value ?? -1) === 12, JSON.stringify(taken))
        ok('and says so', String(taken?.note) === 'STOP', String(taken?.note))
        /* 111 is intact, which it should say either way */
        const m110 = find(rows, '110 markers still there')
        ok('110 still has its ten markers', String(m110?.value) === '10',
          JSON.stringify(m110))
        const bodies = rows.filter((r) => r.item.startsWith('body: '))
        ok("and 111's seven bodies are reported", bodies.length === 7,
          `${bodies.length}`)
        ok('all of them as 111 installed them',
          bodies.every((b) => b.value === 'as 111 installed it'),
          JSON.stringify(bodies.filter((b) => b.value !== 'as 111 installed it')))
        const verdict = find(rows, '>>> WINDOW VERDICT')
        ok('and there is a window verdict', Boolean(verdict), 'none printed')
        say(`   window: ${String(verdict?.value)}`)
      }

      /* ============================================================== B */
      rule('B. RELEASE DAY, AGAINST A DATABASE WITHOUT 112')
      {
        await c.query(readFileSync(ROLLBACK, 'utf8')
          .replace(/^\s*begin\s*;/im, '').replace(/^\s*commit\s*;/im, ''))
        const rows = await run(c, RELEASE)
        const taken = find(rows, 'names taken in all (must be 0)')
        ok('every name is free', Number(taken?.value ?? -1) === 0,
          JSON.stringify(taken))
        ok('and it says so', String(taken?.note) === 'clear', String(taken?.note))
        const reads = rows.filter((r) => r.item.startsWith('reads '))
        ok('everything the window will read is there', reads.length === 12
          && reads.every((r) => r.value === 'present'),
          JSON.stringify(reads.filter((r) => r.value !== 'present')))
        const built = rows.filter((r) => r.item.startsWith('what 112 is built on: '))
        ok('and everything it is built on', built.length === 7
          && built.every((r) => r.value === 'present'),
          JSON.stringify(built.filter((r) => r.value !== 'present')))
        const m110 = find(rows, '110 markers still there')
        ok('110 survived the rollback', String(m110?.value) === '10',
          JSON.stringify(m110))

        /* ---------------------------------------------------------- B2 */
        rule('B2. AND THE VERIFY FILE REFUSES TO RUN WITH 112 OFF')
        /* inside a savepoint: a failed statement poisons the transaction,
           and everything after this still has work to do */
        await c.query('savepoint novrfy')
        let refused = ''
        try { await run(c, VERIFY) } catch (e) {
          refused = String((e as Error).message ?? e)
        }
        await c.query('rollback to savepoint novrfy')
        ok('it raises rather than printing a verdict',
          /loan_window_count|loan_window|does not exist/i.test(refused),
          refused.split('\n')[0] || '(it ran)')
      }

      /* ============================================================== C */
      rule('C. VERIFY, AGAINST A DATABASE WITH 112 AND NO ADVERTS')
      await c.query(readFileSync(M112, 'utf8'))
      {
        const rows = await run(c, VERIFY)
        const v = find(rows, '>>> VERIFICATION VERDICT')
        ok('it PASSES on a clean apply',
          String(v?.value).startsWith('PASSED'), String(v?.value))
        const bodies = rows.filter((r) => r.item.startsWith('body: '))
        ok('all seven bodies are the ones this branch tested',
          bodies.length === 7
          && bodies.every((b) => b.value === 'as this branch tested it'),
          JSON.stringify(bodies.filter((b) => b.value !== 'as this branch tested it')))
        const grants = rows.filter((r) => r.item.startsWith('grant '))
        ok('and nothing is reachable from a browser',
          grants.every((g) => g.verdict === 'service_role only'),
          JSON.stringify(grants.filter((g) => g.verdict !== 'service_role only')))
        ok("the index is the window's own sort key",
          String(find(rows, 'players_loan_listed_idx')?.value)
            === "the window's own sort key",
          String(find(rows, 'players_loan_listed_idx')?.value))
        /* the row says every part it checked, so the assertion reads the
           whole sentence rather than a name */
        const want = 'enabled, right table, right function, right timing,'
          + ' right WHEN'
        ok('both triggers: enabled, right table, function, timing and WHEN',
          String(find(rows, 'trigger players_loan_listing_clears')?.value) === want
          && String(find(rows, 'trigger clubs_manager_clears_listings')?.value) === want,
          JSON.stringify([find(rows, 'trigger players_loan_listing_clears'),
            find(rows, 'trigger clubs_manager_clears_listings')]))
        ok('and the verdict counts them, not their names',
          String(find(rows, 'triggers right (of 2)')?.value) === '2',
          String(find(rows, 'triggers right (of 2)')?.value))
        ok('service_role can call the five the routes use',
          String(find(rows, 'service_role can call the five it must')?.value) === '5',
          String(find(rows, 'service_role can call the five it must')?.value))
        ok('and nothing at all is granted to PUBLIC',
          String(find(rows, 'granted to PUBLIC (must be 0)')?.value) === '0',
          String(find(rows, 'granted to PUBLIC (must be 0)')?.value))
        ok('and the functions are called, not merely found',
          Boolean(find(rows, 'loan_window(null, 1) answers'))
          && Boolean(find(rows, 'loan_window_count(null) answers')),
          'one of the calls is missing')
        const stops = rows.filter((r) =>
          /STOP/.test(String(r.value ?? '')) || /STOP/.test(String(r.verdict ?? '')))
        ok('and on a clean apply not one row says STOP', stops.length === 0,
          stops.map((s) => `${s.item}=${s.value}`).join(' | '))
      }

      /* ============================================================== D */
      rule('D. AND IT SAYS NO WHEN SOMETHING IS WRONG')

      /**
       * AND THE INVARIANT, CHECKED ON EVERY ONE OF THEM: a row that says
       * STOP may never sit above a verdict that says PASSED. That is the
       * finding this whole round is about -- the rows and the verdict used
       * to work each answer out separately, so three of them disagreed.
       * They share one tally now, and this is what proves it stays true.
       */
      const agree = (rows: Row[], name: string) => {
        const v = String(find(rows, '>>> VERIFICATION VERDICT')?.value ?? '')
        const stops = rows.filter((r) =>
          /STOP/.test(String(r.value ?? '')) || /STOP/.test(String(r.verdict ?? '')))
        const passed = v.startsWith('PASSED')
        ok(`${name}: the rows and the verdict agree`,
          passed === (stops.length === 0),
          passed
            ? `PASSED with ${stops.length} STOP row(s): `
              + stops.map((s) => s.item).join(', ')
            : 'FAILED with no STOP row to explain it')
      }

      const fails = async (name: string, wreck: string, mend: string,
        expect: RegExp) => {
        await c.query('savepoint w')
        await c.query(wreck)
        const rows = await run(c, VERIFY)
        const v = find(rows, '>>> VERIFICATION VERDICT')
        ok(name, expect.test(String(v?.value)), String(v?.value))
        agree(rows, name)
        await c.query('rollback to savepoint w')
        if (mend) await c.query(mend)
      }

      await fails('an open grant is caught',
        'grant execute on function public.loan_window(uuid, integer, timestamptz, uuid) to authenticated',
        '', /FAILED.*service_role/)

      await fails('a changed body is caught',
        `create or replace function public.loan_window_count(p_viewer_club uuid)
         returns integer language sql stable set search_path to 'public'
         as $f$ select 0 $f$`,
        '', /FAILED.*bodies/)

      await fails('a missing trigger is caught',
        'drop trigger players_loan_listing_clears on public.players',
        '', /FAILED.*trigger/)

      await fails('a loan function that reads the column is caught',
        `create or replace function public.loan_close(p_loan uuid, p_reason text)
         returns jsonb language plpgsql set search_path to 'public'
         as $f$ begin /* loan_listed */ return '{}'::jsonb; end $f$`,
        '', /FAILED.*gate/)

      await fails('an advert that is already standing is caught',
        `update players set loan_listed = true, loan_listed_at = now()
          where id = (select id from players where club_id is not null limit 1)`,
        '', /FAILED.*already advertised/)

      /* ------------------------------------------------------------------
         THE FIVE THE VERDICT USED TO WALK PAST.

         Each of these printed a STOP in the middle of the grid, or nothing
         at all, while the bottom line still read PASSED -- because the rows
         and the verdict were working the answer out separately. They share
         one tally now, and these are what proves it.
         ------------------------------------------------------------------ */

      await fails('a trigger with the WRONG CONDITION is caught',
        `drop trigger players_loan_listing_clears on public.players;
         create trigger players_loan_listing_clears
           before update on public.players for each row
           when (new.name is distinct from old.name)
           execute function public.players_loan_listing_clears()`,
        '', /FAILED.*trigger/)

      await fails('a trigger on the WRONG TABLE is caught',
        `drop trigger clubs_manager_clears_listings on public.clubs;
         create trigger clubs_manager_clears_listings
           after update on public.managers for each row
           when (new.id is distinct from old.id)
           execute function public.clubs_manager_clears_listings()`,
        '', /FAILED.*trigger/)

      await fails('a trigger with the WRONG TIMING is caught',
        `drop trigger players_loan_listing_clears on public.players;
         create trigger players_loan_listing_clears
           after update on public.players for each row
           when (new.club_id is distinct from old.club_id
                 or new.owner_club_id is distinct from old.owner_club_id)
           execute function public.players_loan_listing_clears()`,
        '', /FAILED.*trigger/)

      await fails('a DISABLED trigger is caught -- it reads right and never fires',
        'alter table public.players disable trigger players_loan_listing_clears',
        '', /FAILED.*trigger/)

      await fails('a MISSING index is caught',
        'drop index public.players_loan_listed_idx',
        '', /FAILED.*players_loan_listed_idx/)

      await fails('and so is an index with the WRONG expression',
        `drop index public.players_loan_listed_idx;
         create index players_loan_listed_idx on public.players (id)
           where loan_listed`,
        '', /FAILED.*players_loan_listed_idx/)

      await fails('an explicit PUBLIC grant is caught',
        'grant execute on function public.loan_window(uuid, integer, timestamptz, uuid) to public',
        '', /FAILED.*PUBLIC/)

      await fails('and a PUBLIC grant on a TRIGGER function too',
        'grant execute on function public.players_loan_listing_clears() to public',
        '', /FAILED.*PUBLIC/)

      await fails('service_role losing EXECUTE is caught',
        'revoke execute on function public.loan_window(uuid, integer, timestamptz, uuid) from service_role',
        '', /FAILED.*permissions/)

      /* and the three rows that print a COUNT, which had no STOP in them
         at all until the agreement check above found it */
      await fails('a changed 111 body is caught, and the row says STOP too',
        `create or replace function public.loan_min_fee(p_rating integer, p_age integer)
         returns integer language sql immutable set search_path to 'public'
         as $f$ select 1 $f$`,
        '', /FAILED.*111/)

      await fails('and so is the lock order going missing',
        `create or replace function public.set_loan_listed(
           p_manager uuid, p_player uuid, p_on boolean)
         returns jsonb language plpgsql set search_path to 'public'
         as $f$ declare v_club clubs%rowtype; begin
           select * into v_club from clubs where claimed_by = p_manager;
           if v_club.claimed_by is distinct from p_manager then
             raise exception 'NOT_YOURS'; end if;
           return '{}'::jsonb; end $f$`,
        '', /FAILED/)

      say()
      say(`${pass} passed so far`)
    } finally {
      await c.query('rollback')
      say('\nRolled back.')
    }

    await rehearseTheDryRun(c)

    say()
    say(`${pass} passed, ${fail} failed`)
  } finally {
    await c.end()
  }
  if (fail > 0) process.exit(1)
}

/* ====================================================================== E
   THE DRY RUN, RUN THE WAY OLA WILL RUN IT

   OUTSIDE ANY TRANSACTION OF OURS, because the file brings its own `begin`
   and its own `rollback` -- and nested inside one, that `rollback` would
   throw away the harness's transaction instead of its own. Pasted into the
   SQL editor it is a top-level transaction, so that is how it is rehearsed.

   WHICH MEANS 112 REALLY COMES OFF THE BENCH FIRST, and really goes back on
   afterwards, in a `finally`. A dry run against a database that already has
   112 is a page of "already exists, skipping" and proves nothing about the
   day.
   ====================================================================== */
async function rehearseTheDryRun(c: Client) {
  rule('E. THE DRY RUN, AS IT WILL ACTUALLY BE PASTED')

  const has = async () => Number((await c.query(
    `select count(*)::int as n from information_schema.columns
      where table_schema='public' and table_name='players'
        and column_name='loan_listed'`)).rows[0].n)

  ok('112 is on the bench to take off', await has() === 1)
  try {
    await c.query(readFileSync(ROLLBACK, 'utf8'))
    ok('the rollback took it off for real', await has() === 0)

    const notices: string[] = []
    const catchNotice = (n: { message?: string }) =>
      notices.push(String(n.message ?? ''))
    c.on('notice', catchNotice)
    try {
      await c.query(readFileSync(DRY, 'utf8'))
    } finally {
      c.off('notice', catchNotice)
    }
    ok('the dry run ran without raising', true)
    ok('and said what it did',
      notices.some((n) => n.includes('112 applied')),
      notices.join(' | ') || '(no notice)')

    /* the file's own closing question, asked again here */
    ok('AND KEPT NOTHING: the column is not there', await has() === 0,
      'the dry run committed -- STOP, it is not a dry run')
    const left = Number((await c.query(
      `select count(*)::int as n from pg_proc
        where pronamespace='public'::regnamespace
          and proname in ('loan_listing_state','loan_listing_states',
                          'loan_window','loan_window_count','set_loan_listed')`
    )).rows[0].n)
    ok('nor are any of the five functions', left === 0, `${left} left behind`)
  } finally {
    await c.query(readFileSync(M112, 'utf8'))
    ok('and 112 is back on the bench afterwards', await has() === 1,
      'THE BENCH IS LEFT WITHOUT 112 -- re-apply it by hand')
  }
}

main().catch((e) => { console.error(e); process.exit(1) })
