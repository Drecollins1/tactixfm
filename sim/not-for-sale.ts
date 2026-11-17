/**
 * Tactix FM — "Not for sale", enforced at creation AND at completion.
 *
 *   npx --yes tsx sim/not-for-sale.ts
 *
 * PostgreSQL 18.6 in this process (PGlite). It opens no connection to
 * Supabase and cannot touch a manager's account.
 *
 * WHAT IS REAL AND WHAT IS A STUB. make_offer and judge_swap_offer are
 * migration 042's bodies; respond_offer is 063's; complete_offer is
 * sim/live-complete-offer.sql, the body captured from the live database on
 * 22 October; buy_player and sell_player are 032's; the inbox triggers are
 * 058's. Migration 108 is executed AS THE FILE SHIPS, not as a paraphrase,
 * so what passes here is what would be applied. transfer_window_open(),
 * player_price() and sell_value() are stubs, because the window and the
 * price are not what this file is about.
 *
 * decide_offer_ai is never reached: every make_offer here is to a MANAGED
 * club, and the computer-club cases insert into `offers` directly, which is
 * what ai_offers_round does.
 */

import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const HERE = join(import.meta.dirname ?? __dirname, '..')
const migration = (f: string) => readFileSync(join(HERE, 'supabase', 'migrations', f), 'utf8')
const simFile = (f: string) => readFileSync(join(HERE, 'sim', f), 'utf8')

/** from `create or replace` to the SECOND $function$, whatever follows it */
function fn(text: string, name: string): string {
  const start = text.toLowerCase().indexOf(`create or replace function public.${name}`)
  if (start < 0) throw new Error(`no ${name}`)
  const open = text.indexOf('$function$', start)
  const close = text.indexOf('$function$', open + 10)
  return text.slice(start, close + 10) + ';'
}

const BUYER = '11111111-1111-4111-8111-111111111111'
const SELLER = '22222222-2222-4222-8222-222222222222'
const AI_CLUB = '88888888-8888-4888-8888-888888888888'
const BOSS_B = '33333333-3333-4333-8333-333333333333'
const BOSS_S = '44444444-4444-4444-8444-444444444444'
const SEASON = '55555555-5555-4555-8555-555555555555'
const OFFER = '66666666-6666-4666-8666-666666666666'
const pid = (n: number) => `000000${String(n).padStart(2, '0')}-0000-4000-8000-000000000000`.slice(-36)

const SCHEMA = `
create role anon; create role authenticated; create role service_role;

create table managers (id uuid primary key, coins integer not null default 0);
create table clubs (id uuid primary key, name text, claimed_by uuid, league_tier text,
  squad_selected_at timestamptz default now(), stadium_level integer default 1,
  setup_completed_at timestamptz);
create table seasons (id uuid primary key, is_active boolean default false);
create table players (
  id uuid primary key, name text, club_id uuid, position text, squad_role text,
  overall_rating integer, age integer default 25, plays text, push integer default 0,
  training_focus boolean default false, injured_for integer default 0,
  market_tier text, retired_at timestamptz, no_fee boolean default false,
  is_star boolean default false, asking_price integer);
create table matches (id uuid primary key, home_club_id uuid, away_club_id uuid, status text);
create table offers (
  id uuid primary key default gen_random_uuid(), player_id uuid, swap_player_id uuid,
  from_club_id uuid, to_club_id uuid, fee integer, counter_fee integer,
  rounds integer not null default 0, status text default 'pending', message text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours',
  decided_at timestamptz);
create table transfers (
  id uuid primary key default gen_random_uuid(), player_id uuid,
  from_club_id uuid, to_club_id uuid, price integer, transfer_type text,
  status text, season_id uuid, created_at timestamptz default now(), swap_with uuid);
create table market_log (
  id uuid primary key default gen_random_uuid(), manager_id uuid, club_id uuid,
  player_id uuid, player_name text, rating integer, action text, coins integer,
  created_at timestamptz default now());
create table free_signings (
  manager_id uuid, season_id uuid, player_id uuid, primary key (manager_id, season_id));
create table notifications (
  id uuid primary key default gen_random_uuid(), club_id uuid not null,
  kind text not null, title text not null, body text not null, href text,
  subject_id uuid, read_at timestamptz, created_at timestamptz not null default now());
create unique index notifications_once
  on notifications (club_id, kind, subject_id) where subject_id is not null;

create table test_flags (window_open boolean not null default true);
insert into test_flags default values;

create or replace function public.transfer_window_open() returns boolean
language sql stable as $w$ select window_open from test_flags limit 1 $w$;

create or replace function public.player_price(p_rating integer, p_age integer)
returns integer language sql immutable as $p$ select p_rating * 1000 $p$;

create or replace function public.sell_value(p_rating integer, p_age integer)
returns integer language sql immutable as $v$ select p_rating * 700 $v$;

create or replace function public.position_line(p_position text)
returns text language sql immutable as $line$
  select case
    when p_position = 'GK' then 'GK'
    when p_position in ('CB','LB','RB','LWB','RWB') then 'DEF'
    when p_position in ('CDM','CM','CAM','LM','RM') then 'MID'
    else 'FWD' end
$line$;
`

