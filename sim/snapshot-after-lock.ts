/**
 * Tactix FM — does a statement that WAITED on a lock then see the committed
 * value? Bench only. Writes into its own temporary table and drops it.
 *
 * WHY. Section V of sim/loans.ts showed the club lock being taken (the
 * second transaction waited) and then the purchase going through anyway. The
 * question that decides whether loan_lock is enough is this one: in READ
 * COMMITTED, when a plpgsql function blocks on a row lock and then carries
 * on, do its LATER statements see a snapshot taken after the other
 * transaction committed, or the one from when the outer statement began?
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
  const c2 = new Client({ connectionString: conn })
  await c.connect(); await c2.connect()
  try {
    await requireBenchServer(c, ref)
    await c.query('drop table if exists public.__snap_probe')
    await c.query('create table public.__snap_probe (id int primary key, n int)')
    await c.query('insert into public.__snap_probe values (1, 0), (2, 0)')
    await c.query(`
      create or replace function public.__snap_fn() returns int
      language plpgsql as $$
      declare v int;
      begin
        -- block here, exactly as loan_lock does
        perform 1 from public.__snap_probe where id = 1 for update;
        -- and then count, exactly as squad_load does afterwards
        select sum(n) into v from public.__snap_probe;
        return v;
      end $$`)
    await c.query(`create or replace function public.__snap_sum() returns int
      language sql stable as $$ select sum(n)::int from public.__snap_probe $$`)
    await c.query(`
      create or replace function public.__snap_fn_stable() returns int
      language plpgsql as $$
      begin
        perform 1 from public.__snap_probe where id = 1 for update;
        return public.__snap_sum();
      end $$`)

    for (const fn of ['__snap_fn', '__snap_fn_stable']) {
      await c.query('update public.__snap_probe set n = 0')
      await c.query('begin')
      await c2.query('begin')
      /* c holds row 1 and raises the total to 10 */
      await c.query('select 1 from public.__snap_probe where id = 1 for update')
      await c.query('update public.__snap_probe set n = 10 where id = 2')

      let settled = false
      const p = c2.query(`select ${fn}() as v`)
        .then((r) => { settled = true; return Number((r.rows[0] as { v: number }).v) })
        .catch((e: Error) => { settled = true; return `ERR ${e.message}` })
      await new Promise((r) => setTimeout(r, 1000))
      console.log(`${fn}: blocked after 1s? ${!settled}`)
      await c.query('commit')
      const got = await p
      console.log(`${fn}: after the other transaction committed 10, it read ${got}`)
      console.log(`${fn}: ${got === 10
        ? 'FRESH SNAPSHOT -- a lock then a count is enough'
        : 'STALE SNAPSHOT -- the lock is not enough on its own'}`)
      await c2.query('rollback')
    }
  } finally {
    try { await c.query('drop function if exists public.__snap_fn()') } catch { /* */ }
    try { await c.query('drop function if exists public.__snap_fn_stable()') } catch { /* */ }
    try { await c.query('drop function if exists public.__snap_sum()') } catch { /* */ }
    try { await c.query('drop table if exists public.__snap_probe') } catch { /* */ }
    await c.end(); await c2.end()
  }
}
main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
