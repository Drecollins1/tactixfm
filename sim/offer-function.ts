/**
 * Tactix FM — does complete_offer still do all three jobs?
 *
 *   npx --yes tsx sim/offer-function.ts
 *
 * pglite is a devDependency: PostgreSQL compiled to WASM, in this process,
 * nothing to install or run. It is in package.json because tsconfig covers
 * sim/ -- next build type-checks these files, so a dependency kept out of
 * the manifest builds here and fails on Vercel, which is exactly what it
 * did.
 *
 * Migration 066 was written on top of the 042 body of complete_offer rather
 * than the one that was running, so 043's swap record and 050's live-match
 * guard went out with it. This runs the same seven scenarios twice: once
 * against 066 exactly as that file defines it, and once against the proposed
 * 069. The point is not only to show that 069 passes -- it is to show that
 * 066 fails, so the fault is demonstrated rather than asserted.
 *
 * It runs on PostgreSQL in this process (PGlite, WASM). It never opens a
 * connection to Supabase and cannot touch production. The schema here is the
 * smallest one the function needs, so these tests prove the FUNCTION's logic;
 * they do not prove anything about the live schema, and the live body still
 * has to be read in the SQL editor:
 *
 *   select pg_get_functiondef('public.complete_offer(uuid)'::regprocedure);
 */

import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const HERE = join(import.meta.dirname ?? __dirname, '..')
const sqlOf = (file: string) => readFileSync(join(HERE, 'supabase', 'migrations', file), 'utf8')
const liveSql = () => readFileSync(join(HERE, 'sim', 'live-complete-offer.sql'), 'utf8')

const BUYER = '11111111-1111-4111-8111-111111111111'
const SELLER = '22222222-2222-4222-8222-222222222222'
const BOSS_B = '33333333-3333-4333-8333-333333333333'
const BOSS_S = '44444444-4444-4444-8444-444444444444'
const SEASON = '55555555-5555-4555-8555-555555555555'
const OFFER = '66666666-6666-4666-8666-666666666666'
const MATCH = '77777777-7777-4777-8777-777777777777'

const pid = (n: number) => `000000${String(n).padStart(2, '0')}-0000-4000-8000-000000000000`.slice(-36)

const SCHEMA = `
create role anon;
create role authenticated;
create role service_role;

create table managers (id uuid primary key, coins integer not null default 0);
create table clubs (
  id uuid primary key, name text, claimed_by uuid references managers(id),
  league_tier text);
create table seasons (id uuid primary key, is_active boolean not null default false,
  season_number integer);
create table players (
  id uuid primary key, name text, club_id uuid references clubs(id),
  position text, squad_role text, overall_rating integer,
  plays text, push integer default 0, training_focus boolean default false,
  injured_for integer default 0);
create table matches (
  id uuid primary key, home_club_id uuid, away_club_id uuid, status text);
create table offers (
  id uuid primary key, player_id uuid, swap_player_id uuid,
  from_club_id uuid, to_club_id uuid,
  fee integer, counter_fee integer, status text, decided_at timestamptz);
create table transfers (
  id uuid primary key default gen_random_uuid(),
  player_id uuid, from_club_id uuid, to_club_id uuid, price integer,
  transfer_type text, status text, season_id uuid,
  created_at timestamptz default now(), swap_with uuid);

create or replace function public.position_line(p_position text)
returns text language sql immutable as $line$
  select case
    when p_position = 'GK' then 'GK'
    when p_position in ('CB', 'LB', 'RB', 'LWB', 'RWB') then 'DEF'
    when p_position in ('CDM', 'CM', 'CAM', 'LM', 'RM') then 'MID'
    else 'FWD'
  end
$line$;
`

/**
 * Twenty men a club: eleven out, seven on the bench, two in the reserves.
 * The bench holds a defender rated 70 and a forward rated 90 on purpose --
 * selling a defender must promote the defender, not the better forward.
 */
