/** Tactix FM — what statement_timeout does this connection actually get?
 *  Read-only, bench only. Written because `set statement_timeout` from the
 *  loan harness did not stop the concurrency tests being cancelled.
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
    const g = async (label: string) => {
      const r = await c.query('show statement_timeout')
      console.log(label, JSON.stringify(r.rows[0]))
    }
    await g('fresh           ')
    await c.query(`set statement_timeout = '60s'`)
    await g('after session set')
    await c.query('begin')
    await g('inside a tx     ')
    await c.query(`set local statement_timeout = '60s'`)
    await g('after set local ')
    await c.query('rollback')
    await g('after rollback  ')
    const who = await c.query(
      `select current_user as who, inet_server_port() as port,
              current_setting('lock_timeout') as lock_timeout`)
    console.log(JSON.stringify(who.rows[0]))
  } finally { await c.end() }
}
main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