function squad(club: string, base: number, tier = 'Elite') {
  const xi = ['GK', 'CB', 'CB', 'LB', 'RB', 'CM', 'CM', 'CAM', 'LM', 'ST', 'ST']
  const bench: [string, number][] = [['GK', 60], ['CB', 70], ['ST', 90], ['CM', 75], ['RB', 65], ['LM', 64], ['CF', 63]]
  void tier
  const rows = [
    ...xi.map((pos, i) => `('${pid(base + i)}', 'XI${i} ${pos}', '${club}', '${pos}', 'Starting XI', ${80 - i})`),
    ...bench.map(([pos, r], i) => `('${pid(base + 11 + i)}', 'SUB${i} ${pos}', '${club}', '${pos}', 'Bench', ${r})`),
    `('${pid(base + 18)}', 'RES0 CB', '${club}', 'CB', 'Reserve', 55)`,
    `('${pid(base + 19)}', 'RES1 ST', '${club}', 'ST', 'Reserve', 54)`,
  ]
  return `insert into players (id, name, club_id, position, squad_role, overall_rating) values\n${rows.join(',\n')};`
}

const SEED = `
delete from notifications; delete from transfers; delete from offers; delete from matches;
delete from market_log; delete from free_signings; delete from shortlists;
delete from players; delete from clubs; delete from seasons; delete from managers;
update test_flags set window_open = true;
insert into managers (id, coins) values ('${BOSS_B}', 500000), ('${BOSS_S}', 300000);
insert into clubs (id, name, claimed_by, league_tier) values
  ('${BUYER}', 'Buyer FC', '${BOSS_B}', 'Elite'),
  ('${SELLER}', 'Seller FC', '${BOSS_S}', 'Elite'),
  ('${AI_CLUB}', 'Machine Town', null, 'Elite');
insert into seasons (id, is_active) values ('${SEASON}', true);
${squad(BUYER, 1)}
${squad(SELLER, 31)}
insert into players (id, name, club_id, position, squad_role, overall_rating, market_tier)
values ('${pid(90)}', 'FREE0 CB', null, 'CB', 'Reserve', 61, 'Elite');
`