function squad(club: string, base: number) {
  const rows: string[] = []
  const xi = ['GK', 'CB', 'CB', 'LB', 'RB', 'CM', 'CM', 'CAM', 'LM', 'ST', 'ST']
  xi.forEach((pos, i) => rows.push(
    `('${pid(base + i)}', 'XI${i} ${pos}', '${club}', '${pos}', 'Starting XI', ${80 - i}, 0)`))
  const bench: [string, number][] = [['GK', 60], ['CB', 70], ['ST', 90], ['CM', 75],
    ['RB', 65], ['LM', 64], ['CF', 63]]
  bench.forEach(([pos, r], i) => rows.push(
    `('${pid(base + 11 + i)}', 'SUB${i} ${pos}', '${club}', '${pos}', 'Bench', ${r}, 0)`))
  rows.push(`('${pid(base + 18)}', 'RES0 CB', '${club}', 'CB', 'Reserve', 55, 0)`)
  rows.push(`('${pid(base + 19)}', 'RES1 ST', '${club}', 'ST', 'Reserve', 54, 0)`)
  return `insert into players (id, name, club_id, position, squad_role, overall_rating, injured_for) values\n` +
    rows.join(',\n') + ';'
}

const SEED = `
delete from transfers; delete from offers; delete from matches;
delete from players; delete from clubs; delete from seasons; delete from managers;
insert into managers (id, coins) values ('${BOSS_B}', 500000), ('${BOSS_S}', 100000);
insert into clubs (id, name, claimed_by, league_tier) values
  ('${BUYER}', 'Buyer FC', '${BOSS_B}', 'Elite'),
  ('${SELLER}', 'Seller FC', '${BOSS_S}', 'Elite');
insert into seasons (id, is_active, season_number) values ('${SEASON}', true, 9);
${squad(BUYER, 1)}
${squad(SELLER, 31)}
`

// ---------------------------------------------------------------- scenarios

interface World { db: PGlite }
type Check = { name: string; ok: boolean; got: string }

const q = async (db: PGlite, sql: string) => (await db.query(sql)).rows as Record<string, unknown>[]
const one = async (db: PGlite, sql: string) => (await q(db, sql))[0]

async function call(db: PGlite, offer: string): Promise<string | null> {
  try {
    await db.query(`select complete_offer('${offer}'::uuid)`)
    return null
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e)
    return m.replace(/^.*?:\s*/, '').trim()
  }
}

const SELLER_STARTER = pid(31)      // XI0 GK ... use a defender instead:
const SELLER_CB = pid(32)           // XI1 CB, Starting XI, rated 79
const SELLER_RESERVE = pid(49)      // RES0 CB
const SELLER_KEEPER = pid(31)       // XI0 GK
const BUYER_RESERVE = pid(19)       // RES0 CB at the buyer
const BUYER_STARTER = pid(2)        // XI1 CB at the buyer

type Scenario = {
  name: string
  setup: (w: World) => Promise<void>
  expect: (w: World, err: string | null) => Promise<Check[]>
}

const offerRow = (opts: { player: string; swap?: string | null; fee: number }) =>
  `insert into offers (id, player_id, swap_player_id, from_club_id, to_club_id, fee, counter_fee, status)
   values ('${OFFER}', '${opts.player}', ${opts.swap ? `'${opts.swap}'` : 'null'},
           '${BUYER}', '${SELLER}', ${opts.fee}, null, 'pending');`

