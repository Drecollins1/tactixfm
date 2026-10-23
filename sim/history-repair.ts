/**
 * Tactix FM — the history repair, proved before it is built.
 *
 *   npx --yes tsx sim/history-repair.ts
 *
 * Ola, chat 78: "Establish how to preserve former-club identity when clubs
 * are deleted, and a surviving player's swap-partner details when that
 * partner is deleted... with controlled checks proving that career history
 * stays truthful and former-club news still recognises a returning player
 * where the opponent's club identity survives."
 *
 * Nothing here is built into the game. This runs the PROPOSED migration on
 * PostgreSQL in this process, against the real complete_offer, and then does
 * the two things the rollover does -- deletes a club, deletes a player --
 * to see what survives. It opens no connection to Supabase.
 *
 * Each case is run twice: as the game is today, and with the repair, so the
 * difference is demonstrated rather than asserted.
 *
 * THE RULE THAT MATTERS, and the reason the repair is not just "store the
 * name". A club id can be RENAMED: claimClub frees a club and clears
 * setup_completed_at, and club-setup then writes a new name onto the same
 * id (there is a documented case, Closola Fc). So the stored name is the
 * name AT THE TIME OF THE MOVE -- right for a career page, wrong as a key.
 * A reunion is therefore matched on the club ID while the id survives, and
 * the name is used only to say who a vanished club was.
 */

import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const HERE = join(import.meta.dirname ?? __dirname, '..')
function completeOffer(): string {
  const text = readFileSync(
    join(HERE, 'supabase', 'migrations', '069_the_offer_function_forgets_nothing.sql'), 'utf8')
  const start = text.toLowerCase().indexOf('create or replace function public.complete_offer')
  const open = text.indexOf('$function$', start)
  const close = text.indexOf('$function$', open + 10)
  return text.slice(start, close + 10) + ';'
}

const OPE = '11111111-1111-4111-8111-111111111111'   // Opefc, the seller, a computer club
const NEW = '22222222-2222-4222-8222-222222222222'   // Da Newbreed FC, the buyer
const BOSS = '33333333-3333-4333-8333-333333333333'
const SEASON = '44444444-4444-4444-8444-444444444444'
const OFFER = '55555555-5555-4555-8555-555555555555'
const SWAP_OFFER = '66666666-6666-4666-8666-666666666666'
const pid = (n: number) => `000000${String(n).padStart(2, '0')}-0000-4000-8000-000000000000`.slice(-36)

const DIALLO = pid(32)   // Opefc's centre-back, the man who moves
const KEITA = pid(2)     // Da Newbreed's centre-back, the swap partner

const BASE = `
create role anon; create role authenticated; create role service_role;
create table managers (id uuid primary key, coins integer not null default 0);
create table clubs (id uuid primary key, name text, claimed_by uuid, league_tier text);
create table seasons (id uuid primary key, is_active boolean default false);
create table players (
  id uuid primary key, name text, club_id uuid references clubs(id) on delete cascade,
  position text, squad_role text, overall_rating integer, age integer default 25,
  plays text, push integer default 0, training_focus boolean default false, injured_for integer default 0);
create table matches (id uuid primary key, home_club_id uuid, away_club_id uuid, status text);
create table offers (
  id uuid primary key, player_id uuid, swap_player_id uuid, from_club_id uuid, to_club_id uuid,
  fee integer, counter_fee integer, rounds integer not null default 0, status text, message text,
  expires_at timestamptz not null default now() + interval '24 hours', decided_at timestamptz);

-- the table as it is today: ids that vanish, and no names
create table transfers (
  id uuid primary key default gen_random_uuid(),
  player_id uuid references players(id) on delete cascade,
  from_club_id uuid references clubs(id) on delete set null,
  to_club_id uuid references clubs(id) on delete set null,
  swap_with uuid references players(id) on delete set null,
  price integer, transfer_type text, status text, season_id uuid,
  created_at timestamptz default now());

create table test_flags (window_open boolean not null default true);
insert into test_flags default values;
create or replace function public.transfer_window_open() returns boolean
language sql stable as $w$ select window_open from test_flags limit 1 $w$;
create or replace function public.position_line(p_position text)
returns text language sql immutable as $l$
  select case when p_position = 'GK' then 'GK'
    when p_position in ('CB','LB','RB','LWB','RWB') then 'DEF'
    when p_position in ('CDM','CM','CAM','LM','RM') then 'MID'
    else 'FWD' end $l$;
`

/** THE PROPOSED MIGRATION, in full. Three columns, one trigger, one backfill. */
const REPAIR = `
alter table public.transfers
  add column if not exists from_club_name text,
  add column if not exists to_club_name   text,
  add column if not exists swap_with_name text;

create or replace function public.name_the_transfer()
returns trigger language plpgsql set search_path to 'public' as $fn$
begin
  if new.from_club_name is null and new.from_club_id is not null then
    select name into new.from_club_name from clubs where id = new.from_club_id;
  end if;
  if new.to_club_name is null and new.to_club_id is not null then
    select name into new.to_club_name from clubs where id = new.to_club_id;
  end if;
  if new.swap_with_name is null and new.swap_with is not null then
    select name into new.swap_with_name from players where id = new.swap_with;
  end if;
  return new;
end
$fn$;

drop trigger if exists name_the_transfer on public.transfers;
create trigger name_the_transfer
  before insert on public.transfers
  for each row execute function public.name_the_transfer();
`

