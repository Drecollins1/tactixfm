/**
 * Tactix FM — put the walkover migrations on the bench (chat 60)
 *
 *   npx --yes tsx sim/apply-to-bench.ts
 *
 * THE BENCH ONLY, AND IT APPLIES 085 AND 086 FOR REAL. It is how
 * sim/end-to-end-walkover.ts gets a production-shaped schema to run
 * against, and it is also the first honest test of the migrations
 * themselves: 085 had a mangled dollar-quote (`as \$` for `as $$`) from a
 * heredoc, which no amount of reading it caught and which failed here in
 * the first second.
 *
 * Each file goes in its own transaction, so a failure leaves nothing
 * half-applied. Production is never touched: the connection string comes
 * from .env.test.local, which holds the bench and nothing else.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'

for (const line of readFileSync('.env.test.local', 'utf8').split(/\r?\n/)) {
  const at = line.indexOf('='); if (at < 1 || line.trim().startsWith('#')) continue
  const k = line.slice(0, at).trim()
  if (!process.env[k]) process.env[k] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
}
const main = async () => {
  const c = new Client({ connectionString: process.env.TEST_PG! })
  await c.connect()
  for (const f of ['supabase/migrations/085_a_fixture_that_cannot_be_played.sql',
                   'supabase/migrations/086_a_match_that_stopped.sql']) {
    const sql = readFileSync(f, 'utf8')
    await c.query('begin')
    try { await c.query(sql); await c.query('commit'); console.log('applied', f) }
    catch (e) { await c.query('rollback'); console.error('FAILED', f, (e as Error).message); process.exit(1) }
  }
  const { rows } = await c.query(`select column_name from information_schema.columns
     where table_name = 'matches' and column_name in ('forfeit','abandoned','awarded_home','awarded_away')
     order by column_name`)
  console.log('matches now has:', rows.map(r => r.column_name).join(', '))
  const { rows: fns } = await c.query(`select proname, pronargs from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace where n.nspname='public'
     and proname in ('awarded_from','save_advance','finish_matches','apply_match_fatigue','resolve_forfeit')
     order by proname`)
  console.log(fns.map(r => `${r.proname}/${r.pronargs}`).join('  '))
  await c.end()
}
main()
