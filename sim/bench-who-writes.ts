/** Tactix FM — which role does a write arrive as? Read-only, bench only.
 *
 *    npx --yes tsx sim/bench-who-writes.ts
 *
 * The capture trigger has to tell the test's own writes from everybody
 * else's. A session GUC does that for a connection the test owns; the app's
 * connections are a pool it does not own, so for the browser journey the
 * only handle is the ROLE a write arrives as. This prints what that is for
 * this connection, and what roles exist, so the allow-list is read off the
 * database rather than guessed.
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
    const who = await c.query(
      `select current_user, session_user,
              current_setting('tactix.capture', true) as capture_guc`)
    console.log('this connection:', JSON.stringify(who.rows[0]))
    const roles = await c.query(
      `select rolname, rolcanlogin from pg_roles
        where rolname in ('postgres','authenticator','service_role',
                          'authenticated','anon','supabase_admin')
        order by rolname`)
    console.log('\nroles that matter:')
    for (const r of roles.rows as Record<string, unknown>[]) {
      console.log(`   ${String(r.rolname).padEnd(16)} can log in: ${String(r.rolcanlogin)}`)
    }
    /* a custom GUC with a dotted name needs no declaration; prove it */
    await c.query(`select set_config('tactix.capture', 'probe', false)`)
    console.log('\nafter set_config, the GUC reads:',
      String(Object.values((await c.query(
        `select current_setting('tactix.capture', true) as g`)).rows[0] as object)[0]))
    await c.query(`select set_config('tactix.capture', '', false)`)
  } finally { await c.end() }
}
main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
