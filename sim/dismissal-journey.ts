/**
 * Tactix FM — sent off, and nobody at the keyboard.
 *
 *   npx --yes tsx sim/dismissal-journey.ts
 *
 * PostgreSQL 18.6 in this process (PGlite). No database is contacted: not
 * production, not the bench.
 *
 * EXACTLY WHICH DEFINITIONS THIS TESTS, and what that is worth.
 *
 * Three bodies, all read out of 091_a_ban_a_manager_cannot_route_around.sql:
 *
 *   apply_match_discipline(uuid)   imposes and serves
 *   cover_suspensions(uuid)        takes him out and sends somebody on
 *   apply_due_discipline(integer)  the scheduler's pass
 *
 * 095 changed set_lineup, make_sub, set_sub_queue and flush_sub_queue, and
 * states in terms that these three are unchanged by it -- so 091 is the
 * latest text in this repository for all three.
 *
 * AN OLDER MIGRATION IS NOT PROOF OF WHAT IS DEPLOYED. What supports the
 * claim is the 11 November 2026 function audit, which compared production's
 * whole inventory against the repository: of 81 functions present on both
 * sides, 78 were equivalent and 3 were materially different -- apply_rollover,
 * cover_injuries and announce_change. None of the three tested here is among
 * them, and none is among the 6 that exist only in production.
 *
 * That audit is a WEEK OLD and predates 095. To settle it on the day, read
 * the three definitions from production, read-only:
 *
 *   select p.proname, md5(pg_get_functiondef(p.oid)) as fingerprint,
 *          pg_get_functiondef(p.oid) as definition
 *     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 *    where n.nspname = 'public'
 *      and p.proname in ('apply_match_discipline', 'cover_suspensions',
 *                        'apply_due_discipline');
 *
 * If any comes back different from 091's text, this harness should be run
 * again against what came back before the journey below is relied upon.
 *
 * THE JOURNEY, which is the one that happened on 18 November:
 *
 *   a man is sent off           straight red, so three matches
 *   full time                   the ban is imposed
 *   THE MANAGER DOES NOTHING    no new eleven, no substitute picked
 *   the next league match       he must not play, and somebody must
 *   and the two after it        the ban is served, one match at a time
 *
 * WHAT IS A STUB. Nothing that decides any of this. `commentary` is written
 * as the engine writes it, the clubs and players are ordinary rows, and the
 * three functions are the real ones.
 */

import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const HERE = join(import.meta.dirname ?? __dirname, '..')
const migration = (f: string) => readFileSync(join(HERE, 'supabase', 'migrations', f), 'utf8')

function fn(text: string, name: string): string {
  const start = text.toLowerCase().indexOf(`create or replace function public.${name}`)
  if (start < 0) throw new Error(`no ${name}`)
  const open = text.indexOf('$fn$', start)
  const close = text.indexOf('$fn$', open + 4)
  return text.slice(start, close + 4) + ';'
}

const CLUB = '11111111-1111-4111-8111-111111111111'
const FOE = '22222222-2222-4222-8222-222222222222'
const LEAGUE = '33333333-3333-4333-8333-333333333333'
const SEASON = '44444444-4444-4444-8444-444444444444'
const SENT = '55555555-5555-4555-8555-555555555555'   // the man who walks
const COVER = '66666666-6666-4666-8666-666666666666'  // the fit left back on the bench
const BANNED_SUB = '77777777-7777-4777-8777-777777777777' // a substitute already suspended
const pid = (n: number) => `000000${String(n).padStart(2, '0')}-0000-4000-8000-000000000000`.slice(-36)

const SCHEMA = `
create role anon; create role authenticated; create role service_role;

create table clubs (id uuid primary key, name text, claimed_by uuid, league_tier text);
create table seasons (id uuid primary key, is_active boolean default true,
  discipline_cleared_at timestamptz);
create table players (
  id uuid primary key, name text, club_id uuid, position text, squad_role text,
  overall_rating integer default 70, freshness integer default 100,
  injured_for integer default 0, pitch_slot integer,
  yellows_season integer default 0, ban_matches integer default 0,
  ban_since timestamptz, ban_reason text, bans jsonb default '[]'::jsonb);
create table matches (
  id uuid primary key, league_id uuid, season_id uuid, match_date timestamptz,
  home_club_id uuid, away_club_id uuid, status text, is_friendly boolean default false,
  forfeit text, started_at timestamptz, full_time_at timestamptz,
  discipline_applied boolean not null default false, commentary jsonb default '[]'::jsonb);
`

