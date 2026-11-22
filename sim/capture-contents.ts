/** Tactix FM — what is in the capture table right now? Read-only, bench only.
 *    npx --yes tsx sim/capture-contents.ts
 *
 * Used to prove that the role allow-list really does catch the APP's writes
 * during a browser journey -- the thing a GUC cannot do, because PostgREST
 * owns that connection pool.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'
import { AUDIT, findJournals } from './loanJournal'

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
    for (const f of findJournals()) {
      const r = f.state.kind === 'present'
        ? `run ${f.state.journal.runId.slice(0, 8)}, roles [${f.state.journal.roles.join(', ')}]`
        : f.state.kind
      console.log(`journal ${f.file}: ${r}`)
    }
    const r = await c.query(
      `select tbl, op, count(*)::int as n, min(at) as first, max(at) as last
         from public.${AUDIT} group by tbl, op order by min(at)`)
    console.log('')
    if (r.rows.length === 0) { console.log('the capture table is empty'); return }
    for (const row of r.rows as Record<string, unknown>[]) {
      console.log('   ' + Object.entries(row)
        .map(([k, v]) => `${k}=${String(v)}`).join('  '))
    }
    const total = await c.query(`select count(*)::int as n from public.${AUDIT}`)
    console.log(`\ntotal ${String((total.rows[0] as { n: number }).n)} rows`)
  } finally { await c.end() }
}
main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
