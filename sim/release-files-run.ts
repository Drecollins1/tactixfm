/**
 * Tactix FM — do the release files actually run?
 *
 *   npx --yes tsx sim/release-files-run.ts
 *
 * THE BENCH ONLY.
 *
 *   110_PREFLIGHT.sql   read-only by construction, so it is run as it is and
 *                       its answers printed. Every statement is a select; if
 *                       one were not, this would be the wrong way to find
 *                       out, so the file is checked for write verbs first.
 *
 *   110_ROLLBACK.sql    run inside ONE transaction that always rolls back.
 *                       DDL is transactional in Postgres, so the drops and
 *                       the column removal happen, are proved to parse and
 *                       to run in the order given, and are then undone.
 *
 * A rollback nobody has executed is a wish. This is the cheapest honest way
 * to know the file is not going to fail on its third statement at the worst
 * possible moment -- on the bench, where it does not matter.
 *
 * What it does NOT prove: that the ten captured bodies are right. Those come
 * from production and are not in the repository; see 110_ROLLBACK.sql.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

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

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }

/** statements, split on semicolons that end a line, comments stripped */
function statements(sql: string): string[] {
  const withoutComments = sql
    .split(/\r?\n/)
    .filter((l) => !/^\s*--/.test(l))
    .join('\n')
  return withoutComments
    .split(/;\s*(?:\r?\n|$)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)
    await c.query(`set statement_timeout = '120s'`)

    /* ---------------------------------------------------------- preflight */
    rule('110_PREFLIGHT.sql -- read-only, run as it is')
    const pre = readFileSync('supabase/migrations/110_PREFLIGHT.sql', 'utf8')
    const preStmts = statements(pre)
    const writes = preStmts.filter((s) =>
      /^\s*(insert|update|delete|alter|create|drop|truncate|grant|revoke)\b/i.test(s))
    if (writes.length > 0) {
      say(`   REFUSING: it is meant to be read-only and ${writes.length}`)
      say('   statement(s) are not selects:')
      for (const w of writes) say(`     ${w.slice(0, 90)}`)
      process.exit(2)
    }
    say(`   ${preStmts.length} statements, all selects`)
    for (const [i, s] of preStmts.entries()) {
      const r = await c.query(s)
      const head = s.replace(/\s+/g, ' ').slice(0, 64)
      say(`   [${String(i + 1).padStart(2)}] ${r.rows.length} row(s)  ${head}`)
      /* the answers that decide the rollback are worth printing in full */
      if (/verdict/.test(s) || /definitions/.test(s)) {
        for (const row of r.rows as Record<string, unknown>[]) {
          say('        ' + Object.entries(row)
            .map(([k, v]) => `${k}=${String(v)}`).join('  '))
        }
      }
      if (/must_be_zero|matches|offers_awaiting/.test(s)) {
        for (const row of r.rows as Record<string, unknown>[]) {
          say('        ' + JSON.stringify(row))
        }
      }
    }

    /* ---------------------------------------------------------- rollback */
    rule('110_ROLLBACK.sql -- inside a transaction that always rolls back')
    const rb = readFileSync('supabase/migrations/110_ROLLBACK.sql', 'utf8')
    const rbStmts = statements(rb)
    say(`   ${rbStmts.length} statements`)
    await c.query('begin')
    try {
      for (const [i, s] of rbStmts.entries()) {
        const head = s.replace(/\s+/g, ' ').slice(0, 70)
        try {
          const r = await c.query(s)
          say(`   [${String(i + 1).padStart(2)}] ok   ${r.rows.length} row(s)  ${head}`)
          if (/must_be_zero/.test(s) || /should_be_zero/.test(s)) {
            for (const row of r.rows as Record<string, unknown>[]) {
              say('        ' + JSON.stringify(row))
            }
          }
        } catch (e) {
          say(`   [${String(i + 1).padStart(2)}] FAILED  ${head}`)
          say(`        ${String((e as Error).message).split('\n')[0]}`)
          throw e
        }
      }
      say('')
      say('   every statement ran. Rolling it all back now.')
    } finally {
      await c.query('rollback')
    }

    /* and the bench is as it was */
    rule('AND THE BENCH IS UNTOUCHED')
    for (const [label, sql] of [
      ['loans table', `select to_regclass('public.loans') is not null as there`],
      ['owner_club_id', `select count(*)::int as there from pg_attribute
         where attrelid='public.players'::regclass and attname='owner_club_id'
           and attnum > 0 and not attisdropped`],
      ['the guard', `select count(*)::int as there from pg_trigger
         where tgname='players_on_loan_guard'`],
      ['answer_loan', `select count(*)::int as there from pg_proc
         where proname='answer_loan' and pronamespace='public'::regnamespace`],
    ] as [string, string][]) {
      const r = await c.query(sql)
      say(`   ${label.padEnd(16)} ${JSON.stringify(r.rows[0])}`)
    }
    say()
  } finally { await c.end() }
}
main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
