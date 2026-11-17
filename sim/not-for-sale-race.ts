/**
 * Tactix FM — marking a man and accepting a bid for him, at the same instant.
 *
 *   npx --yes tsx sim/not-for-sale-race.ts        (needs .env.test.local)
 *
 * WHY THIS IS NOT IN THE PGlite HARNESS. PGlite is one backend: it cannot
 * hold two transactions open at once, so it can prove the RULES and not the
 * ORDERING. This one needs two real sessions on a real server, which is the
 * same reason sim/forfeit.ts keeps its section 5 here.
 *
 * WHAT IT IS ABOUT. The first design said the two paths both lock the player
 * row, so they serialise, so it is safe. Locking ORDERS two transactions; it
 * does not make either look at what the other did. The safety comes from
 * each side REVALIDATING under its own lock:
 *
 *   the mark commits first   -> the completing transaction re-reads the flag
 *                               and E1 raises NOT_FOR_SALE; nothing moves
 *   the accept commits first -> set_not_for_sale finds he is no longer at
 *                               the caller's club and says NOT_YOURS; no
 *                               mark is left on a player who has gone
 *
 * Neither outcome depends on who got the lock first, and that is what is
 * demonstrated below -- both orders are forced, deliberately.
 *
 * WHERE IT RUNS. The bench, never production: benchOnly checks the address
 * AND asks the open connection who answered, before anything is written. All
 * of it lives in a private schema that is dropped at the end, and the bench's
 * own public schema is counted before and after to show it was not touched.
 *
 * The two bodies under test -- players_not_for_sale_guard and
 * set_not_for_sale -- are read out of migration 108 itself, with only the
 * schema name rewritten. complete_offer is represented by its critical
 * section (lock the player row, then move him), because that is the part the
 * ordering turns on; the whole function is exercised in sim/not-for-sale.ts.
 */

import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

for (const line of readFileSync('.env.test.local', 'utf8').split(/\r?\n/)) {
  const at = line.indexOf('=')
  if (at < 1 || line.trim().startsWith('#')) continue
  const k = line.slice(0, at).trim()
  if (!process.env[k]) process.env[k] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
}

const HERE = join(import.meta.dirname ?? __dirname, '..')
const MIGRATION = readFileSync(
  join(HERE, 'supabase', 'migrations', '108_a_man_can_be_kept_and_a_man_can_be_watched.sql'), 'utf8')

const S = 'nfs_race'

/** migration 108's own body, moved into the scratch schema and nothing else */
function body(name: string): string {
  const start = MIGRATION.toLowerCase().indexOf(`create or replace function public.${name}`)
  if (start < 0) throw new Error(`108 has no ${name}`)
  const open = MIGRATION.indexOf('$function$', start)
  const close = MIGRATION.indexOf('$function$', open + 10)
  return MIGRATION.slice(start, close + 10)
    .replaceAll('public.', `${S}.`)
    .replaceAll("search_path to 'public'", `search_path to '${S}'`) + ';'
}

const CLUB_A = '11111111-1111-4111-8111-111111111111'
const CLUB_B = '22222222-2222-4222-8222-222222222222'
const BOSS_A = '33333333-3333-4333-8333-333333333333'
const BOSS_B = '44444444-4444-4444-8444-444444444444'
const MAN = '55555555-5555-4555-8555-555555555555'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
  if (!cond) fail++
}

