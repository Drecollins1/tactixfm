/**
 * Tactix FM — what did the loan harness's concurrency phase leave on the
 * bench? READ-ONLY. Writes nothing, asks only.
 *
 *   npx --yes tsx sim/loan-harness-damage.ts
 *
 * WHY THIS EXISTS. Sections A-T of sim/loans.ts run inside one transaction
 * that always rolls back, so they leave nothing. Section U cannot: it needs
 * two connections, so it commits. Its first version then
 *
 *   - replaced transfer_window_open() OUTSIDE any transaction, so the bench
 *     was left with a window that is always open;
 *   - ran `update managers set coins = 500000` with NO where clause, and
 *     "restored" with `set coins = 1000 where coins = 500000` -- a number
 *     nobody recorded, applied to every manager it had touched and every
 *     manager it had not;
 *   - moved up to twenty players from one club to another to make room, and
 *     recorded none of them;
 *   - deleted `where created_at > now() - interval '1 hour'`, which is
 *     whatever happened in the last hour and not whatever the test made.
 *
 * So before the harness is run again, this says what state the bench is
 * actually in. Each check reports what it can establish and says so plainly
 * when it cannot: the original coin balances of the three managers it touched
 * were never written down, and no amount of looking at the bench now will
 * recover them.
 */
import { Client } from 'pg'
import { readFileSync, existsSync } from 'node:fs'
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

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }

async function rows(c: Client, sql: string, p: unknown[] = []) {
  return (await c.query(sql, p)).rows as Record<string, unknown>[]
}
async function show(c: Client, sql: string, p: unknown[] = []) {
  const r = await rows(c, sql, p)
  if (r.length === 0) { say('   (none)'); return r }
  for (const row of r) {
    say('   ' + Object.entries(row).map(([k, v]) => `${k}=${String(v)}`).join('  '))
  }
  return r
}

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)

    rule('1. THE TRANSFER WINDOW: is the real rule still installed?')
    const win = await rows(c,
      `select pg_get_functiondef(p.oid) as def
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname='public' and p.proname='transfer_window_open'`)
    if (win.length === 0) {
      say('   transfer_window_open() does not exist at all.')
    } else {
      const def = String(win[0].def)
      const forced = /select\s+true/i.test(def)
      say(`   open right now: ${String(await (async () =>
        (await rows(c, 'select transfer_window_open() as o'))[0].o)())}`)
      say(`   body delegates to transfer_window_open_at(now()): ${/transfer_window_open_at/.test(def)}`)
      say(`   body is the harness's `.concat(forced ? '"select true" STUB -- CLOBBERED' : 'stub: no'))
      say('')
      for (const l of def.split('\n')) say('     ' + l)
    }

    rule('2. MANAGERS: how many are sitting on the harness\'s numbers?')
    await show(c, 'select id, coins from managers order by id')
    await show(c,
      `select coins, count(*)::int as managers from managers
        group by coins order by count(*) desc limit 12`)
    say('')
    say('   Three managers were set to 500000 and then "restored" to 1000.')
    say('   Their real balances were read into a variable the harness never')
    say('   used, so they are NOT recoverable from the bench. Reported, not')
    say('   invented.')

    rule('3. SQUAD SIZES: did the room-making move players and leave them?')
    say('  every club, biggest squad first -- the phase chose the top THREE by')
    say('  this count, and moved men from the third into the second:')
    await show(c,
      `select c.id, c.name, count(p.id)::int as at_the_club
         from clubs c left join players p on p.club_id = c.id
        group by c.id, c.name order by at_the_club desc, c.name`)
    await show(c,
      `select count(*)::int as clubs,
              (select count(*)::int from players) as players_total,
              (select count(*)::int from players where club_id is null) as free_agents,
              (select count(*)::int from players where academy_club_id is not null) as academy
         from clubs`)
    say('  every column on players, looking for anything that records a move:')
    await show(c,
      `select string_agg(column_name, ', ' order by ordinal_position) as columns
         from information_schema.columns
        where table_schema='public' and table_name='players'`)
    say('  -- so there is NO per-player evidence of a move. No created_at, no')
    say('  updated_at, nothing. A hand-written UPDATE of club_id writes no')
    say('  transfers row either, and the ids were never saved, so WHICH men')
    say('  moved cannot be established from this database at any later date.')
    say('  The counts can be, and are, above.')
    say('  outside 18..28:')
    await show(c,
      `select c.id, c.name,
              (select count(*)::int from players p where p.club_id=c.id) as at_the_club,
              public.squad_load(c.id) as load
         from clubs c
        where (select count(*) from players p where p.club_id=c.id) > 28
           or (select count(*) from players p where p.club_id=c.id) < 18
        order by at_the_club desc`)

    rule('4. LOAN ROWS, TRANSFERS AND NOTICES still on the bench')
    say('  loans by status:')
    await show(c, 'select status, count(*)::int as n from loans group by status')
    say('  players still owned elsewhere:')
    await show(c, 'select count(*)::int as n from players where owner_club_id is not null')
    say('  loan transfers:')
    await show(c,
      `select transfer_type, count(*)::int as n, min(created_at) as oldest, max(created_at) as newest
         from transfers where transfer_type in ('loan','loan_return')
        group by transfer_type`)
    say('  loan notices:')
    await show(c,
      `select kind, count(*)::int as n from notifications
        where kind like 'loan%' group by kind`)

    rule('5. CLAIMED CLUBS: is anything claimed by a manager that is not its own?')
    await show(c,
      `select count(*)::int as claimed_clubs from clubs where claimed_by is not null`)

    rule('6. SAVED EVIDENCE on disk')
    for (const f of ['.110-bench/before.sql', '.110-bench/before-catch-up.sql',
      '.110-bench/section-u.json']) {
      say(`   ${f}: ${existsSync(f) ? 'present' : 'ABSENT'}`)
    }
    say('')
    say('   before.sql holds the pre-splice function bodies. It does NOT hold')
    say('   transfer_window_open -- so the authority for that body is the')
    say('   repository (076), which sim/bench-catch-up.ts replayed onto this')
    say('   bench, and not a capture of the bench itself.')
    say()
  } finally { await c.end() }
}

main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
