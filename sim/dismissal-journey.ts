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
 * AN EARLIER VERSION OF THIS FILE TOOK ALL THREE FROM 091 AND SAID SO AS
 * THOUGH IT WERE THE LATEST TEXT. It is not. 095 leaves these three alone,
 * but 092, 093, 094 and 098 do not: the chain for apply_match_discipline is
 *
 *   090 -> 091 -> 092 -> 093 -> 094 -> 098
 *
 * and 098 is also the last word on apply_due_discipline. Testing 091's
 * bodies meant testing a rule that had been replaced four times, and it
 * missed 093 entirely -- which is not a detail: 093 is what stops a ban
 * being served by a match the man actually PLAYED.
 *
 * So, as of main at 1d08f76, the latest text of each:
 *
 *   apply_match_discipline(uuid)   098   imposes and serves  (and see 099)
 *   apply_due_discipline(integer)  098   the scheduler's pass
 *   cover_suspensions(uuid)        091   never replaced since
 *   took_part(jsonb,text,uuid)     093   "was he on the sheet"
 *   ban_summary(jsonb)             092   the list, summed
 *   is_suspended(uuid)             090
 *
 * WHAT THE LATER ONES ADDED, and which this therefore now exercises:
 *   092  a man carries a LIST of sanctions, each with the date earned, and
 *        a qualifying match serves one match of the oldest already earned
 *   093  a ban is served only by a match he MISSED -- took_part reads the
 *        fixture's lineup_before
 *   094  the squad is locked in id order before anything is read
 *   098  the pass does nothing while a boundary exists and the application
 *        has not been confirmed live
 *
 * AND THERE IS A 099, WHICH IS NOT IN THIS REPOSITORY. Release A.1, "a card
 * belongs to the man who played the match", lives on the branch
 * cards-attribution-by-lineup and replaces apply_match_discipline once more:
 * the imposing loop asked whether the carded man's CURRENT club was one of
 * the two that played, so a transfer landing between the whistle and the
 * tick discarded his cards. It asks the team sheet first and KEEPS the club
 * test as an alternative, so it is a strict superset of 098's condition.
 * main goes 098 -> 100, so 099 is not merged; migration 100 is a different
 * repair (started_the_match, apply_match_fatigue) and settles nothing here.
 *
 * The last section of this file runs the same journey against 099's body
 * when that branch is reachable on disk, so the result does not depend on
 * which of the two production turns out to be running.
 *
 * WHAT PRODUCTION EVIDENCE THERE IS, AND WHERE IT STOPS.
 *
 * 089 to 098 ARE APPLIED. The release log on cards-attribution-by-lineup
 * records it in terms, in the commit of 12 November 12:24: "Migrations 089
 * to 098 are APPLIED to production and verified read-only" -- seven columns,
 * the activation table present and empty, the 091 backfill clean. So
 * production's apply_match_discipline was 098's text on that date.
 *
 * 099 WAS WRITTEN THAT EVENING, at 20:25, after that log entry, and nothing
 * on disk recorded it being applied. It is not merged either.
 *
 * SO THE DEFINITIONS WERE READ FROM PRODUCTION, 18 November. Ola ran the
 * query below in the Supabase SQL editor and exported the result; the five
 * rows were parsed from that CSV, each checked against its own fingerprint,
 * and compared body for body with this repository. Every one is byte
 * identical to the text named above:
 *
 *   apply_match_discipline   098   11,627 chars   md5 a1d032ddbc089dea6e3abb63778788b4
 *   apply_due_discipline     098    1,910 chars   md5 b4fce6ab77f3a42339d32328961aa53d
 *   cover_suspensions        091    3,122 chars   md5 1cb040b77f35a5c987bc81fea87a18a4
 *   took_part                093      393 chars   md5 11020a97337fc5d20b40ca637a3b446d
 *   ban_summary              092      510 chars   md5 aa3455eab1682b1d1c9262398cc465c1
 *
 * (Those are md5s of the body between the dollar quotes. The whole
 * pg_get_functiondef text differs from the migration source by about
 * fifteen characters every time -- the header case and the $fn$ tag
 * rendered as $function$ -- which is formatting, not code.)
 *
 * 099 IS NOT DEPLOYED. Production's imposing loop still reads
 *
 *     perform 1 from players
 *      where id = r.pid and club_id in (v_m.home_club_id, v_m.away_club_id);
 *     if not found then continue; end if;
 *
 * which is the current-club test 099 replaces. The asks_the_team_sheet
 * column in that query came back true for apply_match_discipline, but that
 * is 093's lineup_before in the SERVING loop, not 099's in the imposing one
 * -- a reminder that a substring is not a diff.
 *
 * So the journey's main run is against exactly what production runs, and
 * the 099 section at the foot is the variant that is NOT deployed, kept
 * because it is the obvious next release.
 *
 * The 11 November audit was no help here: it compared production against
 * main at 5f67b17, before any of this existed.
 *
 * To settle it on the day, read-only:
 *
 *   select p.proname, md5(pg_get_functiondef(p.oid)) as fingerprint,
 *          pg_get_functiondef(p.oid) as definition
 *     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 *    where n.nspname = 'public'
 *      and p.proname in ('apply_match_discipline', 'cover_suspensions',
 *                        'apply_due_discipline', 'took_part', 'ban_summary');
 *
 * If any comes back different from the text named above, this harness is to
 * be run again against what came back before the journey below is relied on.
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
import { existsSync, readFileSync } from 'node:fs'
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
  discipline_applied boolean not null default false, commentary jsonb default '[]'::jsonb,
  /* 093: who was actually on the sheet, which is what decides whether a
     match served anybody's ban */
  lineup_before jsonb);