const SETUP = `
drop schema if exists ${S} cascade;
create schema ${S};

create table ${S}.managers (id uuid primary key, coins integer default 0);
create table ${S}.clubs (id uuid primary key, name text, claimed_by uuid, league_tier text);
create table ${S}.players (
  id uuid primary key, name text, club_id uuid, squad_role text,
  overall_rating integer default 70, age integer default 25,
  market_tier text, retired_at timestamptz, not_for_sale boolean not null default false);
create table ${S}.offers (
  id uuid primary key default gen_random_uuid(), player_id uuid, swap_player_id uuid,
  from_club_id uuid, to_club_id uuid, fee integer, status text default 'pending',
  message text, decided_at timestamptz,
  expires_at timestamptz not null default now() + interval '24 hours');

${body('players_not_for_sale_guard')}

create trigger players_not_for_sale_guard
  before update on ${S}.players
  for each row
  when (new.club_id is distinct from old.club_id)
  execute function ${S}.players_not_for_sale_guard();

${body('set_not_for_sale')}

/**
 * complete_offer's critical section, and nothing else: it locks the player
 * row and then moves him. The guard above fires on that move.
 */
create or replace function ${S}.complete_like(p_player uuid, p_to uuid)
returns text language plpgsql set search_path to '${S}' as $fn$
declare v_p players%rowtype;
begin
  select * into v_p from players where id = p_player for update;
  update players set club_id = p_to where id = p_player;
  return 'moved';
end;
$fn$;
`

const SEED = `
delete from ${S}.offers; delete from ${S}.players; delete from ${S}.clubs; delete from ${S}.managers;
insert into ${S}.managers (id) values ('${BOSS_A}'), ('${BOSS_B}');
insert into ${S}.clubs (id, name, claimed_by, league_tier) values
  ('${CLUB_A}', 'Owner FC', '${BOSS_A}', 'Elite'),
  ('${CLUB_B}', 'Buyer FC', '${BOSS_B}', 'Elite');
insert into ${S}.players (id, name, club_id, squad_role) values
  ('${MAN}', 'K. Mokoena', '${CLUB_A}', 'Starting XI');
insert into ${S}.offers (player_id, from_club_id, to_club_id, fee, status)
  values ('${MAN}', '${CLUB_B}', '${CLUB_A}', 90000, 'pending');
`

const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).trim()

