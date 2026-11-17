/**
 * Tactix FM — the private shortlist: whose it is, and what it tells him.
 *
 *   npx --yes tsx sim/shortlist-news.ts
 *
 * PostgreSQL 18.6 in this process (PGlite). No connection to Supabase.
 *
 * Migration 108 is executed AS THE FILE SHIPS. Two things are proved here
 * that the other harness does not touch:
 *
 *   OWNERSHIP AND PRIVACY. A list belongs to the manager, not to the club:
 *   two managers cannot see or disturb each other's, and when a manager goes
 *   his list goes with him, so the next manager of his club inherits nothing.
 *
 *   THE NOTICES. Exactly two transitions speak, every other change is
 *   silent, and a second notice for the same watched man is impossible
 *   rather than unlikely.
 */

import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const HERE = join(import.meta.dirname ?? __dirname, '..')
const migration = (f: string) => readFileSync(join(HERE, 'supabase', 'migrations', f), 'utf8')

const ELITE_CLUB = '11111111-1111-4111-8111-111111111111'  // the watcher's club
const OTHER_CLUB = '22222222-2222-4222-8222-222222222222'  // where the men are
const SECOND_CLUB = '33333333-3333-4333-8333-333333333333' // a second watcher, also Elite
const WATCHER = 'aaaaaaaa-1111-4111-8111-111111111111'
const WATCHER2 = 'aaaaaaaa-2222-4222-8222-222222222222'
const CLUBLESS = 'aaaaaaaa-3333-4333-8333-333333333333'    // signed up, no club yet
const OWNER = 'aaaaaaaa-4444-4444-8444-444444444444'
const MAN = 'bbbbbbbb-1111-4111-8111-111111111111'
const MAN2 = 'bbbbbbbb-2222-4222-8222-222222222222'

const SCHEMA = `
create role anon; create role authenticated; create role service_role;

create table managers (id uuid primary key, coins integer not null default 0);
create table clubs (id uuid primary key, name text, claimed_by uuid, league_tier text);
create table players (
  id uuid primary key, name text, club_id uuid, position text, squad_role text,
  overall_rating integer default 70, age integer default 25,
  market_tier text, retired_at timestamptz, no_fee boolean default false);
create table offers (
  id uuid primary key default gen_random_uuid(), player_id uuid, swap_player_id uuid,
  from_club_id uuid, to_club_id uuid, fee integer, counter_fee integer,
  rounds integer not null default 0, status text default 'pending', message text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours',
  decided_at timestamptz);
create table notifications (
  id uuid primary key default gen_random_uuid(), club_id uuid not null,
  kind text not null, title text not null, body text not null, href text,
  subject_id uuid, read_at timestamptz, created_at timestamptz not null default now());
create unique index notifications_once
  on notifications (club_id, kind, subject_id) where subject_id is not null;

create or replace function public.player_price(p_rating integer, p_age integer)
returns integer language sql immutable as $p$ select p_rating * 1000 $p$;
`

const SEED = `
delete from notifications; delete from shortlists; delete from offers;
delete from players; delete from clubs; delete from managers;
insert into managers (id) values ('${WATCHER}'), ('${WATCHER2}'), ('${CLUBLESS}'), ('${OWNER}');
insert into clubs (id, name, claimed_by, league_tier) values
  ('${ELITE_CLUB}',  'Watcher FC',   '${WATCHER}',  'Elite'),
  ('${SECOND_CLUB}', 'Second FC',    '${WATCHER2}', 'Elite'),
  ('${OTHER_CLUB}',  'Harbour Rangers', '${OWNER}', 'Elite');
insert into players (id, name, club_id, position, squad_role, overall_rating) values
  ('${MAN}',  'K. Mokoena', '${OTHER_CLUB}', 'ST', 'Starting XI', 78),
  ('${MAN2}', 'A. Danso',   '${OTHER_CLUB}', 'CB', 'Reserve', 71);
`

let fail = 0
const checks: string[] = []
const ok = (name: string, cond: boolean, got = '') => {
  checks.push(`    ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  — ' + got}`)
  if (!cond) fail++
}
const title = (s: string) => checks.push('', `  ${s}`)

