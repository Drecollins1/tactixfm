/**
 * Tactix FM -- 110_VERIFY_APPLIED.sql, run against the bench and made to
 * fail on purpose.
 *
 *   npx --yes tsx sim/verify-applied-run.ts
 *
 * Bench only. The file under test is read-only; this harness breaks things
 * inside a transaction that rolls back, to watch the verdict turn.
 *
 * WHY. This is the file that says "110 is applied correctly" after the one
 * irreversible paste of the release. A verification nobody has seen FAIL is
 * not a verification -- it is a label. So: run it as the bench is, then
 * remove a splice marker, revoke a grant, detach the guard and drop a column,
 * one at a time, and require the verdict to name each.
 *
 * The bench's own grants are not production's -- an earlier run of the
 * rollback revoked some and sim/bench-regrant-loans.ts put them back -- so
 * the `ten:` rows may legitimately differ here. What is asserted on the bench
 * is that the COMPARISON works, not that the bench matches production.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'
import { statements } from './sqlStatements'

const FILE = 'supabase/migrations/110_VERIFY_APPLIED.sql'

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
const ok = (n: string, c: boolean, got = '') => {
  if (c) pass++; else fail++
  console.log(`   ${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '   -- ' + got}`)
}
type Row = Record<string, unknown>
const verdict = (rows: Row[]) =>
  String(rows.find((r) => String(r.item).startsWith('>>> VERIFICATION'))?.value ?? '')

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)
    await c.query(`set statement_timeout = '120s'`)
    const sql = statements(readFileSync(FILE, 'utf8'))
    ok('one statement', sql.length === 1, `${sql.length}`)
    ok('and it starts with `with`', /^\s*with\b/i.test(sql[0]))

    const rows = (await c.query(sql[0])).rows as Row[]
    console.log(`   ${rows.length} rows`)
    for (const r of rows) {
      const v = String(r.value)
      if (/STOP|FAILED|PASSED|of 24|of 2\)/.test(v) || /^(read at|loan_returns|loans in|players with)/.test(String(r.item))) {
        console.log(`   ${String(r.item).padEnd(34)} ${v.slice(0, 64)}`)
      }
    }

    ok('all 24 splices are reported present',
      String(rows.find((r) => r.item === 'splices found (of 24)')?.value) === '24',
      String(rows.find((r) => r.item === 'splices found (of 24)')?.value))
    ok('the migration left no scaffolding',
      /gone/.test(String(rows.find((r) =>
        String(r.item).startsWith('one_def'))?.value)))
    ok('the guard is attached',
      String(rows.find((r) => String(r.item).startsWith('trigger '))?.value)
        === 'players_on_loan_guard')
    ok('both columns are there',
      String(rows.find((r) => r.item === 'columns on players (of 2)')?.value) === '2')
    ok('RLS is on for loans',
      String(rows.find((r) => String(r.item) === 'loans: row level security')?.value)
        === 'on')
    ok('the return is Sunday 22:00 WAT',
      /Sun .* 22:00/.test(String(rows.find((r) =>
        String(r.item).startsWith('loan_returns_at() (WAT)'))?.value)))
    ok('it reports how many loans exist',
      rows.some((r) => r.item === 'loans in existence'))
    ok('a verdict row', !!verdict(rows))
    console.log(`   bench verdict: ${verdict(rows)}`)

    /* ------------------------------------------------ now make it fail */
    const breaks: [string, string, RegExp][] = [
      // Strip one marker comment out of whichever function carries it, by
      // re-executing that function's own definition with the comment gone.
      ['a splice marker removed',
       `do $strip$
        declare v_oid oid; d text;
        begin
          select p.oid into v_oid from pg_proc p
           where p.pronamespace = 'public'::regnamespace
             and position('/* 110-20 */' in p.prosrc) > 0 limit 1;
          if v_oid is null then raise exception 'no function carries 110-20'; end if;
          d := pg_get_functiondef(v_oid);
          execute replace(d, '/* 110-20 */', '');
        end $strip$;`,
       /FAILED -- only 23 of 24 splices/],
      ['the guard detached',
       `drop trigger players_on_loan_guard on players;`,
       /FAILED -- the guard trigger is not attached/],
      ['a column dropped',
       `alter table players drop column loan_until;`,
       /FAILED -- a column is missing/],
      ['RLS turned off on loans',
       `alter table loans disable row level security;`,
       /FAILED -- RLS is off on loans/],
      ['a new function opened to the browser',
       `grant execute on function public.squad_load(uuid) to authenticated;`,
       /FAILED -- 1 of the 13 new functions are missing or too open/],
      ['a loan already in existence',
       `insert into loans (player_id, owner_club_id, borrow_club_id, fee,
                           status, expires_at)
        select p.id, p.club_id,
               (select id from clubs where id <> p.club_id limit 1), 0,
               'accepted', now() + interval '1 day'
          from players p where p.club_id is not null limit 1;`,
       /FAILED -- loans already exist/],
    ]
    for (const [name, broke, want] of breaks) {
      await c.query('begin')
      try {
        await c.query(broke)
        const v = verdict((await c.query(sql[0])).rows as Row[])
        ok(`it notices: ${name}`, want.test(v), v)
      } catch (e) {
        ok(`it notices: ${name}`, false, `staging failed: ${(e as Error).message}`)
      } finally {
        await c.query('rollback')
      }
    }

    const back = verdict((await c.query(sql[0])).rows as Row[])
    ok('and the bench is as it was afterwards', back === verdict(rows), back)
  } finally {
    await c.end()
  }
  console.log(`\n${pass} passed, ${fail} failed`)
  if (fail) process.exit(1)
}

main().catch((e) => { console.error(e); process.exit(1) })
