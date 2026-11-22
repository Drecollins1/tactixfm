/**
 * Tactix FM — does the capture actually put the bench back, and does it
 * actually FAIL when it cannot?
 *
 *   npx --yes tsx sim/capture-selftest.ts
 *
 * THE BENCH ONLY. This is the test of the thing the other tests rely on, so
 * it is deliberately not part of sim/loans.ts: a clean-up that is only ever
 * exercised by the harness it cleans up after has nobody checking it.
 *
 * Four questions, in order:
 *
 *   A. does an UPDATE come back on EVERY column, including ones nothing in
 *      the loan work reads?
 *   B. is a row the test CREATED removed, by its captured id, without
 *      reference to which club it belongs to?
 *   C. is a row somebody ELSE created left alone?
 *   D. and if a column is NOT put back, does the restore THROW and keep the
 *      journal -- or does it report success anyway, which is what the first
 *      version did?
 *
 * D is the one that matters. A clean-up that cannot fail is not a check.
 */
import { Client } from 'pg'
import { readFileSync, existsSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'
import {
  AUDIT, RestoreFailed, beginCapture, captureRows, clearJournal, dropCapture,
  installCaptureHelpers, journalState, releaseCapture, restoreFromCapture,
} from './loanJournal'

const FILE = '.110-bench/selftest.json'

/**
 * `--before` puts the TWO DEFECTS BACK and runs the same checks, so the
 * before/after is reproducible instead of a story about a run that happened
 * once. It exits 0 whatever happens: in that mode the failures ARE the
 * result.
 *
 *   npx --yes tsx sim/capture-selftest.ts --before
 *   npx --yes tsx sim/capture-selftest.ts
 */
const BEFORE = process.argv.includes('--before')

/** the trigger as it was: no session filter at all, every write recorded */
const UNSCOPED_WATCH = `
  create or replace function public.__tactix_test_watch() returns trigger
  language plpgsql as $fn$
  begin
    if tg_op = 'INSERT' then
      insert into public.__tactix_test_writes (tbl, row_id, op, old_row)
      values (tg_table_name, new.id, 'insert', null)
      on conflict (tbl, row_id) do nothing;
      return new;
    end if;
    insert into public.__tactix_test_writes (tbl, row_id, op, old_row)
    values (tg_table_name, old.id, lower(tg_op), to_jsonb(old))
    on conflict (tbl, row_id) do nothing;
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end $fn$`

/**
 * the put-back as it was: `if not found` after a dynamic EXECUTE, which does
 * not set FOUND -- so it reads the `select ... into` above it, which is
 * always true, and the re-insert branch can never run
 */
const OLD_PUT_BACK = `
  create or replace function public.__tactix_test_put_back(
    p_tbl text, p_id uuid, p_old jsonb) returns text
  language plpgsql as $fn$
  declare cols text; sel text;
  begin
    select string_agg(quote_ident(column_name), ', ' order by ordinal_position),
           string_agg('r.' || quote_ident(column_name), ', ' order by ordinal_position)
      into cols, sel
      from information_schema.columns
     where table_schema = 'public' and table_name = p_tbl
       and column_name <> 'id';
    execute format(
      'update public.%I t set (%s) = (select %s from'
      || ' jsonb_populate_record(null::public.%I, $1) r) where t.id = $2',
      p_tbl, cols, sel, p_tbl) using p_old, p_id;
    if not found then
      execute format(
        'insert into public.%I select * from jsonb_populate_record(null::public.%I, $1)',
        p_tbl, p_tbl) using p_old;
      return 'reinserted';
    end if;
    return 'updated';
  end $fn$`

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
const ok = (name: string, cond: boolean, got = '') => {
  if (cond) pass++; else fail++
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
}
const eq = (name: string, got: unknown, want: unknown) =>
  ok(name, String(got) === String(want), `got ${String(got)}, wanted ${String(want)}`)

type Row = Record<string, unknown>

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  const one = async (sql: string, p: unknown[] = []) =>
    ((await c.query(sql, p)).rows[0] ?? {}) as Row
  const val = async (sql: string, p: unknown[] = []) =>
    Object.values(await one(sql, p))[0]
  try {
    await requireBenchServer(c, ref)
    await c.query(`set statement_timeout = '60s'`)

    if (journalState(FILE).kind !== 'absent' || (await captureRows(c) ?? 0) > 0) {
      say(`REFUSING: ${FILE} or public.${AUDIT} is not clean. Restore first.`)
      process.exit(2)
    }

    /* ---------------------------------------------------------------- A/B/C */
    rule('A ROUND TRIP, WITH EVERY COLUMN COMPARED')

    const club = String(await val(
      `select id from clubs order by (select count(*) from players p where p.club_id=clubs.id)
        desc, id limit 1`))
    const man = String(await val(
      `select id from players where club_id=$1 and academy_club_id is null
        order by id limit 1`, [club]))
    const mgr = String(await val('select id from managers order by id limit 1'))

    /* what it was, on every column, read before the capture is even on */
    const clubBefore = await one('select to_jsonb(t) as j from clubs t where t.id=$1', [club])
    const manBefore = await one('select to_jsonb(t) as j from players t where t.id=$1', [man])
    const mgrBefore = await one('select to_jsonb(t) as j from managers t where t.id=$1', [mgr])

    /* a row somebody ELSE made, before the capture starts: it must survive */
    const outsider = String(await val(
      `insert into notifications (club_id, kind, title, body, href)
       values ($1, 'selftest_outsider', 'not the test', 'made before the capture', '/')
       returning id`, [club]))

    const journal = await beginCapture(c, {
      file: FILE, functions: ['transfer_window_open'],
    })
    await c.query(`select set_config('tactix.capture', $1, false)`, [journal.runId])
    if (BEFORE) await c.query(UNSCOPED_WATCH)
    ok('the capture is on', journal.watched.length >= 8, journal.watched.join(','))
    ok('and the journal is on disk', existsSync(FILE))
    ok('and it is scoped to this run', journal.runId.length === 36, journal.runId)

    /**
     * Columns chosen BECAUSE nothing in the loan work reads them. The first
     * journal restored club_id, owner_club_id, loan_until, squad_role,
     * plays, push, training_focus and not_for_sale and called that restored;
     * freshness, asking_price, goals and yellows_season would have stayed wrong
     * for ever.
     */
    await c.query(
      `update players set freshness=11, asking_price=4242,
              goals=99, yellows_season=7 where id=$1`, [man])
    await c.query(`update clubs set name = name || ' (selftest)' where id=$1`, [club])
    await c.query('update managers set coins = 123456 where id=$1', [mgr])

    /* a row the TEST makes, in a table the old clean-up did not cover at all */
    const mine = String(await val(
      `insert into notifications (club_id, kind, title, body, href)
       values ($1, 'selftest_mine', 'the test made this', 'and it must go', '/')
       returning id`, [club]))
    /* and a transfer of a type the old clean-up ignored: it only ever
       deleted 'loan' and 'loan_return' */
    const bought = String(await val(
      `insert into transfers (player_id, from_club_id, to_club_id, price,
                              transfer_type, status, created_at)
       values ($1, $2, $2, 777, 'transfer', 'completed', now()) returning id`,
      [man, club]))

    /**
     * AND NOW SOMEBODY ELSE, WRITING WHILE THE CAPTURE IS ON.
     *
     * This is the case the first version of this test missed entirely: its
     * "outsider" row was created BEFORE the capture, so of course it
     * survived -- nothing had recorded it. The trigger fires for every
     * session, so the question that matters is what happens to a write made
     * by another connection DURING the capture. Without the run-id GUC the
     * answer was: recorded, and then deleted or reverted by a clean-up that
     * reported itself clean.
     *
     * This connection never sets tactix.capture, so it is exactly an
     * unrelated session on a shared bench.
     */
    const other = new Client({ connectionString: conn })
    await other.connect()
    const otherVal = async (sql: string, p: unknown[] = []) => {
      const r = await other.query(sql, p)
      return Object.values((r.rows[0] ?? {}) as Row)[0]
    }
    /**
     * NOT "unset" -- "not this run's". Under the session-mode pooler a fresh
     * client can land on a connection still carrying a tactix.capture value
     * another process set, and this assertion originally demanded `(unset)`
     * and failed on an inherited empty string. The property that matters is
     * that whatever this connection carries is not THIS run's id; anything
     * else, empty or stale, matches nothing in the trigger.
     */
    const theirTag = String(await otherVal(
      `select coalesce(current_setting('tactix.capture', true), '(unset)')`))
    ok('the other connection does not carry this run\'s tag',
      theirTag !== journal.runId, `it carries ${theirTag}`)

    /* it INSERTS a row */
    const theirNew = String(await otherVal(
      `insert into notifications (club_id, kind, title, body, href)
       values ($1, 'selftest_other_insert', 'another session', 'made DURING capture', '/')
       returning id`, [club]))
    /* and it UPDATES a pre-existing row of its own */
    const theirRow = String(await otherVal(
      `insert into notifications (club_id, kind, title, body, href)
       values ($1, 'selftest_other_update', 'another session', 'before', '/')
       returning id`, [club]))
    await other.query(
      `update notifications set body = 'AFTER -- their edit must survive'
        where id = $1`, [theirRow])

    eq('neither of the other session\'s rows was captured', await val(
      `select count(*)::int from public.${AUDIT} where row_id = any($1::uuid[])`,
      [[theirNew, theirRow]]), 0)

    const held = await captureRows(c)
    ok('the capture recorded something', (held ?? 0) >= 5, `${held} rows`)
    eq('and it did NOT record the outsider row', await val(
      `select count(*)::int from public.${AUDIT} where row_id=$1`, [outsider]), 0)

    const lines = await restoreFromCapture(c, journal)
    for (const l of lines) say(`   ${l}`)

    const clubAfter = await one('select to_jsonb(t) as j from clubs t where t.id=$1', [club])
    const manAfter = await one('select to_jsonb(t) as j from players t where t.id=$1', [man])
    const mgrAfter = await one('select to_jsonb(t) as j from managers t where t.id=$1', [mgr])
    eq('the club row is identical on every column',
      JSON.stringify(clubAfter.j), JSON.stringify(clubBefore.j))
    eq('the player row is identical on every column',
      JSON.stringify(manAfter.j), JSON.stringify(manBefore.j))
    eq('the manager row is identical on every column',
      JSON.stringify(mgrAfter.j), JSON.stringify(mgrBefore.j))
    eq('the notification the test made is gone', await val(
      'select count(*)::int from notifications where id=$1', [mine]), 0)
    eq('the transfer the test made is gone, though it is not a loan transfer',
      await val('select count(*)::int from transfers where id=$1', [bought]), 0)
    eq('and the row made BEFORE the capture is still there', await val(
      'select count(*)::int from notifications where id=$1', [outsider]), 1)

    /* THE ONE THAT MATTERS: the other session's work, made DURING capture */
    eq('the other session\'s INSERT survived the clean-up', await val(
      'select count(*)::int from notifications where id=$1', [theirNew]), 1)
    eq('and its UPDATE was not reverted', await val(
      'select body from notifications where id=$1', [theirRow]),
    'AFTER -- their edit must survive')
    await other.query('delete from notifications where id = any($1::uuid[])',
      [[theirNew, theirRow]])
    await other.end()

    await dropCapture(c, journal)
    clearJournal(FILE)
    eq('the journal is cleared after a clean restore', existsSync(FILE), false)
    eq(`and public.${AUDIT} is gone`, await captureRows(c), null)

    /* the outsider is ours to remove; it was never the capture's business */
    await c.query('delete from notifications where id=$1', [outsider])

    /* ----------------------------------------------------------------- C2 */
    rule('C2. A ROW THE TEST DELETED IS PUT BACK WHOLE')
    /**
     * The put-back used `execute ... update` and then `if not found then
     * insert`. A dynamic EXECUTE DOES NOT SET FOUND: it was reading whatever
     * FOUND was left at by the `select ... into cols, sel` above it, which is
     * always true, so the insert branch was unreachable and a deleted row was
     * never put back at all. GET DIAGNOSTICS ... ROW_COUNT is the correct
     * read, and this is the test that would have caught it.
     *
     * A row the TEST owns, so that deleting it is the test's own business.
     */
    {
      const j1 = await beginCapture(c, { file: FILE, functions: [] })
      await c.query(`select set_config('tactix.capture', $1, false)`, [j1.runId])
      if (BEFORE) await c.query(OLD_PUT_BACK)
      /* made under capture, so the capture would just delete it -- commit it
         out of the capture's sight by clearing the tag for one statement */
      await c.query(`select set_config('tactix.capture', '', false)`)
      const doomed = String(await val(
        `insert into notifications (club_id, kind, title, body, href, subject_id)
         values ($1, 'selftest_doomed', 'delete me', 'and put me back', '/x', $1)
         returning id`, [club]))
      const doomedBefore = await one(
        'select to_jsonb(t) as j from notifications t where t.id=$1', [doomed])
      eq('a pre-existing row the capture has not seen', await val(
        `select count(*)::int from public.${AUDIT} where row_id=$1`, [doomed]), 0)

      /* now the test owns it and deletes it */
      await c.query(`select set_config('tactix.capture', $1, false)`, [j1.runId])
      await c.query('delete from notifications where id=$1', [doomed])
      eq('it is gone', await val(
        'select count(*)::int from notifications where id=$1', [doomed]), 0)
      eq('and the capture recorded the deletion, with the whole old row',
        await val(`select op from public.${AUDIT} where row_id=$1`, [doomed]), 'delete')

      let back: string[] = []
      try {
        back = await restoreFromCapture(c, j1)
        ok('the restore says it put a deleted row back whole',
          back.some((l) => /put back whole/.test(l)), back.join(' | ').slice(0, 200))
      } catch (e) {
        /* the defect: the re-insert branch never ran, so the row is missing
           and the verification refuses -- loudly, which is the one mercy */
        ok('the restore says it put a deleted row back whole', false,
          e instanceof RestoreFailed ? e.lines.slice(1).join(' | ').slice(0, 220)
            : String((e as Error).message))
      }
      eq('the row is there again', await val(
        'select count(*)::int from notifications where id=$1', [doomed]), 1)
      const doomedAfter = await one(
        'select to_jsonb(t) as j from notifications t where t.id=$1', [doomed])
      eq('and identical on EVERY column',
        JSON.stringify(doomedAfter.j), JSON.stringify(doomedBefore.j))
      await installCaptureHelpers(c, j1.runId)
      await dropCapture(c, j1)
      clearJournal(FILE)
      /* it was the test's own row from the start; take it away for good */
      await c.query('delete from notifications where id=$1', [doomed])
    }

    /* ------------------------------------------------------------------ D */
    rule('D. A RESTORE THAT CANNOT SUCCEED MUST SAY SO')
    /**
     * HOW TO MAKE A RESTORE FAIL HONESTLY.
     *
     * Doctoring the stored old row does NOT work -- that is what the first
     * version of this test did, and it passed: putting back a doctored
     * record and then comparing against the same doctored record agrees with
     * itself. The record is the authority, so changing it changes the
     * target.
     *
     * So the PUT-BACK is stubbed out instead. The record stays true, the
     * write never happens, and the verification is left to notice on its
     * own -- which is precisely the situation that must never pass quietly.
     */
    const j2 = await beginCapture(c, { file: FILE, functions: [] })
    await c.query(`select set_config('tactix.capture', $1, false)`, [j2.runId])
    const realCoins = Number((mgrBefore.j as Record<string, unknown>).coins ?? 0)
    await c.query('update managers set coins = 99999 where id=$1', [mgr])
    await c.query(
      /* the real one returns text now, and `create or replace` cannot change
         a return type -- so the stub matches the signature it is replacing */
      `create or replace function public.__tactix_test_put_back(
         p_tbl text, p_id uuid, p_old jsonb) returns text
       language plpgsql as $f$ begin return 'stubbed'; end $f$`)

    let threw: RestoreFailed | null = null
    try {
      await restoreFromCapture(c, j2)
    } catch (e) {
      threw = e instanceof RestoreFailed ? e : null
      if (!threw) throw e
    }
    ok('the restore THREW rather than reporting success', threw !== null,
      'it returned normally with the balance still wrong')
    if (threw) {
      ok('and said which row and which column',
        threw.lines.some((l) => l.includes(mgr) && l.includes('coins')),
        threw.lines.join(' | ').slice(0, 300))
      ok('and said the journal is kept',
        threw.lines.some((l) => /kept/i.test(l)))
    }
    eq('the balance really was still wrong', await val(
      'select coins from managers where id=$1', [mgr]), 99999)
    eq('the journal file is STILL on disk', existsSync(FILE), true)
    ok(`and public.${AUDIT} still holds the record`, (await captureRows(c) ?? 0) > 0)

    /* put the real helper back and try again: the record was always sound */
    await installCaptureHelpers(c, j2.runId)
    const ok2 = await restoreFromCapture(c, j2)
    ok('a second attempt, with the put-back working, succeeds',
      ok2.some((l) => l.startsWith('restored:')))
    eq('and the balance is the real one', await val(
      'select coins from managers where id=$1', [mgr]), realCoins)
    await dropCapture(c, j2)
    clearJournal(FILE)

    /* ------------------------------------------------------------------ F */
    rule('F. THE APP\'S ROLE IS NEVER CAPTURED, AND CANNOT BE ASKED FOR')
    /**
     * This section used to prove the role allow-list BOTH ways: on the list
     * a service_role write was captured, off it was not. The capture was the
     * point -- it was how a browser journey cleaned up after the app, whose
     * connections PostgREST owns and the test cannot tag.
     *
     * It was withdrawn on 20 November, because on a bench other sessions
     * share, capturing every write by a role for the length of a staged
     * journey is not scoping: somebody else's work would be captured and
     * then undone with the test's. Saying it was "blunter" was not the same
     * as it being safe.
     *
     * So the assertion is inverted. A write arriving as the app's role is
     * never recorded, and there is no argument that makes it so -- asking
     * raises, at the call site, rather than quietly doing nothing.
     *
     * `set role service_role` is exactly what PostgREST does to the
     * connection before running a request, so this is the app's write
     * without a browser.
     */
    {
      let refused: string | null = null
      try {
        await beginCapture(c, {
          file: FILE, functions: [], roles: ['service_role'],
        })
      } catch (e) { refused = String((e as Error).message) }
      ok('asking for a role allow-list is refused', refused !== null,
        'it was accepted')
      ok('and the refusal says why', /not scoping|shared bench|separate database/
        .test(refused ?? ''), (refused ?? '').slice(0, 160))
      eq('nothing was installed by the refused call',
        await captureRows(c), null)
      eq('and no journal was written', existsSync(FILE), false)

      const jf = await beginCapture(c, { file: FILE, functions: [] })
      await c.query(`select set_config('tactix.capture', $1, false)`, [jf.runId])
      eq('a capture now has no roles at all', jf.roles.length, 0)

      const asApp = new Client({ connectionString: conn })
      await asApp.connect()
      await asApp.query('set role service_role')
      let wrote: string | null = null
      try {
        wrote = String(Object.values((await asApp.query(
          `insert into notifications (club_id, kind, title, body, href)
           values ($1, 'selftest_as_app', 'as the app', 'role-scoped', '/')
           returning id`, [club])).rows[0] as object)[0])
      } catch (e) {
        say(`   (service_role cannot insert here: ${String((e as Error).message)
          .split('\n')[0]})`)
      }
      if (wrote) {
        eq('a write as the app\'s role is NOT captured', await val(
          `select count(*)::int from public.${AUDIT} where row_id=$1`, [wrote]), 0)
      }
      await asApp.query('reset role')
      await restoreFromCapture(c, jf)
      if (wrote) {
        eq('so the clean-up leaves it exactly where it is', await val(
          'select count(*)::int from notifications where id=$1', [wrote]), 1)
        /* it was never the capture's business, so it is ours to remove */
        await asApp.query('delete from notifications where id=$1', [wrote])
      }
      await asApp.end()
      await dropCapture(c, jf)
      clearJournal(FILE)
    }

    /* ------------------------------------------------------------------ E */
    rule('E. A MALFORMED JOURNAL IS NOT AN ABSENT ONE')
    const { writeFileSync } = await import('node:fs')
    writeFileSync(FILE, '{ this is not json', 'utf8')
    const stM = journalState(FILE)
    eq('it reads as malformed', stM.kind, 'malformed')
    writeFileSync(FILE, '{"hello":"world"}', 'utf8')
    const stN = journalState(FILE)
    eq('and valid JSON that is not a journal reads as malformed too', stN.kind, 'malformed')
    clearJournal(FILE)
    eq('absent is still absent', journalState(FILE).kind, 'absent')

    say()
    say(`${pass} passed, ${fail} failed`)
    if (BEFORE) {
      say()
      say('THIS WAS THE --before RUN: the unscoped trigger and the')
      say('`if not found` put-back were both reinstalled on purpose. Every')
      say('failure above is one of the two defects, reproduced. Exit 0,')
      say('because in this mode the failures are the result.')
      process.exit(0)
    }
    process.exit(fail === 0 ? 0 : 1)
  } finally {
    try { await releaseCapture(c) } catch { /* already gone */ }
    await c.end()
  }
}
main().catch((e) => { console.error('FAILED:', e.message ?? e, '\n', (e as Error).stack); process.exit(1) })