const S_CB = pid(32)        // Seller's XI centre-back, 79
const S_RESERVE = pid(49)   // Seller's reserve centre-back
const B_CB = pid(2)         // Buyer's XI centre-back, 79
const B_RESERVE = pid(19)   // Buyer's reserve centre-back
const FREE_MAN = pid(90)    // a free agent on Elite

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
  await db.exec(fn(migration('042_swap_deals.sql'), 'judge_swap_offer'))
  await db.exec(fn(migration('042_swap_deals.sql'), 'make_offer'))
  await db.exec(simFile('live-complete-offer.sql'))
  await db.exec(fn(migration('063_an_offer_you_can_answer.sql'), 'respond_offer'))
  await db.exec(fn(migration('032_prices_by_age.sql'), 'buy_player'))
  await db.exec(fn(migration('032_prices_by_age.sql'), 'sell_player'))
  await db.exec(migration('058_offers_in_the_inbox.sql'))

  // THE FILE AS IT SHIPS. Its revoke/grant lines name roles created above.
  await db.exec(migration('108_a_man_can_be_kept_and_a_man_can_be_watched.sql'))

  const q = async <T = Record<string, unknown>>(sql: string) => (await db.query(sql)).rows as T[]
  const one = async <T = Record<string, unknown>>(sql: string) => (await q<T>(sql))[0]
  const num = async (sql: string) => Number((await one<{ n: number }>(sql)).n)

  const err = async (sql: string): Promise<string | null> => {
    try { await db.query(sql); return null } catch (e) {
      return (e instanceof Error ? e.message : String(e)).trim()
    }
  }

  const mark = (player: string, on = true) =>
    db.exec(`update players set not_for_sale = ${on} where id = '${player}';`)

  const offer = (o: { player: string; swap?: string; fee: number; status?: string; id?: string }) =>
    db.exec(`insert into offers (id, player_id, swap_player_id, from_club_id, to_club_id, fee, status)
             values ('${o.id ?? OFFER}', '${o.player}', ${o.swap ? `'${o.swap}'` : 'null'},
                     '${BUYER}', '${SELLER}', ${o.fee}, '${o.status ?? 'pending'}');`)

  const at = async (p: string) =>
    (await one<{ club_id: string | null; not_for_sale: boolean }>(
      `select club_id, not_for_sale from players where id = '${p}'`))

  const coins = async () => ({
    buyer: await num(`select coins n from managers where id = '${BOSS_B}'`),
    seller: await num(`select coins n from managers where id = '${BOSS_S}'`),
  })

  // =================================================== 1. at creation
  title('a bid cannot be MADE for a man who is not for sale')
  await db.exec(SEED)
  await mark(S_CB)
  let e = await err(`select make_offer('${BOSS_B}'::uuid, '${S_CB}'::uuid, 90000, null)`)
  ok('a cash offer is refused', e !== null && /NOT_FOR_SALE/.test(e), e ?? 'IT WENT THROUGH')
  ok('and no row was written', await num(`select count(*)::int n from offers`) === 0)

  e = await err(`select make_offer('${BOSS_B}'::uuid, '${S_CB}'::uuid, 0, '${B_CB}'::uuid)`)
  ok('a swap for him is refused too', e !== null && /NOT_FOR_SALE/.test(e), e ?? 'IT WENT THROUGH')

  await mark(S_CB, false)
  await mark(B_CB)
  e = await err(`select make_offer('${BOSS_B}'::uuid, '${S_CB}'::uuid, 0, '${B_CB}'::uuid)`)
  ok('offering your OWN marked man in a swap is refused', e !== null && /NOT_FOR_SALE/.test(e),
    e ?? 'IT WENT THROUGH')
  ok('still no row', await num(`select count(*)::int n from offers`) === 0)

  await mark(B_CB, false)
  e = await err(`select make_offer('${BOSS_B}'::uuid, '${S_CB}'::uuid, 90000, null)`)
  ok('with nobody marked, the same bid is accepted for consideration', e === null, e ?? '')
  ok('one row, pending', await num(`select count(*)::int n from offers where status = 'pending'`) === 1)

  // ================================================= 2. at completion
  title('a bid made BEFORE the mark cannot COMPLETE after it')
  await db.exec(SEED)
  await offer({ player: S_CB, fee: 90000 })
  await mark(S_CB)                                  // straight to the column: no sweep, no courtesy
  const before = await coins()
  e = await err(`select respond_offer('${BOSS_S}'::uuid, '${OFFER}'::uuid, 'accept', null)`)
  {
    const p = await at(S_CB)
    const after = await coins()
    ok('accepting is refused at completion', e !== null && /NOT_FOR_SALE/.test(e), e ?? 'IT WENT THROUGH')
    ok('he has not moved', p.club_id === SELLER, String(p.club_id))
    ok('no coins moved', after.buyer === before.buyer && after.seller === before.seller,
      `${after.buyer}/${after.seller}`)
    ok('no transfer row', await num(`select count(*)::int n from transfers`) === 0)
    ok('the offer is untouched, still pending',
      await num(`select count(*)::int n from offers where id = '${OFFER}' and status = 'pending'`) === 1)
    ok('and his mark survived the rollback',
      (await at(S_CB)).not_for_sale === true)
  }

  title('the same for a swap — BOTH men stay where they are')
  await db.exec(SEED)
  await offer({ player: S_CB, swap: B_CB, fee: 0 })
  await mark(B_CB)                                  // the BUYER's man, marked after the bid
  e = await err(`select respond_offer('${BOSS_S}'::uuid, '${OFFER}'::uuid, 'accept', null)`)
  {
    const theirs = await at(S_CB); const ours = await at(B_CB)
    ok('the swap is refused', e !== null && /NOT_FOR_SALE/.test(e), e ?? 'IT WENT THROUGH')
    ok('their man stayed', theirs.club_id === SELLER, String(theirs.club_id))
    ok('our man stayed', ours.club_id === BUYER, String(ours.club_id))
    ok('no transfer rows', await num(`select count(*)::int n from transfers`) === 0)
  }

  title('paying a counter-offer is refused the same way')
  await db.exec(SEED)
  await offer({ player: S_CB, fee: 60000, status: 'countered' })
  await db.exec(`update offers set counter_fee = 90000 where id = '${OFFER}';`)
  await mark(S_CB)
  e = await err(`select respond_offer('${BOSS_B}'::uuid, '${OFFER}'::uuid, 'pay', null)`)
  ok('paying is refused', e !== null && /NOT_FOR_SALE/.test(e), e ?? 'IT WENT THROUGH')
  ok('he has not moved', (await at(S_CB)).club_id === SELLER)

  // ================================================ 3. set_not_for_sale
  title('marking him ends the live bids, and says how many')
  await db.exec(SEED)
  await offer({ player: S_CB, fee: 90000, id: OFFER })
  await offer({ player: S_RESERVE, swap: B_RESERVE, fee: 0, id: pid(70) })
  await db.exec(`update offers set swap_player_id = null, player_id = '${S_CB}' where id = '${pid(70)}';`)
  await db.exec(`insert into offers (id, player_id, from_club_id, to_club_id, fee, status, expires_at)
                 values ('${pid(71)}', '${S_CB}', '${AI_CLUB}', '${SELLER}', 70000, 'pending',
                         now() - interval '1 hour');`)
  {
    const r = await one<{ ended: number }>(
      `select (set_not_for_sale('${BOSS_S}'::uuid, '${S_CB}'::uuid, true) ->> 'offersEnded')::int ended`)
    ok('two live bids ended', Number(r.ended) === 2, String(r.ended))
    ok('the expired one was left alone',
      await num(`select count(*)::int n from offers where id = '${pid(71)}' and status = 'pending'`) === 1)
    ok('each bidder was told, by the trigger that already existed',
      await num(`select count(*)::int n from notifications where kind = 'offer_rejected'`) >= 1)
    ok('the message says why',
      await num(`select count(*)::int n from offers where message = 'He is not for sale.'`) === 2)
    ok('he is marked', (await at(S_CB)).not_for_sale === true)
  }

  title('a bid where he is the man going the OTHER way ends too')
  await db.exec(SEED)
  await db.exec(`insert into offers (id, player_id, swap_player_id, from_club_id, to_club_id, fee, status)
                 values ('${OFFER}', '${S_CB}', '${B_CB}', '${BUYER}', '${SELLER}', 0, 'pending');`)
  {
    const r = await one<{ ended: number }>(
      `select (set_not_for_sale('${BOSS_B}'::uuid, '${B_CB}'::uuid, true) ->> 'offersEnded')::int ended`)
    ok('the buyer marking his own man ends his own swap bid', Number(r.ended) === 1, String(r.ended))
  }

  title('the mark is revalidated against ownership under the lock')
  await db.exec(SEED)
  e = await err(`select set_not_for_sale('${BOSS_B}'::uuid, '${S_CB}'::uuid, true)`)
  ok('you cannot mark another club\'s player', e !== null && /NOT_YOURS/.test(e), e ?? 'IT WENT THROUGH')
  await db.exec(`update players set club_id = '${BUYER}' where id = '${S_CB}';`)
  e = await err(`select set_not_for_sale('${BOSS_S}'::uuid, '${S_CB}'::uuid, true)`)
  ok('nor one who has just left you — the accept-first race', e !== null && /NOT_YOURS/.test(e),
    e ?? 'IT WENT THROUGH')

  title('taking the mark off restores nothing')
  await db.exec(SEED)
  await offer({ player: S_CB, fee: 90000 })
  await db.exec(`select set_not_for_sale('${BOSS_S}'::uuid, '${S_CB}'::uuid, true);`)
  await db.exec(`select set_not_for_sale('${BOSS_S}'::uuid, '${S_CB}'::uuid, false);`)
  ok('the rejected bid stays rejected',
    await num(`select count(*)::int n from offers where id = '${OFFER}' and status = 'rejected'`) === 1)
  e = await err(`select make_offer('${BOSS_B}'::uuid, '${S_CB}'::uuid, 90000, null)`)
  ok('but he can be bid for again', e === null, e ?? '')

  // ============================================= 4. the computer clubs
  title('a computer club meeting a marked man: the row is dropped, the round is not')
  await db.exec(SEED)
  await mark(S_CB)
  // SHAPE ONE: one statement, several candidates -- what a set-based
  // ai_offers_round would do.
  e = await err(`
    insert into offers (player_id, from_club_id, to_club_id, fee, status)
    select p.id, '${AI_CLUB}', '${SELLER}', 50000, 'pending'
      from players p where p.id in ('${S_CB}', '${S_RESERVE}', '${pid(33)}')`)
  ok('no exception reached the caller', e === null, e ?? '')
  ok('the two unrelated approaches were made',
    await num(`select count(*)::int n from offers`) === 2, String(await num(`select count(*)::int n from offers`)))
  ok('and none of them is for the marked man',
    await num(`select count(*)::int n from offers where player_id = '${S_CB}'`) === 0)
  ok('he got no inbox notice for an approach that never happened',
    await num(`select count(*)::int n from notifications where kind = 'offer_received'`) === 2)
  ok('and there is no transfer to follow from it',
    await num(`select count(*)::int n from transfers`) === 0)

  title('shape two: a row-at-a-time loop with `returning id into v_id`')
  await db.exec(SEED)
  await mark(S_CB)
  await db.exec(`
    create or replace function public.ai_round_standin() returns jsonb
    language plpgsql as $$
    declare v_id uuid; v_made int := 0; v_null int := 0; p record;
    begin
      for p in select id from players
                where club_id = '${SELLER}' and id in ('${S_CB}', '${S_RESERVE}', '${pid(33)}')
      loop
        insert into offers (player_id, from_club_id, to_club_id, fee, status)
        values (p.id, '${AI_CLUB}', '${SELLER}', 50000, 'pending')
        returning id into v_id;
        if v_id is null then v_null := v_null + 1; else v_made := v_made + 1; end if;
        v_id := null;
      end loop;
      return jsonb_build_object('made', v_made, 'skipped', v_null);
    end $$;`)
  {
    const r = await one<{ made: number; skipped: number }>(
      `select (ai_round_standin() ->> 'made')::int made, (ai_round_standin() ->> 'skipped')::int skipped`)
    ok('the loop ran to the end without an exception', true)
    ok('two offers made, one skipped', Number(r.made) === 2 && Number(r.skipped) === 1,
      `made ${r.made}, skipped ${r.skipped}`)
    ok('the skipped one left no row behind',
      await num(`select count(*)::int n from offers where player_id = '${S_CB}'`) === 0)
  }
  checks.push('      NOTE  `returning id into v_id` yields NULL for the skipped row. This loop')
  checks.push('            handles it. A live body that dereferences v_id unconditionally would')
  checks.push('            not, which is why the production definition is read before 108 is applied.')

  // ======================================== 5. the paths that must not break
  title('nothing else about moving a player is disturbed')
  await db.exec(SEED)
  await db.exec(`select set_not_for_sale('${BOSS_S}'::uuid, '${S_RESERVE}'::uuid, true);`)
  e = await err(`select sell_player('${BOSS_S}'::uuid, '${S_RESERVE}'::uuid, ${55 * 700})`)
  {
    const p = await at(S_RESERVE)
    ok('the owner can still sell his own marked man', e === null, e ?? '')
    ok('he is in the pool', p.club_id === null, String(p.club_id))
    ok('and the mark came off on the way out', p.not_for_sale === false)
  }

  e = await err(`select buy_player('${BOSS_B}'::uuid, '${FREE_MAN}'::uuid, ${61 * 1000})`)
  ok('a free agent can still be signed', e === null, e ?? '')
  ok('he arrives unmarked', (await at(FREE_MAN)).not_for_sale === false)

  await db.exec(SEED)
  await db.exec(`insert into players (id, name, club_id, position, squad_role, overall_rating)
                 values ('${pid(95)}', 'BOY0 CM', null, 'CM', 'Reserve', 58);`)
  e = await err(`update players set club_id = '${BUYER}' where id = '${pid(95)}'`)
  ok('an academy promotion (null -> club) is untouched', e === null, e ?? '')

  await db.exec(SEED)
  await mark(S_CB)
  e = await err(`update players set club_id = '${BUYER}' where id = '${S_CB}'`)
  ok('but a hand-written club -> club move is refused as well',
    e !== null && /NOT_FOR_SALE/.test(e), e ?? 'IT WENT THROUGH')

  // ================================ 6. the mark does not outlive the manager
  title('a club that is freed or changes manager keeps no marks')
  await db.exec(SEED)
  await db.exec(`select set_not_for_sale('${BOSS_S}'::uuid, '${S_CB}'::uuid, true);`)
  await db.exec(`select set_not_for_sale('${BOSS_S}'::uuid, '${S_RESERVE}'::uuid, true);`)
  ok('two men are marked',
    await num(`select count(*)::int n from players where club_id = '${SELLER}' and not_for_sale`) === 2)
  await db.exec(`update clubs set claimed_by = null where id = '${SELLER}';`)
  ok('freeing the club clears both',
    await num(`select count(*)::int n from players where club_id = '${SELLER}' and not_for_sale`) === 0)

  await db.exec(`update clubs set claimed_by = '${BOSS_S}' where id = '${SELLER}';`)
  await db.exec(`select set_not_for_sale('${BOSS_S}'::uuid, '${S_CB}'::uuid, true);`)
  await db.exec(`delete from managers where id = '${BOSS_S}';`)
  // 021 is not installed here; this is the clubs update it performs
  await db.exec(`update clubs set claimed_by = null, stadium_level = 1, setup_completed_at = null
                  where id = '${SELLER}';`)
  ok('and so does the 021 path, through the same trigger',
    await num(`select count(*)::int n from players where club_id = '${SELLER}' and not_for_sale`) === 0)

  await db.close()
  console.log('Not for sale, on PostgreSQL in this process. Nothing touches Supabase.')
  for (const line of checks) console.log(line)
  console.log('')
  console.log(fail === 0 ? 'Every check passed.' : `${fail} check(s) failed.`)
  process.exit(fail === 0 ? 0 : 1)
})()
