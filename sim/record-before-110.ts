/**
 * Tactix FM — record what the bench holds before 110 splices it
 *
 *   npx --yes tsx sim/record-before-110.ts
 *
 * THE BENCH ONLY. requireBenchConnection checks the address before a client
 * is built and requireBenchServer asks the database which cluster answered,
 * before anything is read.
 *
 * WHY THIS EXISTS SEPARATELY. sim/apply-bench-migration.ts records the
 * current definition of every function its migration `create or replace`s,
 * found by reading the file. 110 does not replace the existing functions --
 * it SPLICES them inside a `do` block, so that regex sees none of them and
 * the nine bodies it is about to rewrite would go unrecorded. Those nine are
 * exactly the ones whose current state cannot be reconstructed from this
 * repository: sell_player is 032 plus 033's substitution, and set_lineup and
 * restore_lineups match no text here at all.
 *
 * Nothing is written to the database. One folder, .110-bench/before.sql, and
 * an existing one is refused rather than overwritten -- a second run would
 * record the post-splice bodies over the pre-splice ones, which is how the
 * capture taken before 089 was lost.
 */
import { Client } from 'pg'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

/** every function 110 splices, plus the two it deliberately leaves alone so
 *  that a later claim about them can be checked against this file */
const SPLICED = [
  'complete_offer', 'make_offer', 'sell_player', 'buy_player',
  'offer_for_star', 'promote_prospect', 'set_not_for_sale',
  'player_state', 'replace_squad',
]
const UNTOUCHED = ['apply_ageing', 'apply_rollover', 'set_lineup', 'restore_lineups']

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

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)

  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)

    const dir = '.110-bench'
    mkdirSync(dir, { recursive: true })
    const at = `${dir}/before.sql`
    if (existsSync(at)) {
      console.error(`${at} already exists and holds an EARLIER capture. Refusing`)
      console.error('to overwrite it: a second run records post-splice bodies.')
      process.exit(1)
    }

    const out: string[] = [
      '-- The bench as it stood before migration 110 was applied.',
      `-- Taken ${new Date().toISOString()} from ${ref}.`,
      '-- Restore a single function by running its block below.',
      '',
    ]
    for (const name of [...SPLICED, ...UNTOUCHED]) {
      const r = await c.query(
        `select pg_get_functiondef(p.oid) as d,
                length(replace(p.prosrc, chr(13), '')) as len,
                md5(replace(p.prosrc, chr(13), '')) as fp
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = $1
          order by p.oid`, [name])
      if (r.rows.length === 0) {
        console.log(`   ${name.padEnd(18)} does not exist on the bench`)
        out.push(`-- ${name}: did not exist\n`)
        continue
      }
      for (const row of r.rows as { d: string; len: number; fp: string }[]) {
        console.log(`   ${name.padEnd(18)} ${String(row.len).padStart(6)} chars  ${row.fp}`)
        out.push(`-- ${name}  (${row.len} chars, md5 ${row.fp})\n${row.d};\n`)
      }
    }
    writeFileSync(at, out.join('\n'))
    console.log(`\nwritten to ${at}`)
  } finally {
    await c.end()
  }
}

main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
