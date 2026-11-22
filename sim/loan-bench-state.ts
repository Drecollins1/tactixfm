/**
 * Tactix FM — what the bench has to work with
 *
 *   npx --yes tsx sim/loan-bench-state.ts
 *
 * Read-only, bench only. Printed before staging anything so the harness is
 * written against what is really there rather than what production has.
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

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)

    const show = async (label: string, sql: string) => {
      console.log(`\n${label}`)
      const r = await c.query(sql)
      if (r.rows.length === 0) { console.log('   (none)'); return }
      for (const row of r.rows) {
        console.log('   ' + Object.entries(row as Record<string, unknown>)
          .map(([k, v]) => `${k}=${v === null ? 'null' : String(v)}`).join('  '))
      }
    }

    await show('SEASONS', `select season_number, is_active, start_date, end_date,
                                  aged_at, discipline_cleared_at from seasons
                            order by season_number`)
    await show('GATE', `select end_date, rollover_gate_at(end_date) as gate,
                               loan_returns_at() as returns_at,
                               transfer_window_open() as window_open
                          from seasons where is_active`)
    await show('MANAGERS', `select m.id, m.coins,
                                   (select name from clubs where claimed_by = m.id) as club
                              from managers m order by m.coins desc`)
    await show('CLUBS WITH A MANAGER', `
      select c.id, c.name, c.league_tier, c.squad_selected_at is not null as picked,
             squad_load(c.id) as load, playable(c.id) as playable,
             (select count(*) from players p where p.club_id = c.id and p.position='GK') as gk
        from clubs c where c.claimed_by is not null order by c.name`)
    await show('LEAGUES', `select l.id, l.name, l.tier,
                                  (select count(*) from league_clubs lc where lc.league_id = l.id) as clubs
                             from leagues l order by l.name`)
    await show('MATCHES BY STATUS', `select status, count(*) from matches group by status order by 1`)
    await show('SPLICE MARKERS', `
      select p.proname as fn,
             string_agg(m.mark, ',' order by m.mark) as found
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        cross join (values ('110-1'),('110-2'),('110-3'),('110-4'),('110-5'),
                           ('110-6'),('110-7'),('110-8'),('110-8b'),('110-9'),
                           ('110-10'),('110-11'),('110-12'),('110-13'),
                           ('110-14'),('110-15'),('110-16')) as m(mark)
       where n.nspname='public' and position(m.mark in p.prosrc) > 0
       group by p.proname order by p.proname`)
  } finally {
    await c.end()
  }
}

main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
