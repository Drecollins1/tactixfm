/** Tactix FM — what the loan harness has left on the bench. Read-only. */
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
    for (const [label, sql] of [
      ['loan transfers still on the bench',
       `select transfer_type, count(*), min(created_at) as oldest, max(created_at) as newest
          from transfers where transfer_type in ('loan','loan_return')
         group by transfer_type`],
      ['by player',
       `select player_id, transfer_type, count(*) from transfers
         where transfer_type in ('loan','loan_return')
         group by player_id, transfer_type having count(*) > 1`],
      ['loans rows', 'select status, count(*) from loans group by status'],
      ['loan notices',
       `select kind, count(*) from notifications
         where kind like 'loan%' group by kind`],
      ['players still owned elsewhere',
       'select count(*) from players where owner_club_id is not null'],
    ] as [string, string][]) {
      console.log(`\n${label}`)
      const r = await c.query(sql)
      if (r.rows.length === 0) { console.log('   (none)'); continue }
      for (const row of r.rows) {
        console.log('   ' + Object.entries(row as Record<string, unknown>)
          .map(([k, v]) => `${k}=${String(v)}`).join('  '))
      }
    }
  } finally { await c.end() }
}

main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
