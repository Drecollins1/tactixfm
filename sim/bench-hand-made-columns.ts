/**
 * Tactix FM — the columns production has and no migration creates
 *
 *   npx --yes tsx sim/bench-hand-made-columns.ts            report only
 *   npx --yes tsx sim/bench-hand-made-columns.ts --apply     add them
 *
 * THE BENCH ONLY.
 *
 * `offers` and `transfers` were created by hand in the SQL editor -- both
 * tables carry a note saying so, and the 19 November catalogue capture found
 * `offers` has no foreign keys at all, not even on player_id. So production
 * holds columns that no migration in this repository creates, and the bench
 * does not: sim/loans.ts stopped on `offers.decided_at`, which
 * complete_offer has written on production since 069.
 *
 * This lists what the deployed functions require and the bench lacks, and
 * with --apply adds exactly those. It is bench repair, not a release: the
 * production side of this gap is already there, which is the whole reason
 * the functions that use these columns work on production and failed here.
 */
import { Client } from 'pg'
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

/**
 * Each one is named by a deployed function this repository DOES hold, so none
 * of them is a guess about production's shape:
 *   offers.decided_at   complete_offer and respond_offer (069, 063)
 *   offers.message      respond_offer writes it; /api/offers selects it
 *   offers.rounds       respond_offer counts counters with it
 *   offers.counter_fee  respond_offer and complete_offer both read it
 */
const WANTED: [string, string, string][] = [
  ['offers', 'decided_at', 'timestamptz'],
  ['offers', 'message', 'text'],
  ['offers', 'rounds', 'integer not null default 0'],
  ['offers', 'counter_fee', 'integer'],
  ['offers', 'expires_at', 'timestamptz'],
  ['offers', 'swap_player_id', 'uuid'],
  ['transfers', 'from_club_name', 'text'],
  ['transfers', 'to_club_name', 'text'],
  ['transfers', 'swap_with_name', 'text'],
  ['transfers', 'swap_with', 'uuid'],
]

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)
    const apply = process.argv.includes('--apply')

    const missing: [string, string, string][] = []
    for (const [table, col, type] of WANTED) {
      const n = Number((await c.query(
        `select count(*)::int n from information_schema.columns
          where table_schema='public' and table_name=$1 and column_name=$2`,
        [table, col])).rows[0].n)
      if (n === 0) missing.push([table, col, type])
      console.log(`   ${`${table}.${col}`.padEnd(28)} ${n ? 'present' : 'MISSING'}`)
    }

    if (missing.length === 0) { console.log('\nnothing to add'); return }
    if (!apply) {
      console.log(`\n${missing.length} missing. Re-run with --apply to add them.`)
      return
    }
    for (const [table, col, type] of missing) {
      await c.query(`alter table public.${table} add column if not exists ${col} ${type}`)
      console.log(`   added ${table}.${col}`)
    }
    console.log('\nadded')
  } finally {
    await c.end()
  }
}

main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
