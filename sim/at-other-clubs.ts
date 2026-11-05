/**
 * Tactix FM — the whole chain, end to end, for review.
 *
 *   npx --yes tsx sim/at-other-clubs.ts
 *
 * Ola, chat 72: "Include one controlled example proving the complete chain: a
 * player moves between two clubs, then appears in accurate former-club news
 * when those clubs meet. Distinguish pre-match anticipation, starting, coming
 * on as a substitute, and staying on the bench."
 *
 * So this does not describe the chain, it runs it:
 *
 *   1. J. Diallo is at Opefc, in their eleven. Da Newbreed FC bid 80,000 for
 *      him -- the bid the proposed "At other clubs" section would make, using
 *      the offer flow that already exists.
 *   2. Opefc accept. respond_offer and complete_offer -- the REAL function
 *      bodies, read from the migration files -- move him, move the coins, and
 *      write the transfer down.
 *   3. The two clubs are drawn against each other.
 *   4. The news is derived from those rows, four times over: before kickoff,
 *      and then with him starting, coming off the bench, and sitting on it.
 *
 * It runs on PostgreSQL in this process. It opens no connection to Supabase
 * and changes nothing anywhere. Nothing in the proposed section is built --
 * the point of this file is to show that nothing in the chain NEEDS building
 * except the way in.
 */

import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { reunionsIn, beforeTheMatch, afterTheMatch } from '../lib/formerClub'
import { arrivalLine, spells } from '../lib/playerHistory'
import type { Move } from '../lib/playerHistory'

const HERE = join(import.meta.dirname ?? __dirname, '..')
const migration = (f: string) => readFileSync(join(HERE, 'supabase', 'migrations', f), 'utf8')
function fn(text: string, name: string): string {
  const start = text.toLowerCase().indexOf(`create or replace function public.${name}`)
  const open = text.indexOf('$function$', start)
  const close = text.indexOf('$function$', open + 10)
  return text.slice(start, close + 10) + ';'
}

const NEW = '11111111-1111-4111-8111-111111111111'   // Da Newbreed FC, the buyer
const OPE = '22222222-2222-4222-8222-222222222222'   // Opefc, the seller
const BOSS_N = '33333333-3333-4333-8333-333333333333'
const BOSS_O = '44444444-4444-4444-8444-444444444444'
const SEASON = '55555555-5555-4555-8555-555555555555'
/* the season NUMBER the stories are told in; SEASON above is the row id */
const SEASON_NO = 12
const OFFER = '66666666-6666-4666-8666-666666666666'
const pid = (n: number) => `000000${String(n).padStart(2, '0')}-0000-4000-8000-000000000000`.slice(-36)

const DIALLO = pid(32)        // Opefc's centre-back, in their eleven
const OPE_BENCH_CB = pid(43)  // the man who takes his place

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
  id uuid primary key, player_id uuid, swap_player_id uuid, from_club_id uuid, to_club_id uuid,
  fee integer, counter_fee integer, rounds integer not null default 0, status text, message text,
  expires_at timestamptz not null default now() + interval '24 hours', decided_at timestamptz);
create table transfers (
  id uuid primary key default gen_random_uuid(), player_id uuid, from_club_id uuid, to_club_id uuid,
  price integer, transfer_type text, status text, season_id uuid,
  created_at timestamptz default now(), swap_with uuid);
create table test_flags (window_open boolean not null default true);
insert into test_flags default values;
create or replace function public.transfer_window_open() returns boolean
language sql stable as $w$ select window_open from test_flags limit 1 $w$;
create or replace function public.player_price(p_rating integer, p_age integer)
returns integer language sql immutable as $p$ select p_rating * 1000 $p$;
create or replace function public.position_line(p_position text)
returns text language sql immutable as $line$
  select case when p_position = 'GK' then 'GK'
    when p_position in ('CB','LB','RB','LWB','RWB') then 'DEF'
    when p_position in ('CDM','CM','CAM','LM','RM') then 'MID'
    else 'FWD' end
