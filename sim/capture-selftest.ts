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
  installCaptureHelpers, journalState, restoreFromCapture,
} from './loanJournal'

const FILE = '.110-bench/selftest.json'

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
    ok('the capture is on', journal.watched.length >= 8, journal.watched.join(','))
    ok('and the journal is on disk', existsSync(FILE))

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

    await dropCapture(c, journal)
    clearJournal(FILE)
    eq('the journal is cleared after a clean restore', existsSync(FILE), false)
    eq(`and public.${AUDIT} is gone`, await captureRows(c), null)

    /* the outsider is ours to remove; it was never the capture's business */
    await c.query('delete from notifications where id=$1', [outsider])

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
    const realCoins = Number((mgrBefore.j as Record<string, unknown>).coins ?? 0)
    await c.query('update managers set coins = 99999 where id=$1', [mgr])
    await c.query(
      `create or replace function public.__tactix_test_put_back(
         p_tbl text, p_id uuid, p_old jsonb) returns void
       language plpgsql as $f$ begin return; end $f$`)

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
    await installCaptureHelpers(c)
    const ok2 = await restoreFromCapture(c, j2)
    ok('a second attempt, with the put-back working, succeeds',
      ok2.some((l) => l.startsWith('restored:')))
    eq('and the balance is the real one', await val(
      'select coins from managers where id=$1', [mgr]), realCoins)
    await dropCapture(c, j2)
    clearJournal(FILE)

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
    process.exit(fail === 0 ? 0 : 1)
  } finally { await c.end() }
}
main().catch((e) => { console.error('FAILED:', e.message ?? e, '\n', (e as Error).stack); process.exit(1) })
