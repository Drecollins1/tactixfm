/**
 * Tactix FM — run a READ-ONLY SQL file against the bench and print the result.
 *
 *   npx --yes tsx sim/read-sql-on-bench.ts supabase/migrations/NAME_AUDIT.sql
 *
 * WHAT IT IS FOR. The audit files in supabase/migrations are written to be
 * run by hand on PRODUCTION, where this worktree has no key. Before one of
 * them is handed over it should be known to PARSE and to return what it
 * claims -- and the bench is the only place that can be found out.
 *
 * READ-ONLY IS ENFORCED BY THE SERVER, NOT BY READING THE FILE.
 * The transaction is opened `read only`, so Postgres itself refuses any
 * insert, update, delete or DDL in it, whatever the file contains. Then it is
 * rolled back regardless. A file that tries to write fails here with the
 * database's own error, which is exactly the signal wanted.
 *
 * THE BENCH ONLY. requireBenchConnection asks the server which project it is
 * before anything runs.
 */
import { Client } from 'pg'
import fs from 'node:fs'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

function env() {
  for (const file of ['.env.test.local', '.env.local']) {
    let text = ''
    try { text = readFileSync(file, 'utf8') } catch { continue }
    for (const line of text.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

function named(): string {
  const found = process.argv.find((a) => a.endsWith('.sql'))
  if (found) return found
  console.error('name the file: npx tsx sim/read-sql-on-bench.ts supabase/migrations/X.sql')
  process.exit(1)
}

async function main() {
  env()
  const file = named()
  const ref = requireBenchConnection(process.env.TEST_PG)
  const client = new Client({ connectionString: process.env.TEST_PG })
  await client.connect()
  await requireBenchServer(client, ref)

  const sql = readFileSync(file, 'utf8').split('\r\n').join('\n')
  console.log(`${file}   against the bench, read only`)
  console.log()

  /**
   * --csv <path> writes the result the way the Supabase editor's Export
   * button does, so the production path -- run the query, download the CSV,
   * feed it to sim/plan-renames.ts --csv -- can be rehearsed here end to end
   * instead of being tried for the first time on production.
   */
  const csvAt = process.argv.indexOf('--csv')
  const csvOut = csvAt >= 0 ? process.argv[csvAt + 1] : null

  /**
   * A FILE THAT BRINGS ITS OWN TRANSACTION runs as it is. The generated
   * precheck opens its own, builds temporary tables -- which a read-only
   * transaction may not -- and ends in rollback. Wrapping it would collide,
   * so --self-transaction runs it verbatim, and refuses anything that does
   * not actually end in a rollback.
   */
  if (process.argv.includes('--self-transaction')) {
    if (!/rollback;s*$/.test(sql.trimEnd())) {
      console.error('refusing: --self-transaction needs a file whose last statement is rollback;')
      process.exit(1)
    }
    const res = await client.query(sql)
    for (const r of (Array.isArray(res) ? res : [res])) {
      if (!r.rows || r.rows.length === 0) continue
      console.log(JSON.stringify(r.rows.slice(0, 12), null, 1))
      console.log(`(${r.rows.length} rows)`)
      console.log()
    }
    await client.end()
    return
  }

  await client.query('begin read only')
  try {
    const res = await client.query(sql)
    const sets = Array.isArray(res) ? res : [res]
    if (csvOut) {
      const last = sets[sets.length - 1]
      const cols = last.rows.length ? Object.keys(last.rows[0]) : []
      const cell = (v: unknown) => {
        const s = v === null || v === undefined ? '' : String(v)
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
      }
      const lines = [cols.join(',')]
      for (const r of last.rows as Record<string, unknown>[]) {
        lines.push(cols.map((c) => cell(r[c])).join(','))
      }
      fs.writeFileSync(csvOut, lines.join('\n') + '\n')
      console.log(`${last.rows.length} rows written to ${csvOut}`)
      // the finally below rolls back and closes; doing it here as well made
      // the close happen twice and printed "Client was closed"
      return
    }
    for (const r of sets) {
      if (!r.rows || r.rows.length === 0) continue
      const cols = Object.keys(r.rows[0])
      const width: Record<string, number> = {}
      for (const c of cols) {
        width[c] = Math.min(
          62,
          Math.max(c.length, ...r.rows.map((x: Record<string, unknown>) => String(x[c] ?? '').length)),
        )
      }
      console.log(cols.map((c) => c.toUpperCase().padEnd(width[c])).join('  '))
      console.log(cols.map((c) => '-'.repeat(width[c])).join('  '))
      for (const row of r.rows) {
        console.log(cols.map((c) => String(row[c] ?? '').slice(0, 62).padEnd(width[c])).join('  '))
      }
      console.log(`(${r.rows.length} rows)`)
      console.log()
    }
  } finally {
    await client.query('rollback')
    await client.end()
  }
}

main().catch((e) => { console.error(String(e?.message ?? e)); process.exit(1) })