const SCENARIOS: Scenario[] = [

  {
    name: 'an ordinary purchase',
    setup: async ({ db }) => { await db.exec(offerRow({ player: SELLER_RESERVE, fee: 50000 })) },
    expect: async ({ db }, err) => {
      const p = await one(db, `select club_id, squad_role from players where id = '${SELLER_RESERVE}'`)
      const t = await q(db, `select * from transfers`)
      const b = await one(db, `select coins from managers where id = '${BOSS_B}'`)
      const s = await one(db, `select coins from managers where id = '${BOSS_S}'`)
      return [
        { name: 'completed', ok: err === null, got: err ?? 'ok' },
        { name: 'he is at the buyer, in the reserves',
          ok: p.club_id === BUYER && p.squad_role === 'Reserve', got: String(p.squad_role) },
        { name: 'one transfer row, type buy', ok: t.length === 1 && t[0].transfer_type === 'buy',
          got: `${t.length} row(s), ${t[0]?.transfer_type}` },
        { name: 'the fee is recorded once, at 50,000',
          ok: Number(t[0]?.price) === 50000, got: String(t[0]?.price) },
        { name: 'coins moved once', ok: Number(b.coins) === 450000 && Number(s.coins) === 150000,
          got: `buyer ${b.coins}, seller ${s.coins}` },
      ]
    },
  },

  {
    name: 'buying a man out of the seller\'s eleven',
    setup: async ({ db }) => { await db.exec(offerRow({ player: SELLER_CB, fee: 80000 })) },
    expect: async ({ db }, err) => {
      const n = await one(db, `select count(*)::int c from players where club_id = '${SELLER}' and squad_role = 'Starting XI'`)
      const up = await q(db, `select name, position from players where club_id = '${SELLER}' and squad_role = 'Starting XI' and name like 'SUB%'`)
      return [
        { name: 'completed', ok: err === null, got: err ?? 'ok' },
        { name: 'the seller still fields eleven', ok: Number(n.c) === 11, got: String(n.c) },
        { name: 'a defender came up, not the better forward',
          ok: up.length === 1 && String(up[0].position) === 'CB',
          got: up.map((r) => `${r.name}`).join(', ') || 'nobody' },
      ]
    },
  },

  {
    name: 'a swap with a top-up from the buyer',
    setup: async ({ db }) => {
      await db.exec(offerRow({ player: SELLER_CB, swap: BUYER_STARTER, fee: 20000 }))
    },
    expect: async ({ db }, err) => {
      const t = await q(db, `select player_id, from_club_id, to_club_id, price, swap_with, transfer_type
                             from transfers order by price desc`)
      const paid = t.filter((r) => Number(r.price) > 0)
      const b = await one(db, `select coins from managers where id = '${BOSS_B}'`)
      const s = await one(db, `select coins from managers where id = '${BOSS_S}'`)
      const xiB = await one(db, `select count(*)::int c from players where club_id = '${BUYER}' and squad_role = 'Starting XI'`)
      const xiS = await one(db, `select count(*)::int c from players where club_id = '${SELLER}' and squad_role = 'Starting XI'`)
      return [
        { name: 'completed', ok: err === null, got: err ?? 'ok' },
        { name: 'two rows, both a swap',
          ok: t.length === 2 && t.every((r) => r.transfer_type === 'swap'),
          got: `${t.length} row(s)` },
        { name: 'each row names the man going the other way',
          ok: t.length === 2 && t.every((r) => r.swap_with !== null),
          got: t.map((r) => (r.swap_with ? 'named' : 'NULL')).join(', ') },
        { name: 'the 20,000 is charged to ONE club',
          ok: paid.length === 1 && Number(paid[0]?.price) === 20000,
          got: t.map((r) => String(r.price)).join(' and ') },
        { name: 'it is the buyer\'s row that carries it',
          ok: paid.length === 1 && paid[0]?.to_club_id === BUYER,
          got: paid[0]?.to_club_id === BUYER ? 'buyer' : 'seller' },
        { name: 'coins moved once', ok: Number(b.coins) === 480000 && Number(s.coins) === 120000,
          got: `buyer ${b.coins}, seller ${s.coins}` },
        { name: 'neither side is left with ten',
          ok: Number(xiB.c) === 11 && Number(xiS.c) === 11,
          got: `buyer ${xiB.c}, seller ${xiS.c}` },
      ]
    },
  },

  {
    name: 'a swap where the seller pays the balance',
    setup: async ({ db }) => {
      await db.exec(offerRow({ player: SELLER_CB, swap: BUYER_STARTER, fee: -15000 }))
    },
    expect: async ({ db }, err) => {
      const t = await q(db, `select to_club_id, price from transfers order by price desc`)
      const paid = t.filter((r) => Number(r.price) > 0)
      const b = await one(db, `select coins from managers where id = '${BOSS_B}'`)
      const s = await one(db, `select coins from managers where id = '${BOSS_S}'`)
      return [
        { name: 'completed', ok: err === null, got: err ?? 'ok' },
        { name: 'the 15,000 is recorded once',
          ok: paid.length === 1 && Number(paid[0]?.price) === 15000,
          got: t.map((r) => String(r.price)).join(' and ') },
        { name: 'and against the club that received it',
          ok: paid.length === 1 && paid[0]?.to_club_id === SELLER,
          got: paid[0]?.to_club_id === SELLER ? 'seller' : 'buyer' },
        { name: 'coins moved the right way',
          ok: Number(b.coins) === 515000 && Number(s.coins) === 85000,
          got: `buyer ${b.coins}, seller ${s.coins}` },
      ]
    },
  },

  {
    name: 'one of the clubs is playing',
    setup: async ({ db }) => {
      await db.exec(`insert into matches (id, home_club_id, away_club_id, status)
                     values ('${MATCH}', '${SELLER}', '${BUYER}', 'live');`)
      await db.exec(offerRow({ player: SELLER_RESERVE, fee: 50000 }))
    },
    expect: async ({ db }, err) => {
      const p = await one(db, `select club_id from players where id = '${SELLER_RESERVE}'`)
      const t = await q(db, `select 1 from transfers`)
      const b = await one(db, `select coins from managers where id = '${BOSS_B}'`)
      return [
        { name: 'refused with MATCH_IN_PLAY', ok: err === 'MATCH_IN_PLAY', got: err ?? 'IT WENT THROUGH' },
        { name: 'the player did not move', ok: p.club_id === SELLER, got: p.club_id === SELLER ? 'stayed' : 'MOVED' },
        { name: 'nothing was written down', ok: t.length === 0, got: `${t.length} transfer row(s)` },
        { name: 'no coins moved', ok: Number(b.coins) === 500000, got: String(b.coins) },
      ]
    },
  },

  {
    name: 'the sale would take the seller below eighteen',
    setup: async ({ db }) => {
      await db.exec(`delete from players where club_id = '${SELLER}' and squad_role = 'Bench' and name like 'SUB4%';
                     delete from players where club_id = '${SELLER}' and name like 'SUB5%';`)
      await db.exec(offerRow({ player: SELLER_RESERVE, fee: 50000 }))
    },
    expect: async ({ db }, err) => {
      const n = await one(db, `select count(*)::int c from players where club_id = '${SELLER}'`)
      return [
        { name: 'refused with SQUAD_TOO_SMALL', ok: err === 'SQUAD_TOO_SMALL', got: err ?? 'IT WENT THROUGH' },
        { name: 'the squad is untouched', ok: Number(n.c) === 18, got: String(n.c) },
      ]
    },
  },

  {
    name: 'buying the seller\'s second keeper',
    setup: async ({ db }) => { await db.exec(offerRow({ player: SELLER_KEEPER, fee: 50000 })) },
    expect: async (_w, err) => [
      { name: 'refused with KEEPERS_NEEDED', ok: err === 'KEEPERS_NEEDED', got: err ?? 'IT WENT THROUGH' },
    ],
  },

]