/** the eleven, the bench and the reserves of a club that is not being watched */
function squad(): string {
  const xi: [string, string, string][] = [
    [pid(1), 'GK1', 'GK'], [pid(2), 'CB1', 'CB'], [pid(3), 'CB2', 'CB'],
    [SENT, 'G. Afolabi', 'LB'], [pid(5), 'RB1', 'RB'], [pid(6), 'CDM1', 'CDM'],
    [pid(7), 'CM1', 'CM'], [pid(8), 'CAM1', 'CAM'], [pid(9), 'LM1', 'LM'],
    [pid(10), 'ST1', 'ST'], [pid(11), 'ST2', 'ST'],
  ]
  const bench: [string, string, string, number][] = [
    [COVER, 'T. Diallo', 'LB', 82],
    [pid(13), 'GK2', 'GK', 70],
    [pid(14), 'CM2', 'CM', 74],
    [BANNED_SUB, 'A. Banned', 'CB', 90],
  ]
  const rows = [
    ...xi.map(([id, name, pos], i) => `('${id}', '${name}', '${CLUB}', '${pos}', 'Starting XI', ${80 - i}, ${i})`),
    ...bench.map(([id, name, pos, r]) => `('${id}', '${name}', '${CLUB}', '${pos}', 'Bench', ${r}, null)`),
    `('${pid(20)}', 'RES1', '${CLUB}', 'LB', 'Reserve', 60, null)`,
  ]
  return `insert into players (id, name, club_id, position, squad_role, overall_rating, pitch_slot)
          values ${rows.join(',\n')};`
}

const SEED = `
delete from players; delete from matches; delete from clubs; delete from seasons;
insert into clubs (id, name, claimed_by, league_tier) values
  ('${CLUB}', 'Da Newbreed FC', '99999999-9999-4999-8999-999999999999', 'Elite'),
  ('${FOE}', 'Ibadan Eagles', null, 'Elite');
insert into seasons (id, is_active) values ('${SEASON}', true);
${squad()}
-- A SUBSTITUTE WHO IS HIMSELF SUSPENDED, to prove he cannot be the cover.
-- Two matches, not one: the dismissal match below serves a match of every
-- ban earned before it, so a one-match ban would be spent by the time the
-- cover runs -- which is correct, and was this harness's own mistake first
-- time round.
update players set ban_matches = 2, ban_reason = 'second-yellow',
       ban_since = '2026-11-17T09:00:00Z' where id = '${BANNED_SUB}';
`

/** a completed league match whose commentary carries the cards the engine wrote */
const played = (id: string, when: string, cards: string, friendly = false) => `
insert into matches (id, league_id, season_id, match_date, home_club_id, away_club_id,
                     status, is_friendly, started_at, full_time_at, commentary)
values ('${id}', ${friendly ? 'null' : `'${LEAGUE}'`}, '${SEASON}', '${when}',
        '${CLUB}', '${FOE}', 'completed', ${friendly}, '${when}', '${when}',
        '${cards}'::jsonb);
`

/** exactly what the engine writes for a straight red now: no yellow with it */
const STRAIGHT_RED = JSON.stringify([
  { minute: 29, type: 'foul', team: 'home', player: 'G. Afolabi' },
  { minute: 29, type: 'red_card', team: 'home', player: 'G. Afolabi', playerId: SENT, redKind: 'straight' },
])

let fail = 0
const checks: string[] = []
const ok = (name: string, cond: boolean, got = '') => {
  checks.push(`    ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  — ' + got}`)
  if (!cond) fail++
}
const title = (s: string) => checks.push('', `  ${s}`)
const note = (s: string) => checks.push(`      ${s}`)

