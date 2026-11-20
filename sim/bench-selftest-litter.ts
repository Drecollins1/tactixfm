/** Tactix FM — has the capture self-test left anything on the bench?
 *  Read-only, bench only.
 *    npx --yes tsx sim/bench-selftest-litter.ts
 *
 * The self-test writes real rows and relies on its own clean-up, which is
 * the very thing it is testing -- so what it leaves behind is checked by
 * something else.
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

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)
    const show = async (label: string, sql: string, p: unknown[] = []) => {
      const r = await c.query(sql, p)
      console.log(`${label}: ${r.rows.length === 0 ? '(none)'
        : JSON.stringify(r.rows).slice(0, 300)}`)
    }
    await show('notifications it made',
      `select id, kind from notifications where kind like 'selftest%'`)
    await show('clubs it renamed',
      `select id, name from clubs where name like '%(selftest)%'`)
    await show('transfers it made',
      `select id, price from transfers where price = 777 and transfer_type='transfer'`)
    await show('capture apparatus: functions',
      `select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='public' and p.proname like '__tactix_test%'`)
    await show('capture apparatus: tables',
      `select table_name from information_schema.tables
        where table_schema='public' and table_name like '__tactix_test_writes'`)
    await show('capture apparatus: triggers',
      `select c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
        where t.tgname = '__tactix_test_watch_t'`)
    await show('a capture GUC left set anywhere in this session',
      `select coalesce(current_setting('tactix.capture', true), '(unset)') as g`)
    await show('the loan_move announcement',
      `select coalesce(current_setting('tactix.loan_move', true), '(unset)') as g`)

    /**
     * --clean removes the self-test's OWN fixtures, which are identifiable
     * because it stamps every one with a `selftest` kind. A run of the
     * self-test that dies partway leaves some: the one that died on a check
     * constraint left a `selftest_outsider` notification behind, which is
     * exactly the sort of thing this script exists to notice.
     *
     * It touches nothing else. The capture apparatus is taken off by
     * sim/loan-harness-repair.ts --apply, which knows how.
     */
    if (process.argv.includes('--clean')) {
      const n = await c.query(`delete from notifications where kind like 'selftest%'`)
      console.log(`\nremoved ${n.rowCount ?? 0} notification(s) stamped selftest*`)
      await show('and now', `select id, kind from notifications where kind like 'selftest%'`)
    } else {
      console.log('\nREPORT ONLY. Pass --clean to remove rows stamped selftest*.')
    }
  } finally { await c.end() }
}
main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