;(async () => {
  // the address first, so a wrong one is never dialled; then who answered
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const admin = new Client({ connectionString: conn })
  await admin.connect()
  await requireBenchServer(admin, ref)

  /** the bench's own schema, before and after */
  const census = async () => {
    const { rows } = await admin.query(
      `select (select count(*) from information_schema.tables where table_schema = 'public')::int t,
              (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public')::int f,
              (select count(*) from pg_trigger g join pg_class c on c.oid = g.tgrelid
                join pg_namespace n on n.oid = c.relnamespace
               where n.nspname = 'public' and not g.tgisinternal)::int g`)
    return rows[0] as { t: number; f: number; g: number }
  }
  const before = await census()

  try {
    await admin.query(SETUP)

    const whereIs = async () => (await admin.query(
      `select club_id, not_for_sale from ${S}.players where id = $1`, [MAN])).rows[0] as
      { club_id: string; not_for_sale: boolean }
    const offerStatus = async () => String((await admin.query(
      `select status from ${S}.offers where player_id = $1`, [MAN])).rows[0].status)

    rule('1. the mark commits first — the transfer is refused at completion')
    await admin.query(SEED)
    {
      const c1 = new Client({ connectionString: conn })   // the owner, marking
      const c2 = new Client({ connectionString: conn })   // the buyer, accepting
      await c1.connect(); await c2.connect()
      let completed: string | null = null
      try {
        await c1.query('begin')
        await c1.query(`select ${S}.set_not_for_sale($1, $2, true)`, [BOSS_A, MAN])

        await c2.query('begin')
        // this blocks on the row lock c1 holds; it is deliberately not awaited
        const blocked = c2.query(`select ${S}.complete_like($1, $2)`, [MAN, CLUB_B])
          .then(() => { completed = 'went through' })
          .catch((e) => { completed = message(e) })

        await new Promise((r) => setTimeout(r, 300))
        ok('the accepting session is still waiting on the lock', completed === null,
          String(completed))

        await c1.query('commit')
        await blocked
        ok('and once the mark lands it is refused',
          completed !== null && /NOT_FOR_SALE/.test(String(completed)), String(completed))
        await c2.query('rollback')
      } finally { await c1.end(); await c2.end() }

      const p = await whereIs()
      ok('he never left his club', p.club_id === CLUB_A, String(p.club_id))
      ok('the mark stands', p.not_for_sale === true)
      ok('his live bid was ended by the marking, not by the refusal',
        await offerStatus() === 'rejected', await offerStatus())
    }

    rule('2. the accept commits first — the mark is refused, not left behind')
    await admin.query(SEED)
    {
      const c1 = new Client({ connectionString: conn })   // the buyer, accepting
      const c2 = new Client({ connectionString: conn })   // the owner, marking
      await c1.connect(); await c2.connect()
      let marked: string | null = null
      try {
        await c1.query('begin')
        await c1.query(`select ${S}.complete_like($1, $2)`, [MAN, CLUB_B])

        await c2.query('begin')
        const blocked = c2.query(`select ${S}.set_not_for_sale($1, $2, true)`, [BOSS_A, MAN])
          .then(() => { marked = 'went through' })
          .catch((e) => { marked = message(e) })

        await new Promise((r) => setTimeout(r, 300))
        ok('the marking session is still waiting on the lock', marked === null, String(marked))

        await c1.query('commit')
        await blocked
        ok('and once the sale lands it is told he has gone',
          marked !== null && /NOT_YOURS/.test(String(marked)), String(marked))
        await c2.query('rollback')
      } finally { await c1.end(); await c2.end() }

      const p = await whereIs()
      ok('the sale stands', p.club_id === CLUB_B, String(p.club_id))
      ok('and no mark was left on a player who has left',
        p.not_for_sale === false, String(p.not_for_sale))
    }

    rule('3. the same two orders again, ten times each, for determinism')
    {
      let refused = 0
      let notYours = 0
      for (let i = 0; i < 10; i++) {
        await admin.query(SEED)
        const c1 = new Client({ connectionString: conn })
        const c2 = new Client({ connectionString: conn })
        await c1.connect(); await c2.connect()
        try {
          await c1.query('begin')
          await c1.query(`select ${S}.set_not_for_sale($1, $2, true)`, [BOSS_A, MAN])
          await c2.query('begin')
          const blocked = c2.query(`select ${S}.complete_like($1, $2)`, [MAN, CLUB_B])
            .then(() => 'went through').catch((e) => message(e))
          await c1.query('commit')
          if (/NOT_FOR_SALE/.test(await blocked)) refused++
          await c2.query('rollback')
        } finally { await c1.end(); await c2.end() }

        await admin.query(SEED)
        const d1 = new Client({ connectionString: conn })
        const d2 = new Client({ connectionString: conn })
        await d1.connect(); await d2.connect()
        try {
          await d1.query('begin')
          await d1.query(`select ${S}.complete_like($1, $2)`, [MAN, CLUB_B])
          await d2.query('begin')
          const blocked = d2.query(`select ${S}.set_not_for_sale($1, $2, true)`, [BOSS_A, MAN])
            .then(() => 'went through').catch((e) => message(e))
          await d1.query('commit')
          if (/NOT_YOURS/.test(await blocked)) notYours++
          await d2.query('rollback')
        } finally { await d1.end(); await d2.end() }
      }
      ok('ten of ten refused when the mark was first', refused === 10, `${refused}/10`)
      ok('ten of ten told NOT_YOURS when the sale was first', notYours === 10, `${notYours}/10`)
    }
  } finally {
    await admin.query(`drop schema if exists ${S} cascade`)
  }

  rule('4. the bench is as it was')
  const after = await census()
  ok('no table added or removed in public', after.t === before.t, `${before.t} -> ${after.t}`)
  ok('no function added or removed in public', after.f === before.f, `${before.f} -> ${after.f}`)
  ok('no trigger added or removed in public', after.g === before.g, `${before.g} -> ${after.g}`)
  const left = (await admin.query(
    `select count(*)::int n from information_schema.schemata where schema_name = $1`, [S])).rows[0]
  ok('the scratch schema is gone', Number((left as { n: number }).n) === 0)

  await admin.end()
  say()
  say(fail === 0 ? 'Every check passed.' : `${fail} check(s) failed.`)
  process.exit(fail === 0 ? 0 : 1)
})().catch((e) => { console.error('FAILED:', message(e)); process.exit(1) })
