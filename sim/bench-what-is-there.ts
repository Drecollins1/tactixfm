/**
 * What does the bench actually hold? (a probe, writes nothing)
 *
 *   npx --yes tsx sim/bench-what-is-there.ts
 *
 * The bench is not production and has never been claimed to be. Before a
 * harness installs anything it has to know which of the functions it needs
 * are there at all, which are a different vintage, and which are missing --
 * sim/completion-waits.ts learned this the hard way with a pre-082
 * restore_lineups that made one of its cases pass by doing nothing.
 */

import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

function env() {
  for (const f of ['.env.test.local', '.env.local']) {
    let t = ''
    try {
      t = readFileSync(f, 'utf8')
    } catch {
      continue
    }
    for (const line of t.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

const WANTED = [
  'apply_ageing',
  'set_training_focus',
  'upgrade_training',
  'make_offer',
  'complete_offer',
  'sell_player',
  'squad_values',
  'market_pool',
  'buy_player',
  'ai_offers_round',
  'promote_prospect',
  'release_prospect',
  'replace_squad',
  'transfer_window_open',
]

async function main() {
  env()
  const PG = process.env.TEST_PG
  const db = new Client({ connectionString: PG })
  await db.connect()
  const ref = requireBenchConnection(PG)
  await requireBenchServer(db, ref)

  const r = await db.query(
    `select p.proname, pg_get_function_identity_arguments(p.oid) as args,
            length(p.prosrc) as chars
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = any($1)
      order by p.proname`,
    [WANTED],
  )
  const found = new Map<string, string>()
  for (const row of r.rows as { proname: string; args: string; chars: number }[]) {
    found.set(row.proname, `${row.args} -> ${row.chars} chars`)
  }
  for (const w of WANTED) {
    console.log(`${found.has(w) ? 'yes' : 'NO '}  ${w.padEnd(20)} ${found.get(w) ?? ''}`)
  }

  const cols = await db.query(
    `select column_name from information_schema.columns
      where table_name = 'players'
        and column_name in ('no_fee','apps','training_focus','academy_club_id','is_star','market_tier')
      order by column_name`,
  )
  console.log('\nplayers columns:', (cols.rows as { column_name: string }[]).map((c) => c.column_name).join(', '))

  const clubs = await db.query(
    `select count(*) filter (where claimed_by is not null) as human,
            count(*) as total from clubs`,
  )
  console.log('clubs:', JSON.stringify(clubs.rows[0]))

  await db.end()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