;(async () => {
  const db = await PGlite.create()
  await db.exec(SCHEMA)
  await db.exec(migration('108_a_man_can_be_kept_and_a_man_can_be_watched.sql'))

  const q = async <T = Record<string, unknown>>(sql: string) => (await db.query(sql)).rows as T[]
  const one = async <T = Record<string, unknown>>(sql: string) => (await q<T>(sql))[0]
  const num = async (sql: string) => Number((await one<{ n: number }>(sql)).n)
  const err = async (sql: string): Promise<string | null> => {
    try { await db.query(sql); return null } catch (e) {
      return (e instanceof Error ? e.message : String(e)).trim()
    }
  }

  const save = (manager: string, player: string, on = true) =>
    db.query(`select shortlist_set('${manager}'::uuid, '${player}'::uuid, ${on})`)
  const notices = (club: string) =>
    num(`select count(*)::int n from notifications where club_id = '${club}'`)
  const state = (manager: string, player: string) =>
    one<{ last_state: string }>(
      `select last_state from shortlists where manager_id = '${manager}' and player_id = '${player}'`)

  /** he is sold into a tier's pool, exactly as sell_player writes it */
  const intoPool = (player: string, tier: string) =>
    db.exec(`update players set club_id = null, market_tier = '${tier}', squad_role = 'Reserve'
              where id = '${player}';`)
  const toClub = (player: string, club: string) =>
    db.exec(`update players set club_id = '${club}', market_tier = null where id = '${player}';`)

  // ============================================ 1. whose list it is
  title('a list belongs to the manager, and to nobody else')
  await db.exec(SEED)
  await save(WATCHER, MAN)
  await save(WATCHER2, MAN2)
  ok('each manager has his own one',
    await num(`select count(*)::int n from shortlists where manager_id = '${WATCHER}'`) === 1 &&
    await num(`select count(*)::int n from shortlists where manager_id = '${WATCHER2}'`) === 1)
  await save(WATCHER2, MAN, false)
  ok('removing from one list leaves the other alone',
    await num(`select count(*)::int n from shortlists where manager_id = '${WATCHER}'`) === 1)
  ok('saving a man tells nobody at all', await num(`select count(*)::int n from notifications`) === 0)

  let e = await err(`select shortlist_set('${OWNER}'::uuid, '${MAN}'::uuid, true)`)
  ok('a manager cannot shortlist his own player', e !== null && /ALREADY_YOURS/.test(e),
    e ?? 'IT WENT THROUGH')

  // ======================================= 2. the manager leaves
  title('when a manager goes, his private list goes with him')
  await db.exec(SEED)
  await save(WATCHER, MAN); await save(WATCHER, MAN2)
  await db.exec(`delete from managers where id = '${WATCHER}';`)
  ok('every row of his is gone', await num(`select count(*)::int n from shortlists`) === 0)
  await db.exec(`update clubs set claimed_by = '${WATCHER2}' where id = '${ELITE_CLUB}';`)
  ok('the next manager of his club inherits an empty list',
    await num(`select count(*)::int n from shortlists where manager_id = '${WATCHER2}'`) === 0)

  title('and a player who leaves the game takes his rows with him')
  await db.exec(SEED)
  await save(WATCHER, MAN)
  await db.exec(`delete from players where id = '${MAN}';`)
  ok('the row went too', await num(`select count(*)::int n from shortlists`) === 0)

  // ================================================ 3. the cap
  title('the cap is forty, and it counts his own list only')
  await db.exec(SEED)
  await db.exec(`insert into players (id, name, club_id, position, squad_role)
                 select ('cccccccc-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid,
                        'Man ' || i, '${OTHER_CLUB}', 'CM', 'Reserve'
                   from generate_series(1, 45) i;`)
  for (let i = 1; i <= 40; i++) {
    await save(WATCHER, `cccccccc-0000-4000-8000-${String(i).padStart(12, '0')}`)
  }
  ok('forty saved', await num(`select count(*)::int n from shortlists where manager_id = '${WATCHER}'`) === 40)
  e = await err(`select shortlist_set('${WATCHER}'::uuid,
    'cccccccc-0000-4000-8000-000000000041'::uuid, true)`)
  ok('the forty-first is refused', e !== null && /SHORTLIST_FULL/.test(e), e ?? 'IT WENT THROUGH')
  e = await err(`select shortlist_set('${WATCHER}'::uuid,
    'cccccccc-0000-4000-8000-000000000001'::uuid, true)`)
  ok('re-saving one already on the list is not blocked by the cap', e === null, e ?? '')
  ok('the other manager is unaffected by it',
    await err(`select shortlist_set('${WATCHER2}'::uuid, '${MAN}'::uuid, true)`) === null)

  // ========================================== 4. the two notices
  title('a man sold into the watcher\'s own pool: he is told, once')
  await db.exec(SEED)
  await save(WATCHER, MAN)
  ok('he starts as open to offers', (await state(WATCHER, MAN)).last_state === 'owned_open',
    (await state(WATCHER, MAN)).last_state)
  await intoPool(MAN, 'Elite')
  {
    const n = await one<{ kind: string; body: string; club_id: string }>(
      `select kind, body, club_id from notifications`)
    ok('one notice', await num(`select count(*)::int n from notifications`) === 1)
    ok('of the right kind', n?.kind === 'shortlist_available', String(n?.kind))
    ok('to his club and no other', n?.club_id === ELITE_CLUB, String(n?.club_id))
    ok('naming him, the tier and the price',
      /K\. Mokoena/.test(String(n?.body)) && /Elite/.test(String(n?.body)) && /78,000/.test(String(n?.body)),
      String(n?.body))
    ok('it does not promise an immediate purchase',
      /while the window is open/.test(String(n?.body)), String(n?.body))
    ok('the state moved with him', (await state(WATCHER, MAN)).last_state === 'free:Elite')
  }

  title('the same update again says nothing')
  await db.exec(`update players set market_tier = 'Elite' where id = '${MAN}';`)
  ok('still one notice', await num(`select count(*)::int n from notifications`) === 1)

  title('a genuine second transition inside the hour does not stack')
  const was = await one<{ created_at: string }>(`select created_at from notifications`)
  await toClub(MAN, OTHER_CLUB)            // back to a club: silent
  ok('going back to a club is silent', await num(`select count(*)::int n from notifications`) === 1)
  await intoPool(MAN, 'Elite')             // and available again, within the hour
  {
    const now = await one<{ created_at: string; n: number }>(
      `select created_at, (select count(*) from notifications)::int n from notifications`)
    ok('there is still exactly one row', Number(now.n) === 1, String(now.n))
    ok('and it was not refreshed inside the hour',
      String(now.created_at) === String(was.created_at))
  }

  title('after an hour, a real transition refreshes it rather than adding one')
  await db.exec(`update notifications set created_at = now() - interval '2 hours', read_at = now();`)
  await toClub(MAN, OTHER_CLUB)
  await intoPool(MAN, 'Elite')
  {
    const n = await one<{ read_at: string | null; n: number }>(
      `select read_at, (select count(*) from notifications)::int n from notifications`)
    ok('still one row', Number(n.n) === 1, String(n.n))
    ok('but unread again', n.read_at === null, String(n.read_at))
  }

  title('the mark coming off is the other notice')
  await db.exec(SEED)
  await save(WATCHER, MAN)
  await db.exec(`select set_not_for_sale('${OWNER}'::uuid, '${MAN}'::uuid, true);`)
  ok('being marked is silent — he is not being offered anything',
    await notices(ELITE_CLUB) === 0, String(await notices(ELITE_CLUB)))
  ok('the state records it', (await state(WATCHER, MAN)).last_state === 'owned_closed')
  await db.exec(`select set_not_for_sale('${OWNER}'::uuid, '${MAN}'::uuid, false);`)
  {
    const n = await one<{ kind: string; body: string }>(`select kind, body from notifications`)
    ok('one notice when it comes off', await notices(ELITE_CLUB) === 1)
    ok('of the second kind', n?.kind === 'shortlist_for_sale', String(n?.kind))
    ok('it names the club and says what he can do',
      /Harbour Rangers/.test(String(n?.body)) && /make them an offer/.test(String(n?.body)),
      String(n?.body))
  }

  // ====================================== 5. what stays silent
  title('a sale into a pool he cannot shop in is not his business')
  await db.exec(SEED)
  await save(WATCHER, MAN)
  await intoPool(MAN, 'Silver')
  ok('no notice', await notices(ELITE_CLUB) === 0)
  ok('but the list knows where he is', (await state(WATCHER, MAN)).last_state === 'free:Silver')

  title('a move between two other clubs is silent')
  await db.exec(SEED)
  await save(WATCHER, MAN)
  await toClub(MAN, SECOND_CLUB)
  ok('no notice', await notices(ELITE_CLUB) === 0)

  title('retiring is silent, and the list says he is gone')
  await db.exec(SEED)
  await save(WATCHER, MAN)
  await db.exec(`update players set squad_role = 'Retired', retired_at = now() where id = '${MAN}';`)
  ok('no notice', await notices(ELITE_CLUB) === 0)
  ok('state is gone', (await state(WATCHER, MAN)).last_state === 'gone')

  title('a manager with no club has no inbox, and is not written to')
  await db.exec(SEED)
  await save(CLUBLESS, MAN)
  await intoPool(MAN, 'Elite')
  ok('nothing was written anywhere', await num(`select count(*)::int n from notifications`) === 0)
  ok('his row still followed the player', (await state(CLUBLESS, MAN)).last_state === 'free:Elite')

  title('two watchers, one each — and neither can see the other')
  await db.exec(SEED)
  await save(WATCHER, MAN); await save(WATCHER2, MAN)
  await intoPool(MAN, 'Elite')
  ok('one notice for the first club', await notices(ELITE_CLUB) === 1)
  ok('one for the second', await notices(SECOND_CLUB) === 1)
  ok('and two in all', await num(`select count(*)::int n from notifications`) === 2)

  title('the promotion flood that the first design would have caused')
  await db.exec(SEED)
  await save(WATCHER, MAN)
  await intoPool(MAN, 'Silver')
  await db.exec(`update clubs set league_tier = 'Silver' where id = '${ELITE_CLUB}';`)
  ok('the watcher changing tier writes nothing at all',
    await num(`select count(*)::int n from notifications`) === 0)

  await db.close()
  console.log('The shortlist, on PostgreSQL in this process. Nothing touches Supabase.')
  for (const line of checks) console.log(line)
  console.log('')
  console.log(fail === 0 ? 'Every check passed.' : `${fail} check(s) failed.`)
  process.exit(fail === 0 ? 0 : 1)
})()