;(async () => {
  const db = await PGlite.create()
  await db.exec(SCHEMA)
  const m091 = migration('091_a_ban_a_manager_cannot_route_around.sql')
  await db.exec(fn(m091, 'apply_match_discipline'))
  await db.exec(fn(m091, 'cover_suspensions'))
  await db.exec(fn(m091, 'apply_due_discipline'))

  const q = async <T = Record<string, unknown>>(sql: string) => (await db.query(sql)).rows as T[]
  const one = async <T = Record<string, unknown>>(sql: string) => (await q<T>(sql))[0]
  const man = async (id: string) => await one<{
    name: string; squad_role: string; ban_matches: number; ban_reason: string | null; yellows_season: number
  }>(`select name, squad_role, ban_matches, ban_reason, yellows_season from players where id = '${id}'`)
  const xi = async () => (await q<{ name: string }>(
    `select name from players where club_id = '${CLUB}' and squad_role = 'Starting XI' order by name`))
    .map((r) => r.name)

  await db.exec(SEED)

  // ----------------------------------------------------- 1. the dismissal
  title('he is sent off, and at full time the ban is imposed')
  await db.exec(played('aaaa1111-0000-4000-8000-000000000001', '2026-11-18T09:00:00Z', STRAIGHT_RED))
  await db.query(`select apply_match_discipline('aaaa1111-0000-4000-8000-000000000001'::uuid)`)
  {
    const p = await man(SENT)
    ok('three matches', Number(p.ban_matches) === 3, String(p.ban_matches))
    ok('for a straight red', p.ban_reason === 'straight-red', String(p.ban_reason))
    ok('and no yellow was counted against his season',
      Number(p.yellows_season) === 0, String(p.yellows_season))
    note('the engine no longer writes a yellow for the offence that dismissed him,')
    note('so there is none here to count.')
  }

  // ------------------------------------- 2. nobody touches the squad screen
  title('the manager does nothing at all')
  ok('he is still in the saved eleven', (await man(SENT)).squad_role === 'Starting XI')
  note('a league ban does not empty his place: 095 keeps the refusal at the')
  note('fixture, because he may still play a friendly.')

  // --------------------------------------------- 3. the next league match
  title('the next league match covers him without being asked')
  const covered = await one<{ out: string }>(
    `select cover_suspensions('${CLUB}'::uuid)::text as out`)
  {
    const after = await man(SENT)
    const sheet = await xi()
    ok('he is out of the eleven', after.squad_role !== 'Starting XI', after.squad_role)
    ok('and not on the bench either', after.squad_role === 'Reserve', after.squad_role)
    ok('eleven men still take the field', sheet.length === 11, `${sheet.length}`)
    ok('the fit left back came in', sheet.includes('T. Diallo'), sheet.join(', '))
    ok('the suspended substitute did not', !sheet.includes('A. Banned'), sheet.join(', '))
    ok('the suspended substitute was taken off the bench',
      (await man(BANNED_SUB)).squad_role === 'Reserve', (await man(BANNED_SUB)).squad_role)
    note(String(covered.out).slice(0, 160))
  }

  // ------------------------------------------- 4. and the ban is served
  title('the ban is served one qualifying match at a time')
  await db.exec(played('aaaa1111-0000-4000-8000-000000000002', '2026-11-18T11:00:00Z', '[]'))
  await db.query(`select apply_match_discipline('aaaa1111-0000-4000-8000-000000000002'::uuid)`)
  ok('two to go', Number((await man(SENT)).ban_matches) === 2, String((await man(SENT)).ban_matches))

  await db.exec(played('aaaa1111-0000-4000-8000-000000000003', '2026-11-18T13:00:00Z', '[]', true))
  await db.query(`select apply_match_discipline('aaaa1111-0000-4000-8000-000000000003'::uuid)`)
  ok('a friendly serves nothing', Number((await man(SENT)).ban_matches) === 2,
    String((await man(SENT)).ban_matches))

  await db.exec(played('aaaa1111-0000-4000-8000-000000000004', '2026-11-18T15:00:00Z', '[]'))
  await db.query(`select apply_match_discipline('aaaa1111-0000-4000-8000-000000000004'::uuid)`)
  ok('one to go', Number((await man(SENT)).ban_matches) === 1, String((await man(SENT)).ban_matches))

  await db.exec(played('aaaa1111-0000-4000-8000-000000000005', '2026-11-18T17:00:00Z', '[]'))
  await db.query(`select apply_match_discipline('aaaa1111-0000-4000-8000-000000000005'::uuid)`)
  {
    const p = await man(SENT)
    ok('served', Number(p.ban_matches) === 0, String(p.ban_matches))
    ok('and the reason goes with the last match of it', p.ban_reason === null, String(p.ban_reason))
  }

  // ---------------------------------------- 5. and he is pickable again
  title('once it is served, nothing keeps him out')
  await db.exec(`update players set squad_role = 'Bench' where id = '${SENT}';`)
  await db.query(`select cover_suspensions('${CLUB}'::uuid)`)
  ok('the cover leaves him alone now', (await man(SENT)).squad_role === 'Bench',
    (await man(SENT)).squad_role)

  // ------------------------------- 6. the match he was dismissed in is not re-served
  title('a retry cannot serve the same match twice')
  await db.query(`select apply_match_discipline('aaaa1111-0000-4000-8000-000000000002'::uuid)`)
  ok('still served, not double-served', Number((await man(SENT)).ban_matches) === 0,
    String((await man(SENT)).ban_matches))

  await db.close()
  console.log('SENT OFF, AND NOBODY AT THE KEYBOARD — PostgreSQL in this process.')
  console.log('No database was contacted.')
  for (const line of checks) console.log(line)
  console.log('')
  console.log(fail === 0 ? 'Every check passed.' : `${fail} check(s) failed.`)
  process.exit(fail === 0 ? 0 : 1)
})()
