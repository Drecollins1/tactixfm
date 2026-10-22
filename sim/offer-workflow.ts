/**
 * Tactix FM — the whole offers workflow, swaps and coins included.
 *
 *   npx --yes tsx sim/offer-workflow.ts
 *
 * Ola, chat 67: "test the complete Offers workflow for player-for-player
 * swaps, swaps plus an additional coin payment, counteroffers that change the
 * coin amount, coin payments in either direction, correct ownership and squad
 * assignments after acceptance, no duplicate charges or duplicate transfer
 * records, and the existing live-match and starting XI protections."
 *
 * It runs respond_offer (migration 063) on top of complete_offer as migration
 * 069 defines it -- the version applied to production on 22 October -- against
 * PostgreSQL in this process. It opens no connection to Supabase and cannot
 * touch a manager's account.
 *
 * WHAT IS REAL AND WHAT IS A STUB. respond_offer and complete_offer are the
 * real function bodies, read from the migration files. The tables are the
 * smallest shape those two need. transfer_window_open() is a stub reading a
 * flag so the window can be shut on purpose, and player_price(rating, age) is
 * a stub, because the only branch that calls it is the one where the other
 * club has no manager -- and this file deliberately tests two MANAGED clubs,
 * since that is where coins actually move. The computer-club paths
 * (judge_swap_offer, decide_offer_ai) are never reached here and are not
 * claimed to be covered.
 *
 * pglite is a devDependency: PostgreSQL compiled to WASM, in this process,
 * nothing to install or run. It is in package.json because tsconfig covers
 * sim/ -- next build type-checks these files, so a dependency kept out of
 * the manifest builds here and fails on Vercel, which is exactly what it
 * did.
 */

import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const HERE = join(import.meta.dirname ?? __dirname, '..')
const migration = (f: string) => readFileSync(join(HERE, 'supabase', 'migrations', f), 'utf8')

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
const BOSS_B = '33333333-3333-4333-8333-333333333333'
const BOSS_S = '44444444-4444-4444-8444-444444444444'
const SEASON = '55555555-5555-4555-8555-555555555555'
const OFFER = '66666666-6666-4666-8666-666666666666'
const MATCH = '77777777-7777-4777-8777-777777777777'
const pid = (n: number) => `000000${String(n).padStart(2, '0')}-0000-4000-8000-000000000000`.slice(-36)

const SCHEMA = `
create role anon; create role authenticated; create role service_role;

create table managers (id uuid primary key, coins integer not null default 0);
create table clubs (id uuid primary key, name text, claimed_by uuid, league_tier text);
create table seasons (id uuid primary key, is_active boolean default false);
create table players (
  id uuid primary key, name text, club_id uuid, position text, squad_role text,
  overall_rating integer, age integer default 25, plays text, push integer default 0,
  training_focus boolean default false, injured_for integer default 0);
create table matches (id uuid primary key, home_club_id uuid, away_club_id uuid, status text);
create table offers (
  id uuid primary key, player_id uuid, swap_player_id uuid,
  from_club_id uuid, to_club_id uuid, fee integer, counter_fee integer,
  rounds integer not null default 0, status text, message text,
  expires_at timestamptz not null default now() + interval '24 hours',
  decided_at timestamptz);
create table transfers (
  id uuid primary key default gen_random_uuid(), player_id uuid,
  from_club_id uuid, to_club_id uuid, price integer, transfer_type text,
  status text, season_id uuid, created_at timestamptz default now(), swap_with uuid);

create table test_flags (window_open boolean not null default true);
insert into test_flags default values;

create or replace function public.transfer_window_open() returns boolean
language sql stable as $w$ select window_open from test_flags limit 1 $w$;

create or replace function public.player_price(p_rating integer, p_age integer)
returns integer language sql immutable as $p$ select p_rating * 1000 $p$;

create or replace function public.position_line(p_position text)
returns text language sql immutable as $line$
  select case
    when p_position = 'GK' then 'GK'
    when p_position in ('CB','LB','RB','LWB','RWB') then 'DEF'
    when p_position in ('CDM','CM','CAM','LM','RM') then 'MID'
    else 'FWD' end
$line$;
`

function squad(club: string, base: number) {
  const xi = ['GK', 'CB', 'CB', 'LB', 'RB', 'CM', 'CM', 'CAM', 'LM', 'ST', 'ST']
  const bench: [string, number][] = [['GK', 60], ['CB', 70], ['ST', 90], ['CM', 75], ['RB', 65], ['LM', 64], ['CF', 63]]
  const rows = [
    ...xi.map((pos, i) => `('${pid(base + i)}', 'XI${i} ${pos}', '${club}', '${pos}', 'Starting XI', ${80 - i})`),
    ...bench.map(([pos, r], i) => `('${pid(base + 11 + i)}', 'SUB${i} ${pos}', '${club}', '${pos}', 'Bench', ${r})`),
    `('${pid(base + 18)}', 'RES0 CB', '${club}', 'CB', 'Reserve', 55)`,
    `('${pid(base + 19)}', 'RES1 ST', '${club}', 'ST', 'Reserve', 54)`,
  ]
  return `insert into players (id, name, club_id, position, squad_role, overall_rating) values\n${rows.join(',\n')};`
}

