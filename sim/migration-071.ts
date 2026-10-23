/**
 * Tactix FM — run 071 before Ola runs it.
 *
 *   npx --yes tsx sim/migration-071.ts
 *
 * This takes supabase/migrations/071_history_remembers_the_name.sql off disk,
 * splits it on its own PART markers, and executes Parts 1, 2 and 3 against
 * PostgreSQL in this process. Nothing opens a connection to Supabase.
 *
 * The seed reproduces the awkward cases found in production on 23 October:
 *
 *   - a club RENAMED after the transfers that mention it (the Lagos United /
 *     Oshogbo City case, including the trap that a DIFFERENT club carries the
 *     old name today),
 *   - a transfer DATED BEFORE all archive coverage, where the earliest
 *     archived name is the best record there is (the Flaming F/C case),
 *   - a club with NO archive coverage at all, which must fall back to the
 *     name it carries now,
 *   - a club whose name is NULL, which must be left alone rather than abort,
 *   - a swap, whose partner must be named.
 *
 * Then it does what the rollover does -- deletes the renamed club, deletes a
 * player -- and checks what survives.
 *
 * THE GUARDS ARE TESTED BY BREAKING THEM. A guard that never fires in a test
 * is only a comment. Each of the three is sabotaged in turn, on its own
 * database, and the run must abort with nothing applied.
 */

import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const HERE = join(import.meta.dirname ?? __dirname, '..')
const FILE = join(HERE, 'supabase', 'migrations', '071_history_remembers_the_name.sql')

/** split the migration on its own "PART n --" banners */
function parts(): { preflight: string; migration: string; after: string } {
  const text = readFileSync(FILE, 'utf8')
  const at = (n: number) => text.indexOf(`-- PART ${n} --`)
  const [p1, p2, p3, p4] = [1, 2, 3, 4].map(at)
  if ([p1, p2, p3, p4].some((i) => i < 0)) throw new Error('could not find the PART banners')
  return { preflight: text.slice(p1, p2), migration: text.slice(p2, p3), after: text.slice(p3, p4) }
}

const CLUB = {
  renamed: '11111111-1111-4111-8111-111111111111',   // "Lagos United" now, played as "Oshogbo City"
  steady: '22222222-2222-4222-8222-222222222222',    // "Enugu Wanderers", never renamed
  noArchive: '33333333-3333-4333-8333-333333333333', // never played a match
  early: '44444444-4444-4444-8444-444444444444',     // "Flaming F/C" now, archive opens as "Owerri Dynamos"
  nameless: '55555555-5555-4555-8555-555555555555',  // name is NULL
  decoy: '66666666-6666-4666-8666-666666666666',     // carries the name "Oshogbo City" TODAY
}
const P = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`

const SCHEMA = `
create table clubs (id uuid primary key, name text, claimed_by uuid);
create table players (id uuid primary key, name text, club_id uuid references clubs(id) on delete cascade);
create table match_archive (
  id uuid primary key default gen_random_uuid(),
  season_id uuid, season_number integer, league_id uuid, league_name text, round integer,
  played_at timestamptz,
  home_club_id uuid, home_name text, home_score integer,
  away_club_id uuid, away_name text, away_score integer,
  archived_at timestamptz default now());

-- transfers exactly as production has it: SET NULL on both clubs and on the
-- swap partner, CASCADE on the player (068).
create table transfers (
  id uuid primary key default gen_random_uuid(),
  player_id uuid references players(id) on delete cascade,
  from_club_id uuid references clubs(id) on delete set null,
  to_club_id uuid references clubs(id) on delete set null,
  swap_with uuid references players(id) on delete set null,
  price integer, transfer_type text, status text, season_id uuid,
  created_at timestamptz default now());
`

const SEED = `
insert into clubs (id, name) values
  ('${CLUB.renamed}',  'Lagos United'),
  ('${CLUB.steady}',   'Enugu Wanderers'),
  ('${CLUB.noArchive}','Kano Warriors'),
  ('${CLUB.early}',    'Flaming F/C'),
  ('${CLUB.nameless}', null),
  ('${CLUB.decoy}',    'Oshogbo City');

