/** Tactix FM — which tables have a single uuid `id`, so a row-level audit
 *  trigger can key on it? Read-only, bench only.
 *    npx --yes tsx sim/bench-id-columns.ts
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

const WATCH = ['clubs', 'managers', 'players', 'matches', 'loans', 'offers',
  'transfers', 'notifications', 'market_log', 'free_signings', 'shortlists',
  'star_offers']

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)
    for (const t of WATCH) {
      const r = await c.query(
        `select column_name, data_type, is_generated, is_identity
           from information_schema.columns
          where table_schema='public' and table_name=$1 and column_name='id'`, [t])
      const exists = await c.query(
        `select count(*)::int n from information_schema.tables
          where table_schema='public' and table_name=$1`, [t])
      const n = (exists.rows[0] as { n: number }).n
      if (!n) { console.log(`${t.padEnd(16)} TABLE ABSENT`); continue }
      if (r.rows.length === 0) { console.log(`${t.padEnd(16)} no id column`); continue }
      const row = r.rows[0] as Record<string, string>
      console.log(`${t.padEnd(16)} id ${row.data_type}`
        + `  generated=${row.is_generated}  identity=${row.is_identity}`)
    }
    /* and the generated columns anywhere in these tables, which a restore
       may not assign */
    const gen = await c.query(
      `select table_name, column_name, is_generated, is_identity
         from information_schema.columns
        where table_schema='public' and table_name = any($1)
          and (is_generated <> 'NEVER' or is_identity = 'YES')`, [WATCH])
    console.log('\ngenerated or identity columns in those tables:')
    if (gen.rows.length === 0) console.log('   (none)')
    for (const g of gen.rows as Record<string, string>[]) {
      console.log(`   ${g.table_name}.${g.column_name}`
        + ` generated=${g.is_generated} identity=${g.is_identity}`)
    }
  } finally { await c.end() }
}
main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
