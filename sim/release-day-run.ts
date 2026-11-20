/**
 * Tactix FM — run 110_RELEASE_DAY.sql against the bench, and prove its gate
 * fires both ways.
 *
 *   npx --yes tsx sim/release-day-run.ts
 *
 * Bench only. The file is read-only, so running it is safe; the second half
 * of this script changes a body inside a transaction that rolls back, to see
 * the `bodies_changed` row turn from `unchanged` to `CHANGED`.
 *
 * WHY THE SECOND HALF. A gate that has only ever been seen saying "fine" is
 * not known to be a gate. This one decides whether the captured rollback
 * still matches what is running, which is the single most expensive thing to
 * get wrong on the day -- a rollback to the wrong body.
 *
 * On the bench the ten currently carry 110's splices, so `bodies_changed`
 * will read CHANGED for all ten here. That is correct and expected: the
 * bench is not production. What this proves is that the comparison WORKS and
 * that the file parses and returns one grid.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'
import { statements } from './sqlStatements'

const DAY = 'supabase/migrations/110_RELEASE_DAY.sql'
const PRODUCTION_BODIES = 'supabase/migrations/110_ROLLBACK_PRODUCTION.sql'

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

type Row = Record<string, unknown>

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)
    await c.query(`set statement_timeout = '120s'`)
    const sql = statements(readFileSync(DAY, 'utf8'))
    ok('one statement', sql.length === 1, `${sql.length}`)

    rule('AS THE BENCH IS (110 applied, so the bodies have "changed")')
    const asIs = (await c.query(sql[0])).rows as Row[]
    say(`   ${asIs.length} rows`)
    for (const r of asIs) {
      say(`   ${String(r.item).padEnd(22)} ${String(r.value).slice(0, 44).padEnd(46)}`
        + ` ${String(r.what_to_do).slice(0, 52)}`)
    }
    const changed = asIs.filter((r) => String(r.item).startsWith('body: '))
    ok('the gate reports on all ten bodies', changed.length === 10,
      `${changed.length}`)
    ok('and every one reads CHANGED, because the bench has 110 on it',
      changed.every((r) => /CHANGED SINCE THE CAPTURE/.test(String(r.value))),
      changed.filter((r) => !/CHANGED/.test(String(r.value)))
        .map((r) => r.value).join(', '))
    const marksRow = asIs.find((r) => String(r.item).includes('110 markers'))
    ok('and it notices 110 is already applied here',
      Number(marksRow?.value) === 10, JSON.stringify(marksRow))

    rule('WITH PRODUCTION\'S BODIES INSTALLED (rolled back afterwards)')
    await c.query('begin')
    try {
      await c.query(readFileSync(PRODUCTION_BODIES, 'utf8'))
      const restored = ((await c.query(sql[0])).rows as Row[])
        .filter((r) => String(r.item).startsWith('body: '))
      ok('all ten now read `unchanged since the capture`',
        restored.length === 10
        && restored.every((r) => /unchanged since the capture/.test(String(r.value))),
        restored.filter((r) => !/unchanged/.test(String(r.value)))
          .map((r) => `${r.value}`).join(' | '))
      for (const r of restored) {
        say(`   ${String(r.item).padEnd(26)} ${String(r.value)}`)
      }

      /* and now move ONE of them, to see the gate fire for a single body */
      await c.query(
        `create or replace function public.player_state(p_player uuid)
         returns text language sql stable set search_path to 'public'
         as $f$ select 'deliberately not production''s body'::text $f$`)
      const one = ((await c.query(sql[0])).rows as Row[])
        .filter((r) => String(r.item).startsWith('body: '))
      const bad = one.filter((r) => /CHANGED SINCE/.test(String(r.value)))
      ok('changing ONE body makes exactly that one read CHANGED',
        bad.length === 1, `${bad.length} flagged: ${bad.map((r) => r.value).join(', ')}`)
    } finally {
      await c.query('rollback')
    }

    rule('AND THE BENCH IS AS IT WAS')
    const marks = Number(Object.values((await c.query(
      `select count(*)::int as n from pg_proc
        where pronamespace='public'::regnamespace and prosrc like '%/* 110-%'`
    )).rows[0] as object)[0])
    ok('110 is still applied on the bench', marks === 10, `${marks} functions`)

    say()
    say(`${pass} passed, ${fail} failed`)
    process.exit(fail === 0 ? 0 : 1)
  } finally {
    try { await c.query('rollback') } catch { /* nothing open */ }
    await c.end()
  }
}
main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