/* 098: the release boundary. No row at all means a project that was never
   activated, which is the bench and everything before the release. */
create table discipline_activation (
  id integer primary key default 1, created_at timestamptz default now(),
  app_live_at timestamptz);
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

/**
 * A completed league match, with the cards the engine wrote AND the sheet it
 * was played with.
 *
 * lineup_before is not decoration: 093 serves a ban only for a man who was
 * NOT on it. An earlier version of this harness left it null, and
 * took_part() answers false for a null sheet -- so every match served, and
 * the rule it was meant to prove was never exercised at all.
 */
const played = (
  id: string, when: string, cards: string,
  opts: { friendly?: boolean; played_by?: string[] } = {},
) => {
  const friendly = Boolean(opts.friendly)
  const sheet = JSON.stringify({ home: { xi: opts.played_by ?? [], bench: [] }, away: { xi: [], bench: [] } })
  return `
insert into matches (id, league_id, season_id, match_date, home_club_id, away_club_id,
                     status, is_friendly, started_at, full_time_at, commentary, lineup_before)
values ('${id}', ${friendly ? 'null' : `'${LEAGUE}'`}, '${SEASON}', '${when}',
        '${CLUB}', '${FOE}', 'completed', ${friendly}, '${when}', '${when}',
        '${cards}'::jsonb, '${sheet}'::jsonb);
`
}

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
  const m090 = migration('090_cards_that_follow_a_player.sql')
  const m091 = migration('091_a_ban_a_manager_cannot_route_around.sql')
  const m092 = migration('092_one_ban_at_a_time_in_the_order_they_were_earned.sql')
  const m093 = migration('093_a_ban_is_served_by_a_match_he_missed.sql')
  const m098 = migration('098_until_the_new_app_is_live.sql')
  // the helpers first, each from the migration that last defined it
  await db.exec(fn(m090, 'is_suspended'))
  await db.exec(fn(m092, 'ban_summary'))
  await db.exec(fn(m093, 'took_part'))
  // then the three the journey is about, at the end of their chains
  await db.exec(fn(m098, 'apply_match_discipline'))
  await db.exec(fn(m098, 'apply_due_discipline'))
  await db.exec(fn(m091, 'cover_suspensions'))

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
  await db.exec(played('aaaa1111-0000-4000-8000-000000000001', '2026-11-18T09:00:00Z', STRAIGHT_RED,
    { played_by: [SENT, COVER] }))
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
  await db.exec(played('aaaa1111-0000-4000-8000-000000000002', '2026-11-18T11:00:00Z', '[]',
    { played_by: [COVER] }))
  await db.query(`select apply_match_discipline('aaaa1111-0000-4000-8000-000000000002'::uuid)`)
  ok('two to go', Number((await man(SENT)).ban_matches) === 2, String((await man(SENT)).ban_matches))

  await db.exec(played('aaaa1111-0000-4000-8000-000000000003', '2026-11-18T13:00:00Z', '[]',
    { friendly: true, played_by: [COVER] }))
  await db.query(`select apply_match_discipline('aaaa1111-0000-4000-8000-000000000003'::uuid)`)
  ok('a friendly serves nothing', Number((await man(SENT)).ban_matches) === 2,
    String((await man(SENT)).ban_matches))

  await db.exec(played('aaaa1111-0000-4000-8000-000000000004', '2026-11-18T15:00:00Z', '[]',
    { played_by: [COVER] }))
  await db.query(`select apply_match_discipline('aaaa1111-0000-4000-8000-000000000004'::uuid)`)
  ok('one to go', Number((await man(SENT)).ban_matches) === 1, String((await man(SENT)).ban_matches))

  await db.exec(played('aaaa1111-0000-4000-8000-000000000005', '2026-11-18T17:00:00Z', '[]',
    { played_by: [COVER] }))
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

  // --------------------------- 7. 093: a match he PLAYED serves nothing
  title('a match he was on the sheet for serves none of his ban')
  {
    await db.exec(`update players set ban_matches = 2, ban_reason = 'straight-red',
                     ban_since = '2026-11-18T09:00:00Z' where id = '${SENT}';`)
    await db.exec(played('aaaa1111-0000-4000-8000-000000000006', '2026-11-18T19:00:00Z', '[]',
      { played_by: [SENT, COVER] }))
    await db.query(`select apply_match_discipline('aaaa1111-0000-4000-8000-000000000006'::uuid)`)
    ok('still two to go, because he played it', Number((await man(SENT)).ban_matches) === 2,
      String((await man(SENT)).ban_matches))
    note('093. took_part() reads the fixture lineup_before; a man on the sheet')
    note('played the match, and a match he played serves nothing. With a null')
    note('sheet took_part answers false and EVERY match would serve -- which')
    note('is how this harness passed before the sheets were filled in.')

    await db.exec(played('aaaa1111-0000-4000-8000-000000000007', '2026-11-18T21:00:00Z', '[]',
      { played_by: [COVER] }))
    await db.query(`select apply_match_discipline('aaaa1111-0000-4000-8000-000000000007'::uuid)`)
    ok('and the next one, which he missed, does serve',
      Number((await man(SENT)).ban_matches) === 1, String((await man(SENT)).ban_matches))
  }

  // ------------------- 8. 098: nothing is disciplined before the app is live
  title('098: the pass is inert between the boundary and the confirmation')
  {
    await db.exec(`insert into discipline_activation (id, app_live_at) values (1, null);`)
    await db.exec(played('aaaa1111-0000-4000-8000-000000000008', '2026-11-19T09:00:00Z', STRAIGHT_RED,
      { played_by: [COVER] }))
    const r = await one<{ out: string }>(
      `select apply_match_discipline('aaaa1111-0000-4000-8000-000000000008'::uuid)::text as out`)
    ok('it skips, and says why', /AWAITING_APP_CONFIRMATION/.test(String(r.out)), String(r.out))
    ok('the fixture is NOT claimed, so it can be done properly later',
      (await one<{ a: boolean }>(`select discipline_applied a from matches
         where id = 'aaaa1111-0000-4000-8000-000000000008'`)).a === false)

    /* that fixture's commentary dismisses the SAME man again, so applying it
       serves the one match he had left and then imposes a fresh three */
    await db.exec(`update discipline_activation set app_live_at = now() where id = 1;`)
    await db.query(`select apply_match_discipline('aaaa1111-0000-4000-8000-000000000008'::uuid)`)
    {
      const after = await man(SENT)
      const claimed = (await one<{ a: boolean }>(`select discipline_applied a from matches
        where id = 'aaaa1111-0000-4000-8000-000000000008'`)).a
      ok('and once the application is confirmed live it applies', claimed === true)
      ok('the new straight red is imposed', Number(after.ban_matches) === 3, String(after.ban_matches))
      ok('and it is recorded as a straight red', after.ban_reason === 'straight-red',
        String(after.ban_reason))
    }
    await db.exec(`delete from discipline_activation;`)
  }

  await db.close()

  // ------------------- 9. and the same journey against 099, if it is there
  title('099 — a card belongs to the man who played — reaches the same end')
  {
    /**
     * 099 is on cards-attribution-by-lineup and not in this repository, so
     * it is read from the sibling checkout when that is on disk. It replaces
     * apply_match_discipline once more, widening ONE condition in the
     * imposing loop; everything the journey asserts should be unchanged, and
     * this is where that is checked rather than assumed.
     */
    const PLACES = [
      join(HERE, 'supabase', 'migrations', '099_a_card_belongs_to_the_man_who_played.sql'),
      join(HERE, '..', 'club-empire-cards', 'supabase', 'migrations',
        '099_a_card_belongs_to_the_man_who_played.sql'),
    ]
    const where = PLACES.find((f) => existsSync(f))
    if (!where) {
      note('099 is not on this disk, so it was not run. The journey above is')
      note('against 098, which the release log records as applied.')
    } else {
      const text = readFileSync(where, 'utf8')
      const db2 = await PGlite.create()
      await db2.exec(SCHEMA)
      await db2.exec(fn(m090, 'is_suspended'))
      await db2.exec(fn(m092, 'ban_summary'))
      await db2.exec(fn(m093, 'took_part'))
      await db2.exec(fn(text, 'apply_match_discipline'))   // 099's
      await db2.exec(fn(m091, 'cover_suspensions'))
      await db2.exec(SEED)   // SEED already carries the squad

      const q2 = async <T = Record<string, unknown>>(sql: string) => (await db2.query(sql)).rows as T[]
      const man2 = async (id: string) => (await q2<{ squad_role: string; ban_matches: number; ban_reason: string | null }>(
        `select squad_role, ban_matches, ban_reason from players where id = '${id}'`))[0]

      await db2.exec(played('aaaa1111-0000-4000-8000-000000000001', '2026-11-18T09:00:00Z', STRAIGHT_RED,
        { played_by: [SENT, COVER] }))
      await db2.query(`select apply_match_discipline('aaaa1111-0000-4000-8000-000000000001'::uuid)`)
      const imposed = await man2(SENT)
      ok('099 imposes the same three matches', Number(imposed.ban_matches) === 3, String(imposed.ban_matches))
      ok('for the same reason', imposed.ban_reason === 'straight-red', String(imposed.ban_reason))

      await db2.query(`select cover_suspensions('${CLUB}'::uuid)`)
      ok('and the cover still takes him out', (await man2(SENT)).squad_role === 'Reserve',
        (await man2(SENT)).squad_role)

      await db2.exec(played('aaaa1111-0000-4000-8000-000000000006', '2026-11-18T19:00:00Z', '[]',
        { played_by: [SENT, COVER] }))
      await db2.query(`select apply_match_discipline('aaaa1111-0000-4000-8000-000000000006'::uuid)`)
      ok('a match he was on the sheet for still serves nothing',
        Number((await man2(SENT)).ban_matches) === 3, String((await man2(SENT)).ban_matches))

      for (const [i, when] of [['a', '11:00'], ['b', '13:00'], ['c', '15:00']].entries()) {
        void i
        await db2.exec(played(`aaaa1111-0000-4000-8000-00000000001${when[0]}`,
          `2026-11-19T${when[1]}:00Z`, '[]', { played_by: [COVER] }))
        await db2.query(`select apply_match_discipline('aaaa1111-0000-4000-8000-00000000001${when[0]}'::uuid)`)
      }
      const served = await man2(SENT)
      ok('and three matches he missed serve it out', Number(served.ban_matches) === 0,
        String(served.ban_matches))
      note('099 read from ' + where.split(/[\/]/).slice(-4).join('/'))
      await db2.close()
    }
  }

  console.log('SENT OFF, AND NOBODY AT THE KEYBOARD — PostgreSQL in this process.')
  console.log('No database was contacted.')
  for (const line of checks) console.log(line)
  console.log('')
  console.log(fail === 0 ? 'Every check passed.' : `${fail} check(s) failed.`)
  process.exit(fail === 0 ? 0 : 1)
})()