insert into players (id, name, club_id) values
  ('${P(1)}', 'M. Asante',  '${CLUB.steady}'),
  ('${P(2)}', 'F. Musa',    '${CLUB.renamed}'),
  ('${P(3)}', 'S. Dlamini', '${CLUB.steady}'),
  ('${P(4)}', 'V. Ndlovu',  '${CLUB.steady}'),
  ('${P(5)}', 'T. Owusu',   '${CLUB.steady}'),
  ('${P(6)}', 'G. Khumalo', '${CLUB.steady}');

-- the archive: the renamed club played every match as "Oshogbo City";
-- the early club played as "Owerri Dynamos" and only later as "Flaming F/C".
insert into match_archive (played_at, home_club_id, home_name, away_club_id, away_name) values
  ('2026-10-05', '${CLUB.renamed}', 'Oshogbo City',   '${CLUB.steady}', 'Enugu Wanderers'),
  ('2026-10-12', '${CLUB.renamed}', 'Oshogbo City',   '${CLUB.steady}', 'Enugu Wanderers'),
  ('2026-10-18', '${CLUB.renamed}', 'Oshogbo City',   '${CLUB.steady}', 'Enugu Wanderers'),
  ('2026-10-05', '${CLUB.early}',   'Owerri Dynamos', '${CLUB.steady}', 'Enugu Wanderers'),
  ('2026-10-11', '${CLUB.early}',   'Owerri Dynamos', '${CLUB.steady}', 'Enugu Wanderers'),
  ('2026-10-18', '${CLUB.early}',   'Flaming F/C',    '${CLUB.steady}', 'Enugu Wanderers');

-- the history, written before this migration existed: no names anywhere
insert into transfers (id, player_id, from_club_id, to_club_id, swap_with, price, transfer_type, status, created_at) values
  ('${P(11)}', '${P(1)}', '${CLUB.renamed}',   '${CLUB.steady}',  '${P(2)}', 0,     'swap',    'completed', '2026-10-15'),
  ('${P(12)}', '${P(2)}', '${CLUB.steady}',    '${CLUB.renamed}', '${P(1)}', 0,     'swap',    'completed', '2026-10-15'),
  ('${P(13)}', '${P(3)}', '${CLUB.steady}',    null,              null,      65450, 'buy',     'completed', '2026-10-11'),
  ('${P(14)}', '${P(4)}', '${CLUB.early}',     null,              null,      0,     'retired', 'completed', '2026-10-01'),
  ('${P(15)}', '${P(5)}', '${CLUB.noArchive}', null,              null,      0,     'retired', 'completed', '2026-10-11'),
  ('${P(16)}', '${P(6)}', '${CLUB.nameless}',  null,              null,      0,     'retired', 'completed', '2026-10-11');
`

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  — got ' + got}`)
  if (!cond) fail++
}

async function fresh() {
  const db = await PGlite.create()
  await db.exec(SCHEMA)
  await db.exec(SEED)
  return db
}

/** run a sabotaged migration and report what stopped it */
async function mustAbort(label: string, broken: string, expect: string) {
  const db = await fresh()
  let message = ''
  try {
    await db.exec(broken)
    message = '(no error at all)'
  } catch (e) {
    message = (e as Error).message
  }
  const hit = message.includes(expect)
  ok(`${label} -> aborts`, hit, message.slice(0, 110))

  // the failed transaction is still open and poisoned; close it the way the
  // Supabase editor would, then look at what survived.
  try { await db.exec('rollback') } catch { /* already closed */ }

  // nothing may be left behind: the ALTER must have rolled back with it
  const cols = (await db.query(
    `select count(*)::int c from information_schema.columns
      where table_name = 'transfers' and column_name = 'from_club_name'`)).rows as { c: number }[]
  ok(`${label} -> nothing applied (the new column is not there)`, cols[0].c === 0, String(cols[0].c))
  await db.close()
}

