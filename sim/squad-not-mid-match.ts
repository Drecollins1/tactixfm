/**
 * Tactix FM — a squad is not replaced under a match that is being played.
 *
 *   npx --yes tsx sim/squad-not-mid-match.ts
 *
 * The real replace_squad bodies, on PostgreSQL in this process. No Supabase
 * connection is opened.
 *
 * Both versions are loaded. 003 is what production has had since September
 * and it is what let FMT's twenty-five players be deleted four minutes into
 * a fixture; 084 refuses. Every case is run against both, and the report
 * fails if 003 turns out to get them all right -- that would mean this file
 * is testing something other than the bug.
 */

import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildNewSquad } from '../lib/newSquad'

const HERE = join(import.meta.dirname ?? __dirname, '..')

function fn(file: string, name: string): string {
  const text = readFileSync(join(HERE, 'supabase', 'migrations', file), 'utf8')
  const start = text.toLowerCase().indexOf(`create or replace function public.${name}`)
  if (start < 0) throw new Error(`${name} not found in ${file}`)
  const open = text.indexOf('as $', start)
  const tag = text.slice(open + 3, text.indexOf('$', open + 4) + 1)
  const close = text.indexOf(tag, open + 3 + tag.length)
  return text.slice(start, close + tag.length) + ';'
}

const OLD = fn('003_replace_squad.sql', 'replace_squad')
const NEW = fn('084_a_squad_is_not_replaced_mid_match.sql', 'replace_squad')

const CLUB = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const MATCH = '55555555-5555-4555-8555-555555555555'

const SCHEMA = `
create table clubs (
  id uuid primary key, name text, claimed_by uuid,
  league_tier text, squad_selected_at timestamptz, setup_completed_at timestamptz);
create table players (
  id uuid primary key default gen_random_uuid(), club_id uuid, name text, age integer,
  position text, overall_rating integer, potential_rating integer,
  pace integer, shooting integer, passing integer, dribbling integer, defending integer,
  physical integer, finishing integer, crossing integer, tackling integer, composure integer,
  decisions integer, leadership integer, work_rate integer, positioning integer, agility integer,
  stamina integer, strength integer, jumping integer,
  is_youth_player boolean default false, squad_role text default 'Reserve');
create table matches (
  id uuid primary key, status text, home_club_id uuid, away_club_id uuid);
`

/** the squad already at the club -- the one that would be deleted */
const existing = (n: number) => Array.from({ length: n }, (_, i) =>
  `insert into players (club_id, name, position, squad_role, overall_rating)
     values ('${CLUB}', 'OLD ${i}', '${i === 0 ? 'GK' : 'CM'}',
             '${i < 11 ? 'Starting XI' : i < 18 ? 'Bench' : 'Reserve'}', ${70 - i});`).join('\n')

/** what the server sends: twenty-five complete players */
const newSquad = (n = 25) => Array.from({ length: n }, (_, i) => ({
  name: `NEW ${i}`, age: 24, position: i === 0 ? 'GK' : i === 11 ? 'GK' : 'CM',
  overall_rating: 60, potential_rating: 70,
  squad_role: i < 11 ? 'Starting XI' : i < 18 ? 'Bench' : 'Reserve',
}))

let failures = 0
const ok = (name: string, pass: boolean, got = '') => {
  console.log('      ' + (pass ? 'PASS' : 'FAIL') + '  ' + name + (pass ? '' : '   -- ' + got))
  if (!pass) failures++
}

async function fresh(version: string, matchStatus: string | null) {
  const db = new PGlite()
  await db.exec(SCHEMA)
  await db.exec(`
    insert into clubs (id, name, claimed_by, league_tier) values
      ('${CLUB}', 'New FC', '33333333-3333-4333-8333-333333333333', 'Bronze'),
      ('${OTHER}', 'Other FC', null, 'Bronze');
    ${existing(25)}
    ${matchStatus ? `insert into matches (id, status, home_club_id, away_club_id)
                     values ('${MATCH}', '${matchStatus}', '${CLUB}', '${OTHER}');` : ''}
  `)
  await db.exec(version)
  return db
}