$line$;
`

function squad(club: string, base: number, tag: string) {
  const xi = ['GK', 'CB', 'CB', 'LB', 'RB', 'CM', 'CM', 'CAM', 'LM', 'ST', 'ST']
  const bench: [string, number][] = [['GK', 60], ['CB', 70], ['ST', 90], ['CM', 75], ['RB', 65], ['LM', 64], ['CF', 63]]
  const rows = [
    ...xi.map((pos, i) => `('${pid(base + i)}', '${tag}${i} ${pos}', '${club}', '${pos}', 'Starting XI', ${80 - i})`),
    ...bench.map(([pos, r], i) => `('${pid(base + 11 + i)}', '${tag}S${i} ${pos}', '${club}', '${pos}', 'Bench', ${r})`),
    `('${pid(base + 18)}', '${tag}R0 CB', '${club}', 'CB', 'Reserve', 55)`,
    `('${pid(base + 19)}', '${tag}R1 ST', '${club}', 'ST', 'Reserve', 54)`,
  ]
  return `insert into players (id, name, club_id, position, squad_role, overall_rating) values\n${rows.join(',\n')};`
}

const SEED = `
insert into managers (id, coins) values ('${BOSS_N}', 400000), ('${BOSS_O}', 120000);
insert into clubs (id, name, claimed_by, league_tier) values
  ('${NEW}', 'Da Newbreed FC', '${BOSS_N}', 'Elite'),
  ('${OPE}', 'Opefc', '${BOSS_O}', 'Elite');
insert into seasons (id, is_active) values ('${SEASON}', true);
${squad(NEW, 1, 'N')}
${squad(OPE, 31, 'O')}
update players set name = 'J. Diallo' where id = '${DIALLO}';
update players set name = 'K. Mensah' where id = '${OPE_BENCH_CB}';
`

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }

let fail = 0
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  — ' + got}`)
  if (!cond) fail++
}