const BACKFILL = `
update transfers t set from_club_name = c.name from clubs c
 where t.from_club_id = c.id and t.from_club_name is null;
update transfers t set to_club_name = c.name from clubs c
 where t.to_club_id = c.id and t.to_club_name is null;
update transfers t set swap_with_name = p.name from players p
 where t.swap_with = p.id and t.swap_with_name is null;
`

function squad(club: string, base: number, tag: string) {
  const xi = ['GK', 'CB', 'CB', 'LB', 'RB', 'CM', 'CM', 'CAM', 'LM', 'ST', 'ST']
  const bench: [string, number][] = [['GK', 60], ['CB', 70], ['ST', 90], ['CM', 75], ['RB', 65], ['LM', 64], ['CF', 63]]
  const rows = [
    ...xi.map((p, i) => `('${pid(base + i)}', '${tag}${i} ${p}', '${club}', '${p}', 'Starting XI', ${80 - i})`),
    ...bench.map(([p, r], i) => `('${pid(base + 11 + i)}', '${tag}S${i} ${p}', '${club}', '${p}', 'Bench', ${r})`),
    `('${pid(base + 18)}', '${tag}R0 CB', '${club}', 'CB', 'Reserve', 55)`,
    `('${pid(base + 19)}', '${tag}R1 ST', '${club}', 'ST', 'Reserve', 54)`,
  ]
  return `insert into players (id, name, club_id, position, squad_role, overall_rating) values\n${rows.join(',\n')};`
}

const SEED = `
insert into managers (id, coins) values ('${BOSS}', 900000);
insert into clubs (id, name, claimed_by, league_tier) values
  ('${OPE}', 'Opefc', null, 'Elite'),
  ('${NEW}', 'Da Newbreed FC', '${BOSS}', 'Elite');
insert into seasons (id, is_active) values ('${SEASON}', true);
${squad(OPE, 31, 'O')}
${squad(NEW, 1, 'N')}
update players set name = 'J. Diallo' where id = '${DIALLO}';
update players set name = 'B. Keita'  where id = '${KEITA}';
`

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  — ' + got}`)
  if (!cond) fail++
}

/** how the career line reads, given what the row still holds */
function careerLine(r: {
  from_club_id: string | null; from_club_name: string | null
  price: number; swap_with: string | null; swap_with_name: string | null
}): string {
  const club = r.from_club_name ?? (r.from_club_id ? 'a club' : null)
  const gone = r.from_club_id === null && r.from_club_name !== null
  const who = r.swap_with_name ?? (r.swap_with ? 'somebody' : null)
  if (club === null) return 'Signed from the free-agent pool'
  const where = gone ? `${club} (since dissolved)` : club
  if (Number(r.price) > 0 && who) return `${Number(r.price).toLocaleString('en-GB')} coins to ${where}, and ${who} went the other way`
  if (Number(r.price) > 0) return `${Number(r.price).toLocaleString('en-GB')} coins to ${where}`
  if (who) return `Exchanged with ${where} for ${who}`
  return `From ${where}`
}

async function build(withRepair: boolean) {
  const db = await PGlite.create()
  await db.exec(BASE)
  if (withRepair) await db.exec(REPAIR)
  await db.exec(completeOffer())
  await db.exec(SEED)
  return db
}

const cols = (withRepair: boolean) =>
  withRepair
    ? 'from_club_id, from_club_name, to_club_id, to_club_name, swap_with, swap_with_name, price'
    : `from_club_id, null::text as from_club_name, to_club_id, null::text as to_club_name,
       swap_with, null::text as swap_with_name, price`