const state = async (db: PGlite) => {
  const p = await db.query<{ n: number; newones: number }>(
    `select count(*)::int as n,
            count(*) filter (where name like 'NEW %')::int as newones
       from players where club_id = '${CLUB}'`)
  const c = await db.query<{ stamped: boolean }>(
    `select squad_selected_at is not null as stamped from clubs where id = '${CLUB}'`)
  return { ...p.rows[0], stamped: c.rows[0].stamped }
}

const call = async (db: PGlite, players = newSquad()) => {
  try {
    const r = await db.query<{ replace_squad: number }>(
      'select replace_squad($1, $2::jsonb) as replace_squad', [CLUB, JSON.stringify(players)])
    return { inserted: Number(r.rows[0].replace_squad), error: null as string | null }
  } catch (err) {
    return { inserted: -1, error: err instanceof Error ? err.message : String(err) }
  }
}

interface Case {
  name: string
  match: string | null
  run: (db: PGlite) => Promise<void>
}

const CASES: Case[] = [
  {
    name: '1. no match in play: the squad is given',
    match: null,
    run: async (db) => {
      const r = await call(db)
      const s = await state(db)
      ok('it saved twenty-five', r.inserted === 25, r.error ?? String(r.inserted))
      ok('they are the new men', s.newones === 25 && s.n === 25, JSON.stringify(s))
      ok('and the one-time slot is claimed', s.stamped === true, JSON.stringify(s))
    },
  },
  {
    name: '2. THE ONE THAT HAPPENED: a match is live',
    match: 'live',
    run: async (db) => {
      const r = await call(db)
      const s = await state(db)
      ok('it refused with MATCH_IN_PLAY', String(r.error).includes('MATCH_IN_PLAY'), String(r.error))
      ok('the men on the pitch are untouched', s.n === 25 && s.newones === 0, JSON.stringify(s))
      ok('and the slot is NOT claimed, so he can still be given one later',
        s.stamped === false, JSON.stringify(s))
    },
  },
  {
    name: '3. the older in_progress status counts too',
    match: 'in_progress',
    run: async (db) => {
      const r = await call(db)
      ok('it refused', String(r.error).includes('MATCH_IN_PLAY'), String(r.error))
      ok('nobody was deleted', (await state(db)).n === 25)
    },
  },
  {
    name: '4. once the match is over, the squad lands',
    match: 'live',
    run: async (db) => {
      const first = await call(db)
      ok('refused while live', String(first.error).includes('MATCH_IN_PLAY'), String(first.error))
      await db.exec(`update matches set status = 'completed' where id = '${MATCH}';`)
      const second = await call(db)
      const s = await state(db)
      ok('and is given at full time', second.inserted === 25, second.error ?? String(second.inserted))
      ok('exactly twenty-five of them', s.n === 25 && s.newones === 25, JSON.stringify(s))
    },
  },
  {
    name: '5. a retry does not give him a second squad',
    match: null,
    run: async (db) => {
      await call(db)
      const again = await call(db)
      const s = await state(db)
      ok('the second attempt is refused', String(again.error).includes('ALREADY_SELECTED'), String(again.error))
      ok('and he still has twenty-five, not fifty', s.n === 25, JSON.stringify(s))
    },
  },
  {
    name: '6. a short squad is refused before anything is written',
    match: null,
    run: async (db) => {
      const r = await call(db, newSquad(24))
      const s = await state(db)
      ok('it refused', String(r.error).includes('BAD_SQUAD'), String(r.error))
      ok('the old squad is still there', s.n === 25 && s.newones === 0, JSON.stringify(s))
      ok('and nothing was claimed', s.stamped === false, JSON.stringify(s))
    },
  },
  {
    /**
     * THE JOIN BETWEEN THE TWO HALVES. Everything above sends a hand-written
     * payload, which proves the function and not the thing that calls it.
     * This sends what buildNewSquad actually produces, so the columns, the
     * roles and the attribute names are checked against the real insert
     * rather than against my idea of it.
     */
    name: '8. the squad the game really builds goes in whole',
    match: null,
    run: async (db) => {
      const real = buildNewSquad('Bronze', '4-2-3-1')
      const r = await call(db, real as unknown as ReturnType<typeof newSquad>)
      ok('it saved twenty-five', r.inserted === 25, r.error ?? String(r.inserted))
      const roles = await db.query<{ squad_role: string; n: number }>(
        `select squad_role, count(*)::int as n from players
          where club_id = '${CLUB}' group by 1 order by 1`)
      const got = Object.fromEntries(roles.rows.map((x) => [x.squad_role, Number(x.n)]))
      ok('eleven, seven and seven survived the round trip',
        got['Starting XI'] === 11 && got['Bench'] === 7 && got['Reserve'] === 7, JSON.stringify(got))
      const gk = await db.query<{ n: number }>(
        `select count(*)::int as n from players
          where club_id = '${CLUB}' and squad_role = 'Starting XI' and position = 'GK'`)
      ok('exactly one keeper is in the eleven', Number(gk.rows[0].n) === 1, JSON.stringify(gk.rows[0]))
      const benchGk = await db.query<{ n: number }>(
        `select count(*)::int as n from players
          where club_id = '${CLUB}' and squad_role = 'Bench' and position = 'GK'`)
      ok('and a keeper is on the bench', Number(benchGk.rows[0].n) >= 1, JSON.stringify(benchGk.rows[0]))
      const blank = await db.query<{ n: number }>(
        `select count(*)::int as n from players
          where club_id = '${CLUB}' and (name is null or overall_rating is null or position is null)`)
      ok('nobody arrived with a missing name, rating or position',
        Number(blank.rows[0].n) === 0, JSON.stringify(blank.rows[0]))
      const shape = await db.query<{ n: number }>(
        `select count(*)::int as n from players
          where club_id = '${CLUB}' and squad_role = 'Starting XI'
            and position in ('CB','LB','RB','LWB','RWB')`)
      ok('4-2-3-1 put four defenders in the side', Number(shape.rows[0].n) === 4,
        JSON.stringify(shape.rows[0]))
    },
  },
  {
    name: '9. a match of some OTHER club does not block him',
    match: null,
    run: async (db) => {
      await db.exec(`insert into matches (id, status, home_club_id, away_club_id)
                     values ('66666666-6666-4666-8666-666666666666', 'live',
                             '${OTHER}', '77777777-7777-4777-8777-777777777777');`)
      const r = await call(db)
      ok('his squad is given', r.inserted === 25, r.error ?? String(r.inserted))
    },
  },
]

