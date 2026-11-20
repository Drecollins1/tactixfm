/** Tactix FM — print the exact bytes of a function body around a needle.
 *  Read-only, bench only.
 *    npx tsx sim/show-anchor.ts complete_offer v_coins
 *  Used to write a splice anchor against what is INSTALLED rather than
 *  against a dump, after a 110-18 anchor that looked right matched nothing:
 *  whitespace in a deployed body is whatever the last `create or replace`
 *  happened to carry.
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
  const fn = process.argv[2]
  const needle = process.argv[3]
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)
    const r = await c.query(
      `select pg_get_functiondef(p.oid) as def from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        where n.nspname='public' and p.proname=$1`, [fn])
    const def = String((r.rows[0] as { def: string }).def)
    console.log(`length ${def.length}, carriage returns ${(def.match(/\r/g) ?? []).length}`)
    const lines = def.split('\n')
    lines.forEach((l, i) => {
      if (needle && !l.includes(needle)) return
      console.log(`${String(i + 1).padStart(4)} |${l}|`)
      console.log(`     bytes: ${JSON.stringify(l)}`)
    })
  } finally { await c.end() }
}
main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