;(async () => {
  const { preflight, migration, after } = parts()
  say('RUNNING 071 AS WRITTEN. PostgreSQL in this process; no Supabase connection.')

  const db = await fresh()
  const q = async <T = Record<string, unknown>>(s: string) => (await db.query(s)).rows as T[]

  // ---------------------------------------------------------------- 1
  rule('PART 1 -- the pre-flight runs, and changes nothing')
  const beforeRows = (await q<{ c: number }>('select count(*)::int c from transfers'))[0].c
  const pre = await q<Record<string, unknown>>(preflight.replace(/^--.*$/gm, ''))
  ok('it returns the ten-line report', pre.length === 10, String(pre.length))
  for (const r of pre) say(`      ${String(r.ord)}. ${String(r.what).padEnd(52)} ${String(r.value)}`)
  const line = (ord: number) => Number(pre.find((r) => Number(r.ord) === ord)?.value ?? -1)
  // the seed holds two references to the renamed club, both with a match
  // played before the transfer, and one to the club whose archive starts later
  ok('recorded and inferred are counted apart, not added together',
    line(9) === 2 && line(10) === 1, `recorded ${line(9)}, inferred ${line(10)}`)
  ok('it wrote nothing',
    (await q<{ c: number }>('select count(*)::int c from transfers'))[0].c === beforeRows)

  // ---------------------------------------------------------------- 2
  rule('PART 2 -- the migration applies')
  await db.exec(migration)
  ok('the three columns exist',
    (await q<{ c: number }>(`select count(*)::int c from information_schema.columns
       where table_name = 'transfers'
         and column_name in ('from_club_name','to_club_name','swap_with_name')`))[0].c === 3)
  ok('the trigger is attached to transfers',
    (await q<{ c: number }>(`select count(*)::int c from pg_trigger
       where tgname = 'name_the_transfer' and tgrelid = 'public.transfers'::regclass`))[0].c === 1)
  ok('no probe row was left in transfers',
    (await q<{ c: number }>(`select count(*)::int c from transfers where transfer_type = 'probe'`))[0].c === 0)
  ok('the throwaway probe table is gone',
    (await q<{ c: number }>(`select count(*)::int c from pg_class where relname = 'probe_transfers'`))[0].c === 0)

  // ---------------------------------------------------------------- 3
  rule('THE NAMES IT CHOSE')
  const rows = await q<{ id: string; from_club_name: string | null; swap_with_name: string | null; created_at: string }>(
    `select id, from_club_name, swap_with_name, created_at from transfers order by id`)
  const name = (id: string) => rows.find((r) => r.id === id)?.from_club_name ?? null
  for (const r of rows) {
    say(`      ${new Date(r.created_at).toISOString().slice(0, 10)}  from "${r.from_club_name ?? 'NULL'}"` +
      (r.swap_with_name ? `, partner "${r.swap_with_name}"` : ''))
  }
  ok('a renamed club is named as it was ON THE DAY', name(P(11)) === 'Oshogbo City', String(name(P(11))))
  ok("and today's name is NOT written", name(P(11)) !== 'Lagos United')
  ok('a club that never changed name is itself', name(P(13)) === 'Enugu Wanderers', String(name(P(13))))
  ok('a transfer older than all archive coverage takes the earliest recorded name',
    name(P(14)) === 'Owerri Dynamos', String(name(P(14))))
  ok('a club with no archive at all falls back to the name it carries now',
    name(P(15)) === 'Kano Warriors', String(name(P(15))))
  ok('a club whose name is NULL is left alone, and did not abort the run', name(P(16)) === null)
  ok('the swap partner is named', rows.find((r) => r.id === P(11))?.swap_with_name === 'F. Musa')
  ok('the decoy still carries "Oshogbo City" today -- names are not keys',
    (await q<{ name: string }>(`select name from clubs where id = '${CLUB.decoy}'`))[0].name === 'Oshogbo City')

  // ---------------------------------------------------------------- 4
  rule('THE TRIGGER, ON A NEW TRANSFER')
  await db.exec(`insert into transfers (player_id, from_club_id, to_club_id, swap_with, price, transfer_type, created_at)
                 values ('${P(4)}', '${CLUB.steady}', '${CLUB.decoy}', '${P(5)}', 1000, 'buy', now());`)
  const latest = (await q<{ from_club_name: string; to_club_name: string; swap_with_name: string }>(
    `select from_club_name, to_club_name, swap_with_name from transfers
      where price = 1000 and transfer_type = 'buy'`))[0]
  say(`      from "${latest.from_club_name}" to "${latest.to_club_name}", partner "${latest.swap_with_name}"`)
  ok('a brand-new row is named without any writer being changed',
    latest.from_club_name === 'Enugu Wanderers' &&
    latest.to_club_name === 'Oshogbo City' &&
    latest.swap_with_name === 'T. Owusu')

  // ---------------------------------------------------------------- 5
  rule('PART 3 -- the after-check')
  const check = await q<{ which: string; named: number; unnamed: number }>(
    after.replace(/^--.*$/gm, '').split(';')[0] + ';')
  for (const r of check) say(`      ${r.which.padEnd(15)} named ${r.named}, unnamed ${r.unnamed}`)
  ok('the only unnamed from-club is the one whose club has no name at all',
    Number(check.find((r) => r.which === 'from-clubs')?.unnamed ?? -1) === 1)

  // the second query must say what each changed name rests on
  const basis = await q<{ on_day: string; side: string; said_then: string; called_now: string; basis: string }>(
    after.replace(/^--.*$/gm, '').split(';')[1] + ';')
  for (const r of basis) {
    say(`      ${new Date(r.on_day).toISOString().slice(0, 10)} ${r.side.padEnd(6)} "${r.said_then}" now "${r.called_now}"  [${r.basis}]`)
  }
  ok('every changed name carries a basis', basis.length > 0 && basis.every((r) => Boolean(r.basis)))
  ok('the ones with an earlier match are marked recorded',
    basis.filter((r) => r.basis === 'recorded').length === 2,
    String(basis.filter((r) => r.basis === 'recorded').length))
  ok('the one with no earlier match is marked inferred, and says NOT verified',
    basis.filter((r) => r.basis.startsWith('inferred')).length === 1 &&
    basis.some((r) => r.basis.includes('NOT verified')))

  // ---------------------------------------------------------------- 6
  rule('IDEMPOTENCE -- running the whole thing a second time')
  const fingerprint = async () => (await q<{ m: string }>(
    `select md5(string_agg(coalesce(from_club_name,'~') || coalesce(to_club_name,'~')
       || coalesce(swap_with_name,'~'), '|' order by id)) m from transfers`))[0].m
  const f1 = await fingerprint()
  await db.exec(migration)
  ok('the second run changes not one name', (await fingerprint()) === f1)

  // ---------------------------------------------------------------- 7
  rule('WHAT THE ROLLOVER DOES NEXT')
  await db.exec(`delete from clubs where id = '${CLUB.renamed}';`)
  const gone = (await q<{ from_club_id: string | null; from_club_name: string | null; swap_with: string | null; swap_with_name: string | null }>(
    `select from_club_id, from_club_name, swap_with, swap_with_name from transfers where id = '${P(11)}'`))[0]
  say(`      from_club_id -> ${gone.from_club_id ?? 'NULL'} | from_club_name -> "${gone.from_club_name}"`)
  say(`      swap_with    -> ${gone.swap_with ?? 'NULL'} | swap_with_name -> "${gone.swap_with_name}"`)
  ok('the id is nulled, as it always was', gone.from_club_id === null)
  ok('but the club is still named', gone.from_club_name === 'Oshogbo City')
  ok('the gone test now works: name present, id absent',
    gone.from_club_name !== null && gone.from_club_id === null)
  ok('the partner is still named after going with his club', gone.swap_with_name === 'F. Musa')

  rule('THE LIMIT THIS MIGRATION DOES NOT LIFT')
  const was = (await q<{ c: number }>(`select count(*)::int c from transfers where player_id = '${P(3)}'`))[0].c
  await db.exec(`delete from players where id = '${P(3)}';`)
  const now = (await q<{ c: number }>(`select count(*)::int c from transfers where player_id = '${P(3)}'`))[0].c
  say(`      S. Dlamini had ${was} transfer row(s); after deleting the PLAYER: ${now}`)
  ok('a deleted player still takes his own history with him (CASCADE, 068)', was > 0 && now === 0)
  await db.close()

  // ---------------------------------------------------------------- 8
  rule('THE GUARDS, TESTED BY BREAKING THEM')

  await mustAbort(
    'trigger that does not fill the name',
    migration.replace(
      'select name into new.from_club_name from clubs where id = new.from_club_id;',
      'new.from_club_name := null;'),
    'probe failed')

  await mustAbort(
    'backfill that quietly fills nothing',
    migration.replace(
      `   where t.from_club_id is not null
     and t.from_club_name is null;`,
      '   where false;'),
    'could have been named and were not')

  await mustAbort(
    'backfill that touches an existing column',
    migration.replace(
      '  -- GUARD: nothing that could have been named may be left unnamed',
      `  update public.transfers set price = price + 1;
  -- GUARD: nothing that could have been named may be left unnamed`),
    'an existing column changed')

  say('')
  say(fail === 0 ? 'Every check passed. The file runs as written, and all three guards bite.'
                 : `${fail} check(s) failed.`)
  process.exit(fail === 0 ? 0 : 1)
})()
