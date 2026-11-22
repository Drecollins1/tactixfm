/**
 * Tactix FM — put the loan grants back on the bench.
 *
 *   npx --yes tsx sim/bench-regrant-loans.ts            report
 *   npx --yes tsx sim/bench-regrant-loans.ts --apply    and grant
 *
 * WHY IT EXISTS. 110_ROLLBACK.sql now opens with its own `begin; revoke …;
 * commit;` -- step 0, which stops new loans while a withdrawal happens. The
 * rehearsal runner in sim/release-files-run.ts executed the file statement by
 * statement, so that `commit` committed, and the bench was left with
 * propose_loan and answer_loan revoked from service_role.
 *
 * That is the rehearsal runner's bug, fixed there; this is the broom. It
 * grants back exactly what migration 110 grants and nothing else.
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

/** exactly what 110 grants, with the signatures it uses */
const WANT: [string, string][] = [
  ['propose_loan', 'uuid, uuid, integer'],
  ['answer_loan', 'uuid, uuid, text'],
  ['loan_close', 'uuid, text'],
  ['return_loan_early', 'uuid, uuid'],
  ['return_loans_at_rollover', ''],
  ['expire_loans', ''],
  ['squad_load', 'uuid'],
  ['playable', 'uuid'],
  ['loan_fee_cap', 'integer, integer'],
  ['rollover_gate_at', 'timestamptz'],
  ['loan_returns_at', ''],
  ['loan_lock', 'uuid[]'],
  ['loan_match_in_play', 'uuid[]'],
]

async function main() {
  const apply = process.argv.includes('--apply')
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)
    let missing = 0
    for (const [name, args] of WANT) {
      const r = await c.query(
        `select coalesce(array_to_string(proacl, ' '), 'DEFAULT') as acl
           from pg_proc where proname=$1 and pronamespace='public'::regnamespace`,
        [name])
      if (r.rows.length === 0) { console.log(`${name.padEnd(26)} absent`); continue }
      const acl = String((r.rows[0] as { acl: string }).acl)
      const has = /service_role=/.test(acl)
      console.log(`${name.padEnd(26)} ${has ? 'ok' : 'MISSING service_role'}  ${acl}`)
      if (has) continue
      missing++
      if (!apply) continue
      await c.query(`grant execute on function public.${name}(${args}) to service_role`)
      const after = await c.query(
        `select coalesce(array_to_string(proacl, ' '), 'DEFAULT') as acl
           from pg_proc where proname=$1 and pronamespace='public'::regnamespace`,
        [name])
      console.log(`${' '.repeat(26)} -> ${String((after.rows[0] as { acl: string }).acl)}`)
    }
    console.log(`\n${missing} function(s) were missing the grant`)
    if (missing > 0 && !apply) console.log('REPORT ONLY. Pass --apply to grant.')
  } finally { await c.end() }
}
main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