void (async () => {
  console.log('replace_squad, both versions, on PostgreSQL in this process')

  console.log('\n================ 084, the fix ================')
  for (const c of CASES) {
    console.log('\n   ' + c.name)
    const db = await fresh(NEW, c.match)
    await c.run(db)
    await db.close()
  }

  console.log('\n================ 003, as production has it ================')
  let caught = 0
  for (const c of CASES) {
    const db = await fresh(OLD, c.match)
    const r = await call(db)
    const s = await state(db)
    const verdict = c.match
      ? (s.newones === 25 ? 'DELETED THE SIDE MID-MATCH' : 'refused (' + String(r.error).slice(0, 24) + ')')
      : (r.inserted === 25 ? 'gave the squad, as it should' : 'refused (' + String(r.error).slice(0, 24) + ')')
    console.log('   ' + c.name.slice(0, 50).padEnd(52) + verdict)
    if (verdict.startsWith('DELETED')) caught++
    await db.close()
  }

  console.log('\n   cases where 003 deletes a side that is playing: ' + caught)
  if (caught === 0) {
    console.log('   ^^ then this file is not testing the bug. Treat every PASS above as unproven.')
    failures++
  }

  console.log()
  console.log(failures === 0
    ? 'Every check passed, and the old code fails the cases it should.'
    : failures + ' FAILED.')
  process.exit(failures === 0 ? 0 : 1)
})()
