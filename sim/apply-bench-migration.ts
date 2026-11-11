/**
 * Tactix FM — put a migration on the bench
 *
 *   npx --yes tsx sim/apply-bench-migration.ts supabase/migrations/091_x.sql
 *   npx --yes tsx sim/apply-bench-migration.ts supabase/migrations/091_x.sql --dry-run
 *
 * THE BENCH ONLY (project zmbyehqbmvbooxrhxhkw). requireBenchConnection
 * asks the database which one it is before a single statement runs, so a
 * connection string pointing at production is refused by the server's own
 * answer rather than by reading the string -- the lesson of the guard work
 * in PR #9, where a substring check accepted every project in the world.
 *
 * WHAT IT RECORDS FIRST, AND WHY IT WILL NOT OVERWRITE IT.
 *
 * The current definitions of every function the migration replaces go to
 * .<nnn>-bench/before.sql before anything is applied. ONE FOLDER PER
 * MIGRATION, and an existing recording is REFUSED rather than replaced.
 *
 * Both rules are scar tissue. This script once wrote into a single fixed
 * folder, so applying 090 destroyed the exact capture taken before 089, and
 * 089's rollback had to be reconstructed from the migrations instead -- a
 * claim about what the bench should have held, not a record of what it did.
 * A second run of the SAME migration would do the same damage, recording the
 * post-change definitions over the pre-change ones, which is why an existing
 * file stops the run instead of being written through.
 */
import { Client } from 'pg'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

const DRY = process.argv.includes('--dry-run')
const FORCE = process.argv.includes('--keep-existing-recording')
/** the migration to apply. It must be NAMED: guessing one is how the wrong
 *  thing gets applied, and this script used to default to 089. */
function named(): string {
  const found = process.argv.find((a) => a.endsWith('.sql'))
  if (found) return found
  console.error('name the migration: npx tsx sim/apply-bench-migration.ts supabase/migrations/NNN_x.sql')
  process.exit(1)
}
const MIGRATION = named()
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
    const at = `${dir}/before.sql`
    if (existsSync(at) && !FORCE) {
      // the one already there was taken BEFORE the change; this one would be
      // taken after it. Replacing the first with the second is how the
      // pre-089 capture was lost.
      throw new Error(
        `${at} already exists and holds an EARLIER capture. Refusing to ` +
        `overwrite it: a second run records post-change definitions. Move ` +
        `it aside first, or pass --keep-existing-recording to apply without ` +
        `recording again.`)
    }
    if (existsSync(at) && FORCE) {
      console.log(`   ${at} kept as it is (earlier capture); nothing recorded now\n`)
    } else {
      writeFileSync(at, before.join('\n'))
      console.log(`   written to ${at}\n`)
    }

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