// ------------------------------------------------------------------- runner

/** Pull the complete_offer definition out of a migration file, nothing else. */
function offerFunction(file: string): string {
  return fromText(sqlOf(file), file)
}

/**
 * The body runs from `create or replace` to the SECOND $function$ -- the one
 * that closes the dollar quote the first one opened. A migration file writes
 * `$function$;` together; pg_get_functiondef leaves the semicolon off, so
 * neither the terminator nor the case of the header can be assumed.
 */
function fromText(text: string, where: string): string {
  const start = text.toLowerCase().indexOf('create or replace function public.complete_offer')
  if (start < 0) throw new Error(`no complete_offer in ${where}`)
  const open = text.indexOf('$function$', start)
  const close = text.indexOf('$function$', open + '$function$'.length)
  if (open < 0 || close < 0) throw new Error(`unterminated complete_offer in ${where}`)
  return text.slice(start, close + '$function$'.length) + ';'
}

async function run(label: string, fnSql: string) {
  const db = await PGlite.create()
  await db.exec(SCHEMA)
  await db.exec(fnSql)

  console.log('')
  console.log(`  ${label}`)
  let pass = 0
  let fail = 0
  for (const s of SCENARIOS) {
    await db.exec(SEED)
    await s.setup({ db })
    const err = await call(db, OFFER)
    const checks = await s.expect({ db }, err)
    const bad = checks.filter((c) => !c.ok)
    console.log(`    ${bad.length === 0 ? 'PASS' : 'FAIL'}  ${s.name}`)
    for (const c of checks) {
      if (c.ok) { pass++; continue }
      fail++
      console.log(`            ${c.name} — got ${c.got}`)
    }
  }
  await db.close()
  console.log(`    ${pass} checks passed, ${fail} failed`)
  return fail
}

;(async () => {
  console.log('complete_offer, seven scenarios, PostgreSQL in process. Nothing touches Supabase.')
  const badNow = await run('as it stood BEFORE 069 (captured from production, 22 Oct)',
    fromText(liveSql(), 'sim/live-complete-offer.sql'))
  const badFix = await run('as migration 069 proposes it',
    offerFunction('069_the_offer_function_forgets_nothing.sql'))

  console.log('')
  console.log(badNow > 0
    ? `the old function fails ${badNow} check(s) — reproduced from production's own text, not assumed.`
    : 'the old function passed everything, which contradicts the live data: look again.')
  console.log(badFix === 0
    ? '069 passes every check.'
    : `069 still fails ${badFix} check(s) — it is not ready.`)
  process.exit(badFix === 0 ? 0 : 1)
})()