const SEED = `
delete from transfers; delete from offers; delete from matches;
delete from players; delete from clubs; delete from seasons; delete from managers;
update test_flags set window_open = true;
insert into managers (id, coins) values ('${BOSS_B}', 500000), ('${BOSS_S}', 300000);
insert into clubs (id, name, claimed_by, league_tier) values
  ('${BUYER}', 'Buyer FC', '${BOSS_B}', 'Elite'),
  ('${SELLER}', 'Seller FC', '${BOSS_S}', 'Elite');
insert into seasons (id, is_active) values ('${SEASON}', true);
${squad(BUYER, 1)}
${squad(SELLER, 31)}
`

const S_CB = pid(32)        // Seller's XI centre-back, rated 79
const S_RESERVE = pid(49)   // Seller's reserve centre-back
const B_CB = pid(2)         // Buyer's XI centre-back, rated 79
const B_RESERVE = pid(19)   // Buyer's reserve

let fail = 0
const checks: string[] = []
const ok = (name: string, cond: boolean, got = '') => {
  checks.push(`    ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  — ' + got}`)
  if (!cond) fail++
}

;(async () => {
  const db = await PGlite.create()
  await db.exec(SCHEMA)
  await db.exec(fn(migration('069_the_offer_function_forgets_nothing.sql'), 'complete_offer'))
  await db.exec(fn(migration('063_an_offer_you_can_answer.sql'), 'respond_offer'))

  const q = async <T = Record<string, unknown>>(sql: string) => (await db.query(sql)).rows as T[]
  const one = async <T = Record<string, unknown>>(sql: string) => (await q<T>(sql))[0]

  async function act(manager: string, action: string, counter: number | null): Promise<string | null> {
    try {
      await db.query(
        `select respond_offer('${manager}'::uuid, '${OFFER}'::uuid, '${action}', ${counter === null ? 'null' : counter})`)
      return null
    } catch (e) { return (e instanceof Error ? e.message : String(e)).trim() }
  }

  const makeOffer = (o: { player: string; swap?: string; fee: number }) =>
    db.exec(`insert into offers (id, player_id, swap_player_id, from_club_id, to_club_id, fee, status)
             values ('${OFFER}', '${o.player}', ${o.swap ? `'${o.swap}'` : 'null'},
                     '${BUYER}', '${SELLER}', ${o.fee}, 'pending');`)

  const coins = async () => {
    const b = await one<{ coins: number }>(`select coins from managers where id = '${BOSS_B}'`)
    const s = await one<{ coins: number }>(`select coins from managers where id = '${BOSS_S}'`)
    return { buyer: Number(b.coins), seller: Number(s.coins) }
  }
  const xiCount = async (club: string) =>
    Number((await one<{ c: number }>(
      `select count(*)::int c from players where club_id = '${club}' and squad_role = 'Starting XI'`)).c)
  const rows = async () => q<{ player_id: string; price: number; swap_with: string | null;
    transfer_type: string; to_club_id: string }>(
    `select player_id, price, swap_with, transfer_type, to_club_id from transfers order by price desc`)
  const where = async (p: string) =>
    await one<{ club_id: string; squad_role: string }>(`select club_id, squad_role from players where id = '${p}'`)

  const title = (s: string) => checks.push('', `  ${s}`)

  // ---------------------------------------------------------- 1. cash only
  title('a straight cash offer, accepted')
  await db.exec(SEED); await makeOffer({ player: S_RESERVE, fee: 50000 })
  let err = await act(BOSS_S, 'accept', null)
  {
    const t = await rows(); const c = await coins(); const p = await where(S_RESERVE)
    ok('accepted', err === null, err ?? '')
    ok('he is at the buyer, in the reserves', p.club_id === BUYER && p.squad_role === 'Reserve', String(p.squad_role))
    ok('one transfer row, type buy', t.length === 1 && t[0].transfer_type === 'buy', `${t.length} row(s)`)
    ok('recorded at 50,000 once', Number(t[0]?.price) === 50000, String(t[0]?.price))
    ok('charged once', c.buyer === 450000 && c.seller === 350000, `buyer ${c.buyer}, seller ${c.seller}`)
  }

  // ------------------------------------------------- 2. swap, no coins
  title('a straight player-for-player swap, no coins')
  await db.exec(SEED); await makeOffer({ player: S_CB, swap: B_CB, fee: 0 })
  err = await act(BOSS_S, 'accept', null)
  {
    const t = await rows(); const c = await coins()
    ok('accepted', err === null, err ?? '')
    ok('two rows, both swap', t.length === 2 && t.every((r) => r.transfer_type === 'swap'), `${t.length}`)
    ok('both name the other man', t.every((r) => r.swap_with !== null), 'a swap_with is null')
    ok('no money recorded', t.every((r) => Number(r.price) === 0), t.map((r) => r.price).join('/'))
    ok('no coins moved', c.buyer === 500000 && c.seller === 300000, `${c.buyer}/${c.seller}`)
    ok('each man is at the other club',
      (await where(S_CB)).club_id === BUYER && (await where(B_CB)).club_id === SELLER)
    ok('each takes the other\'s place in the eleven',
      (await where(S_CB)).squad_role === 'Starting XI' && (await where(B_CB)).squad_role === 'Starting XI')
    ok('neither side is left with ten', await xiCount(BUYER) === 11 && await xiCount(SELLER) === 11,
      `${await xiCount(BUYER)}/${await xiCount(SELLER)}`)
  }

  // --------------------------------------- 3. swap plus coins from the buyer
  title('a swap with the buyer topping it up')
  await db.exec(SEED); await makeOffer({ player: S_CB, swap: B_CB, fee: 20000 })
  err = await act(BOSS_S, 'accept', null)
  {
    const t = await rows(); const c = await coins()
    const paid = t.filter((r) => Number(r.price) > 0)
    ok('accepted', err === null, err ?? '')
    ok('the 20,000 appears once', paid.length === 1 && Number(paid[0].price) === 20000,
      t.map((r) => r.price).join(' and '))
    ok('on the row of the man the buyer got', paid[0]?.to_club_id === BUYER, 'wrong side')
    ok('buyer is down 20,000 and seller up 20,000', c.buyer === 480000 && c.seller === 320000,
      `${c.buyer}/${c.seller}`)
  }

  // ------------------------------------ 4. swap where the seller pays instead
  title('a swap where the money runs the other way')
  await db.exec(SEED); await makeOffer({ player: S_CB, swap: B_CB, fee: -15000 })
  err = await act(BOSS_S, 'accept', null)
  {
    const t = await rows(); const c = await coins()
    const paid = t.filter((r) => Number(r.price) > 0)
    ok('accepted', err === null, err ?? '')
    ok('the 15,000 appears once', paid.length === 1 && Number(paid[0].price) === 15000,
      t.map((r) => r.price).join(' and '))
    ok('on the row of the man the seller got', paid[0]?.to_club_id === SELLER, 'wrong side')
    ok('seller is down 15,000 and buyer up 15,000', c.buyer === 515000 && c.seller === 285000,
      `${c.buyer}/${c.seller}`)
  }

  // ------------------------------- 5. a counteroffer that changes the money
  title('a counteroffer that raises the fee, then paid')
  await db.exec(SEED); await makeOffer({ player: S_RESERVE, fee: 50000 })
  err = await act(BOSS_S, 'counter', 90000)
  const afterCounter = await coins()
  ok('the counter is recorded', err === null, err ?? '')
  ok('nothing moves on a counter alone',
    afterCounter.buyer === 500000 && afterCounter.seller === 300000 && (await rows()).length === 0,
    `${afterCounter.buyer}/${afterCounter.seller}`)
  {
    const o = await one<{ status: string; counter_fee: number; rounds: number }>(
      `select status, counter_fee, rounds from offers where id = '${OFFER}'`)
    ok('the offer says countered, at the new figure',
      o.status === 'countered' && Number(o.counter_fee) === 90000 && Number(o.rounds) === 1,
      `${o.status} ${o.counter_fee} r${o.rounds}`)
  }
  err = await act(BOSS_B, 'pay', null)
  {
    const t = await rows(); const c = await coins()
    ok('the buyer pays it', err === null, err ?? '')
    ok('the COUNTER is what is charged, not the first bid',
      t.length === 1 && Number(t[0].price) === 90000, String(t[0]?.price))
    ok('and charged once', c.buyer === 410000 && c.seller === 390000, `${c.buyer}/${c.seller}`)
  }

  // -------------------------------- 6. a counteroffer on a swap with a top-up
  title('a counteroffer on a swap, changing the top-up')
  await db.exec(SEED); await makeOffer({ player: S_CB, swap: B_CB, fee: 20000 })
  await act(BOSS_S, 'counter', 75000)
  err = await act(BOSS_B, 'pay', null)
  {
    const t = await rows(); const c = await coins()
    const paid = t.filter((r) => Number(r.price) > 0)
    ok('paid', err === null, err ?? '')
    ok('two swap rows still', t.length === 2 && t.every((r) => r.transfer_type === 'swap'), `${t.length}`)
    ok('the countered 75,000 is the figure, once',
      paid.length === 1 && Number(paid[0].price) === 75000, t.map((r) => r.price).join('/'))
    ok('coins follow the counter', c.buyer === 425000 && c.seller === 375000, `${c.buyer}/${c.seller}`)
  }

  // ------------------------------------------ 7. no duplicate charge or row
  title('the same deal cannot be done twice')
  await db.exec(SEED); await makeOffer({ player: S_RESERVE, fee: 50000 })
  await act(BOSS_S, 'counter', 90000)
  await act(BOSS_B, 'pay', null)
  const afterFirst = await coins()
  err = await act(BOSS_B, 'pay', null)
  {
    const t = await rows(); const c = await coins()
    ok('the second payment is refused', err !== null && /NOT_COUNTERED/.test(err), err ?? 'it went through again')
    ok('still one transfer row', t.length === 1, `${t.length} rows`)
    ok('and no second charge', c.buyer === afterFirst.buyer && c.seller === afterFirst.seller,
      `${c.buyer}/${c.seller}`)
  }
  err = await act(BOSS_S, 'accept', null)
  ok('and it cannot be accepted after the event', err !== null && /ALREADY_DECIDED/.test(err),
    err ?? 'it was accepted twice')

  // ---------------------------------------------- 8. turned down, taken back
  title('turned down, and taken back')
  await db.exec(SEED); await makeOffer({ player: S_CB, swap: B_CB, fee: 20000 })
  err = await act(BOSS_S, 'reject', null)
  ok('a swap can be rejected', err === null, err ?? '')
  ok('nothing moved', (await rows()).length === 0 && (await where(S_CB)).club_id === SELLER)
  await db.exec(SEED); await makeOffer({ player: S_CB, swap: B_CB, fee: 20000 })
  err = await act(BOSS_B, 'withdraw', null)
  ok('the bidder can take his own back', err === null, err ?? '')
  ok('and nothing moved', (await rows()).length === 0 && (await where(B_CB)).club_id === BUYER)

  // --------------------------------------------- 9. the live-match guard
  title('a match is in play')
  await db.exec(SEED); await makeOffer({ player: S_CB, swap: B_CB, fee: 20000 })
  await db.exec(`insert into matches (id, home_club_id, away_club_id, status)
                 values ('${MATCH}', '${SELLER}', '${BUYER}', 'live');`)
  err = await act(BOSS_S, 'accept', null)
  ok('accepting is refused', err !== null && /MATCH_IN_PLAY/.test(err), err ?? 'IT WENT THROUGH')
  ok('nothing moved', (await rows()).length === 0 && (await where(S_CB)).club_id === SELLER)
  await db.exec(`update offers set status = 'countered', counter_fee = 30000 where id = '${OFFER}';`)
  err = await act(BOSS_B, 'pay', null)
  ok('and paying a counter is refused too', err !== null && /MATCH_IN_PLAY/.test(err), err ?? 'IT WENT THROUGH')
  ok('still nothing moved', (await rows()).length === 0 && (await where(B_CB)).club_id === BUYER)

  // ------------------------------------------- 10. the window, and the XI
  title('the window is shut')
  await db.exec(SEED); await makeOffer({ player: S_RESERVE, fee: 50000 })
  await db.exec(`update test_flags set window_open = false;`)
  err = await act(BOSS_S, 'accept', null)
  ok('accepting is refused', err !== null && /WINDOW_SHUT/.test(err), err ?? 'IT WENT THROUGH')
  err = await act(BOSS_S, 'reject', null)
  ok('but turning it down still works', err === null, err ?? '')

  title('selling a man out of the eleven')
  await db.exec(SEED); await makeOffer({ player: S_CB, fee: 80000 })
  err = await act(BOSS_S, 'accept', null)
  {
    const up = await q<{ name: string; position: string }>(
      `select name, position from players where club_id = '${SELLER}' and squad_role = 'Starting XI' and name like 'SUB%'`)
    ok('accepted', err === null, err ?? '')
    ok('the seller still fields eleven', await xiCount(SELLER) === 11, String(await xiCount(SELLER)))
    ok('a defender came up, not the better forward',
      up.length === 1 && up[0].position === 'CB', up.map((r) => r.name).join(', ') || 'nobody')
  }

  await db.close()
  console.log('The offers workflow, on PostgreSQL in this process. Nothing touches Supabase.')
  for (const line of checks) console.log(line)
  console.log('')
  console.log(fail === 0 ? 'Every check passed.' : `${fail} check(s) failed.`)
  process.exit(fail === 0 ? 0 : 1)
})()