;(async () => {
  say('THE HISTORY REPAIR, PROVED. PostgreSQL in this process; nothing touches Supabase.')

  for (const withRepair of [false, true]) {
    rule(withRepair ? 'WITH the repair' : 'AS THE GAME IS TODAY')
    const db = await build(withRepair)
    const q = async <T = Record<string, unknown>>(s: string) => (await db.query(s)).rows as T[]

    // a cash move from Opefc, and a swap, both through the real complete_offer
    await db.exec(`insert into offers (id, player_id, from_club_id, to_club_id, fee, status)
                   values ('${OFFER}', '${DIALLO}', '${NEW}', '${OPE}', 80000, 'pending');`)
    await db.query(`select complete_offer('${OFFER}'::uuid)`)

    const SWAPPED = pid(33)
    await db.exec(`insert into offers (id, player_id, swap_player_id, from_club_id, to_club_id, fee, status)
                   values ('${SWAP_OFFER}', '${SWAPPED}', '${KEITA}', '${NEW}', '${OPE}', 0, 'pending');`)
    await db.query(`select complete_offer('${SWAP_OFFER}'::uuid)`)

    const before = await q<Record<string, string | null>>(
      `select ${cols(withRepair)} from transfers where player_id = '${DIALLO}'`)
    say(`   J. Diallo's row, fresh: from_club_name = ${before[0].from_club_name ?? 'NULL'}`)

    // ---- the rollover drops the computer club -------------------------
    await db.exec(`delete from clubs where id = '${OPE}';`)
    const after = await q<{ from_club_id: string | null; from_club_name: string | null; price: number
      swap_with: string | null; swap_with_name: string | null }>(
      `select ${cols(withRepair)} from transfers where player_id = '${DIALLO}'`)
    const line = careerLine(after[0])
    say(`   after Opefc is deleted  -> "${line}"`)

    if (withRepair) {
      ok('the club is still named', line.includes('Opefc'), line)
      ok('and it says the club is gone', line.includes('since dissolved'), line)
      ok('the fee survives', line.includes('80,000'), line)
    } else {
      ok('TODAY it reads as a free-agent signing', line === 'Signed from the free-agent pool', line)
    }

    // ---- and a swap partner is deleted with his club -------------------
    const swapRow = await q<{ swap_with: string | null; swap_with_name: string | null
      from_club_id: string | null; from_club_name: string | null; price: number }>(
      `select ${cols(withRepair)} from transfers where player_id = '${SWAPPED}'`)
    const swapLine = careerLine(swapRow[0])
    say(`   the swapped man's row   -> "${swapLine}"`)
    if (withRepair) {
      ok('the partner is still named after his club took him', swapLine.includes('B. Keita'), swapLine)
    } else {
      ok('TODAY the partner is lost', !swapLine.includes('B. Keita'), swapLine)
    }

    await db.close()
  }

  // ------------------------------------------------------------------ 3
  rule('A RETURNING PLAYER, WHERE THE OPPONENT STILL EXISTS')
  {
    const db = await build(true)
    const q = async <T = Record<string, unknown>>(s: string) => (await db.query(s)).rows as T[]
    await db.exec(`insert into offers (id, player_id, from_club_id, to_club_id, fee, status)
                   values ('${OFFER}', '${DIALLO}', '${NEW}', '${OPE}', 80000, 'pending');`)
    await db.query(`select complete_offer('${OFFER}'::uuid)`)

    // Opefc survives, but is handed to a new manager and RENAMED -- which
    // claimClub + club-setup really do to the same club id.
    await db.exec(`update clubs set name = 'Shot in' where id = '${OPE}';`)

    const row = (await q<{ from_club_id: string | null; from_club_name: string | null }>(
      `select from_club_id, from_club_name from transfers where player_id = '${DIALLO}'`))[0]
    say(`   the row says he left "${row.from_club_name}"; that club is now called "Shot in"`)

    const opponentId = OPE
    const byName = row.from_club_name === 'Shot in'
    const byId = row.from_club_id === opponentId
    ok('matching on the stored NAME would miss the reunion', !byName)
    ok('matching on the club ID finds it', byId)
    say('   -> so the id stays the key, and the name is only how a dead club is described')

    // and where nothing was renamed, both agree
    await db.exec(`update clubs set name = 'Opefc' where id = '${OPE}';`)
    const same = (await q<{ from_club_id: string | null; from_club_name: string | null }>(
      `select from_club_id, from_club_name from transfers where player_id = '${DIALLO}'`))[0]
    ok('with no rename, id and name agree',
      same.from_club_id === opponentId && same.from_club_name === 'Opefc')
    await db.close()
  }

  // ------------------------------------------------------------------ 4
  rule('THE BACKFILL, ON ROWS WRITTEN BEFORE THE TRIGGER EXISTED')
  {
    const db = await build(false)          // today's table, no names, no trigger
    await db.exec(`insert into offers (id, player_id, from_club_id, to_club_id, fee, status)
                   values ('${OFFER}', '${DIALLO}', '${NEW}', '${OPE}', 80000, 'pending');`)
    await db.query(`select complete_offer('${OFFER}'::uuid)`)

    await db.exec(REPAIR)                  // columns + trigger arrive later
    const empty = (await db.query(
      `select count(*)::int c from transfers where from_club_id is not null and from_club_name is null`)).rows as { c: number }[]
    ok('the old rows start with no name', empty[0].c > 0, String(empty[0].c))

    await db.exec(BACKFILL)
    const filled = (await db.query(
      `select count(*)::int c from transfers where from_club_id is not null and from_club_name is null`)).rows as { c: number }[]
    ok('the backfill names every one of them', filled[0].c === 0, String(filled[0].c))

    await db.exec(`delete from clubs where id = '${OPE}';`)
    const r = (await db.query(
      `select from_club_id, from_club_name, price, swap_with, swap_with_name from transfers where player_id = '${DIALLO}'`)).rows as never[]
    const line = careerLine(r[0])
    ok('and the backfilled row survives the deletion', line.includes('Opefc (since dissolved)'), line)
    await db.close()
  }

  say('')
  say(fail === 0 ? 'Every check passed.' : `${fail} check(s) failed.`)
  process.exit(fail === 0 ? 0 : 1)
})()
