/**
 * Tactix FM — put 089 on the bench
 *
 *   npx --yes tsx sim/apply-089-bench.ts
 *   npx --yes tsx sim/apply-089-bench.ts --dry-run
 *
 * THE BENCH ONLY (project zmbyehqbmvbooxrhxhkw). requireBenchConnection
 * asks the database which one it is before a single statement runs, so a
 * connection string pointing at production is refused by the server's own
 * answer rather than by reading the string -- the lesson of the guard work
 * in PR #9, where a substring check accepted every project in the world.
 *
 * WHAT IT RECORDS FIRST. The current definitions of the four functions 089
 * replaces are written to .089-bench/before.sql before anything is applied,
 * so the bench can be put back exactly as it was without archaeology.
 */
import { Client } from 'pg'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

const DRY = process.argv.includes('--dry-run')
/** the migration to apply; 089 unless another is named on the command line */
const MIGRATION = process.argv.find((a) => a.endsWith('.sql'))
  ?? 'supabase/migrations/089_a_man_sent_off_takes_no_further_part.sql'
/** every function the named migration defines, read out of the file itself */
const TOUCHES = [...new Set(
  [...readFileSync(MIGRATION, 'utf8').matchAll(/create or replace function public.([a-z_]+)/gi)]
    .map((m) => m[1]),
)]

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
  if (!conn) throw new Error('TEST_PG is not set; .env.test.local is where it lives')

  // the address is checked BEFORE a client is built, so a wrong database
  // is never dialled; the server is then asked which one it really is
  const ref = requireBenchConnection(conn)

  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)

    console.log('RECORDING WHAT IS THERE NOW')
    const before: string[] = []
    for (const name of TOUCHES) {
      const r = await c.query(
        `select pg_get_functiondef(p.oid) as d
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = $1`, [name])
      if (r.rows.length === 0) { console.log(`   ${name.padEnd(16)} does not exist yet`); continue }
      for (const row of r.rows) before.push(`-- ${name}\n${row.d};\n`)
      console.log(`   ${name.padEnd(16)} ${r.rows.length} definition(s) recorded`)
    }
    // one folder per migration, so applying 090 cannot overwrite what was
    // recorded before 089 -- which is exactly what it did once
    const dir = `.${(MIGRATION.split('/').pop() ?? 'mig').slice(0, 3)}-bench`
    mkdirSync(dir, { recursive: true })
    writeFileSync(`${dir}/before.sql`, before.join('\n'))
    console.log(`   written to ${dir}/before.sql\n`)

    if (DRY) { console.log('--dry-run: nothing applied.'); return }

    console.log(`APPLYING ${MIGRATION.split('/').pop()}`)
    await c.query(readFileSync(MIGRATION, 'utf8'))
    console.log('   applied\n')

    console.log('READING IT BACK')
    for (const name of TOUCHES) {
      const r = await c.query(
        `select pg_get_functiondef(p.oid) as d
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = $1`, [name])
      const has = r.rows.some((x) => String(x.d).includes('SENT_OFF') || name === 'sent_off_in')
      console.log(`   ${name.padEnd(16)} ${r.rows.length ? 'present' : 'MISSING'}${has ? ', refuses a sent-off man' : ''}`)
    }
  } finally {
    await c.end()
  }
}

main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