;(async () => {
  const db = await PGlite.create()
  await db.exec(SCHEMA)
  await db.exec(fn(migration('069_the_offer_function_forgets_nothing.sql'), 'complete_offer'))
  await db.exec(fn(migration('063_an_offer_you_can_answer.sql'), 'respond_offer'))
  await db.exec(SEED)

  const q = async <T = Record<string, unknown>>(sql: string) => (await db.query(sql)).rows as T[]
  const one = async <T = Record<string, unknown>>(sql: string) => (await q<T>(sql))[0]

  say('THE CHAIN, RUN END TO END. PostgreSQL in this process; nothing touches Supabase.')

  // ---------------------------------------------------------------- 1
  rule('1. BEFORE: J. Diallo belongs to Opefc')
  {
    const p = await one<{ name: string; club: string; squad_role: string; overall_rating: number }>(
      `select p.name, c.name as club, p.squad_role, p.overall_rating
         from players p join clubs c on c.id = p.club_id where p.id = '${DIALLO}'`)
    say(`   ${p.name}, ${p.overall_rating}, ${p.squad_role} at ${p.club}`)
    const rows = await q(`select 1 from transfers where player_id = '${DIALLO}'`)
    say(`   transfer rows: ${rows.length}`)
    say(`   the line a market row would print: "${arrivalLine([], 'Opefc')}"  (nothing, he has never moved)`)
    ok('he is at Opefc, in their eleven', p.club === 'Opefc' && p.squad_role === 'Starting XI')
  }

  // ---------------------------------------------------------------- 2
  rule('2. THE BID, through the offer flow that already exists')
  await db.exec(`insert into offers (id, player_id, from_club_id, to_club_id, fee, status)
                 values ('${OFFER}', '${DIALLO}', '${NEW}', '${OPE}', 80000, 'pending');`)
  say('   Da Newbreed FC bid 80,000 for J. Diallo of Opefc.')
  say('   (This is the only new thing the section needs: a way to find him and press the button.')
  say('    make_offer, respond_offer and complete_offer are untouched.)')

  await db.query(`select respond_offer('${BOSS_O}'::uuid, '${OFFER}'::uuid, 'accept', null)`)
  say('   Opefc accept.')

  {
    const p = await one<{ club: string; squad_role: string }>(
      `select c.name as club, p.squad_role from players p join clubs c on c.id = p.club_id where p.id = '${DIALLO}'`)
    const t = await one<{ price: number; from_club: string; to_club: string; transfer_type: string }>(
      `select t.price, f.name as from_club, g.name as to_club, t.transfer_type
         from transfers t join clubs f on f.id = t.from_club_id join clubs g on g.id = t.to_club_id
        where t.player_id = '${DIALLO}'`)
    const coinsN = await one<{ coins: number }>(`select coins from managers where id = '${BOSS_N}'`)
    const coinsO = await one<{ coins: number }>(`select coins from managers where id = '${BOSS_O}'`)
    const xi = await one<{ c: number }>(`select count(*)::int c from players where club_id = '${OPE}' and squad_role = 'Starting XI'`)
    const up = await one<{ name: string }>(`select name from players where id = '${OPE_BENCH_CB}'`)
    const upRole = await one<{ squad_role: string }>(`select squad_role from players where id = '${OPE_BENCH_CB}'`)

    say('')
    say(`   he is now at ${p.club}, as a ${p.squad_role}`)
    say(`   transfers row: ${t.transfer_type} ${t.from_club} -> ${t.to_club}, ${Number(t.price).toLocaleString('en-GB')}`)
    say(`   coins: Da Newbreed ${coinsN.coins}, Opefc ${coinsO.coins}`)
    say(`   Opefc's eleven: ${xi.c} (${up.name} came up from the bench: ${upRole.squad_role})`)

    ok('he changed clubs', p.club === 'Da Newbreed FC')
    ok('the move is written down, both ends named',
      t.from_club === 'Opefc' && t.to_club === 'Da Newbreed FC' && Number(t.price) === 80000)
    ok('the fee moved once', Number(coinsN.coins) === 320000 && Number(coinsO.coins) === 200000,
      `${coinsN.coins} / ${coinsO.coins}`)
    ok('Opefc are not left with ten', Number(xi.c) === 11, String(xi.c))
  }

  // ---------------------------------------------------------------- 3
  rule('3. HIS CAREER, as the player panel would show it')
  const moves: Move[] = (await q<{ at: string; kind: string; from_club: string | null; to_club: string | null; price: number }>(
    `select t.created_at as at, t.transfer_type as kind, f.name as from_club, g.name as to_club, t.price
       from transfers t left join clubs f on f.id = t.from_club_id left join clubs g on g.id = t.to_club_id
      where t.player_id = '${DIALLO}' order by t.created_at`))
    .map((r) => ({ at: new Date(r.at).toISOString(), kind: r.kind, fromClub: r.from_club, toClub: r.to_club, fee: Number(r.price), swapWith: null }))

  say(`   market line : "${arrivalLine(moves, 'Da Newbreed FC')}"`)
  for (const s of spells(moves, 'Da Newbreed FC')) {
    say(`   spell       : ${s.club}${s.current ? ' (current)' : ''}${s.how ? ' — ' + s.how : ''}`)
  }
  ok('the career names the club he came from',
    spells(moves, 'Da Newbreed FC').some((s) => s.club === 'Opefc'))

  // ---------------------------------------------------------------- 4
  rule('4. THE DRAW: Da Newbreed FC v Opefc')
  const sides = [{ id: NEW, name: 'Da Newbreed FC' }, { id: OPE, name: 'Opefc' }]
  const squadOf = (await q<{ id: string; name: string; club_id: string; overall_rating: number }>(
    `select id, name, club_id, overall_rating from players where club_id in ('${NEW}', '${OPE}')`))
    .map((p) => ({ id: p.id, name: p.name, clubId: p.club_id, rating: Number(p.overall_rating) }))
  const resolved = moves.map((m) => ({
    playerId: DIALLO, fromClub: m.fromClub, toClub: m.toClub, fee: m.fee, at: m.at,
  }))
  const reunions = reunionsIn(squadOf, resolved, sides)
  say(`   men with a past at the other club: ${reunions.length}`)
  for (const r of reunions) say(`     ${r.playerName}: left ${r.formerClub} for ${r.fee.toLocaleString('en-GB')}`)
  ok('the game spots him', reunions.length === 1 && reunions[0].playerName === 'J. Diallo')

  // a week later, so the wording is settled
  const NOW = new Date(new Date(moves[0].at).getTime() + 4 * 86400000)

  // ---------------------------------------------------------------- 5
  rule('5. THE FOUR STATES')
  const other = squadOf.filter((p) => p.id !== DIALLO).map((p) => p.name)

  say('')
  say('   (a) BEFORE KICKOFF — nobody has played, so nothing is claimed')
  const before = beforeTheMatch(reunions, SEASON_NO)
  say(`       "${before}"`)
  ok('it says could, not will', Boolean(before?.includes('could')) && !/ will /.test(String(before)))

  const after = (played: { startedIds?: string[]; cameOnNames?: string[]; scorerNames?: string[]; namesOnThePitch?: string[] }) =>
    afterTheMatch(reunions, {
      startedIds: played.startedIds ?? [],
      cameOnNames: played.cameOnNames ?? [],
      scorerNames: played.scorerNames ?? [],
      namesOnThePitch: played.namesOnThePitch ?? [],
    }, SEASON_NO)

  say('')
  say('   (b) HE STARTED — from the eleven recorded at kickoff, by id')
  const started = after({ startedIds: [DIALLO], namesOnThePitch: ['J. Diallo', ...other.slice(0, 10)] })
  started.forEach((l) => say(`       "${l}"`))
  ok('one line, and it says started', started.length === 1 && started[0].includes('started'))

  say('')
  say('   (c) HE CAME OFF THE BENCH — from a substitution event')
  const sub = after({ startedIds: other.slice(0, 11).map(() => 'someone'), cameOnNames: ['J. Diallo'], namesOnThePitch: ['J. Diallo'] })
  sub.forEach((l) => say(`       "${l}"`))
  ok('it says he came on, not that he started',
    sub.length === 1 && sub[0].includes('came off the bench') && !sub[0].includes('started'))

  say('')
  say('   (d) HE STAYED ON THE BENCH — named among the substitutes, never used')
  const benched = after({ startedIds: ['someone-else'], namesOnThePitch: other.slice(0, 11) })
  say(benched.length === 0 ? '       (nothing is written)' : benched.map((l) => `       "${l}"`).join('\n'))
  ok('NOTHING is written', benched.length === 0, benched.join(' | '))

  say('')
  say('   and (e) HE SCORED — the one that needs the name to belong to one man')
  const scored = after({ startedIds: [DIALLO], scorerNames: ['J. Diallo'], namesOnThePitch: ['J. Diallo', ...other.slice(0, 10)] })
  scored.forEach((l) => say(`       "${l}"`))
  ok('the goal is the story', scored.length === 1 && scored[0].includes('scored'))

  const twoOfHim = after({
    startedIds: [DIALLO], scorerNames: ['J. Diallo'],
    namesOnThePitch: ['J. Diallo', 'J. Diallo', ...other.slice(0, 9)],
  })
  say(`       with two men of that name on the pitch: "${twoOfHim[0]}"`)
  ok('then the goal is pinned on neither', twoOfHim[0].includes('started') && !twoOfHim[0].includes('scored'))

  await db.close()
  say('')
  say(fail === 0 ? 'Every link in the chain holds.' : `${fail} check(s) failed.`)
  process.exit(fail === 0 ? 0 : 1)
})()
