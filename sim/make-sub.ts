/**
 * Tactix FM — make_sub and restore_lineups, run for real.
 *
 *   npx --yes tsx sim/make-sub.ts
 *
 * The planner validates a change before sending it, but the database decides.
 * This runs the REAL function bodies -- make_sub from migration 025 and
 * restore_lineups from 009 -- on PostgreSQL in this process, so the rules the
 * planner mirrors are checked against the thing it is mirroring.
 *
 * Ola, chat 81: "Test multiple queued substitutions, invalid selections,
 * goalkeeper changes, simultaneous managers, page refresh, failed requests
 * and full-time lineup restoration." Everything on that list that lives in
 * the database is here; the rest is in sim/sub-queue.ts and the fixtures
 * page at /dev/match.
 *
 * Nothing opens a connection to Supabase.
 */

import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const HERE = join(import.meta.dirname ?? __dirname, '..')

/** pull one function body out of a migration, by name */
function fn(file: string, name: string): string {
  const text = readFileSync(join(HERE, 'supabase', 'migrations', file), 'utf8')
  const start = text.toLowerCase().indexOf(`create or replace function public.${name}`)
  if (start < 0) throw new Error(`${name} not found in ${file}`)
  const open = text.indexOf('as $', start)
  const tag = text.slice(open + 3, text.indexOf('$', open + 4) + 1)
  const close = text.indexOf(tag, open + 3 + tag.length)
  return text.slice(start, close + tag.length) + ';'
}

const CLUB_A = '11111111-1111-4111-8111-111111111111'
const CLUB_B = '22222222-2222-4222-8222-222222222222'
const BOSS_A = '33333333-3333-4333-8333-333333333333'
const BOSS_B = '44444444-4444-4444-8444-444444444444'
const MATCH = '55555555-5555-4555-8555-555555555555'
const P = (n: number) => `000000${String(n).padStart(2, '0')}-0000-4000-8000-000000000000`.slice(-36)

const SCHEMA = `
create table clubs (id uuid primary key, name text, claimed_by uuid);
create table players (
  id uuid primary key, name text, club_id uuid references clubs(id) on delete cascade,
  position text, squad_role text, overall_rating integer, injured_for integer default 0);
create table matches (
  id uuid primary key, status text, home_club_id uuid, away_club_id uuid,
  paused_until timestamptz, pause_minute integer, pause_started_at timestamptz,
  pause_requests jsonb default '{}'::jsonb, subs_used jsonb default '{}'::jsonb,
  ready jsonb default '{}'::jsonb, lineup_before jsonb, commentary jsonb default '[]'::jsonb);
`

/** eleven out, seven on the bench, two keepers in all */
function squad(club: string, base: number, tag: string) {
  const xi: [string, string][] = [
    ['GK', 'keeper'], ['CB', 'cb1'], ['CB', 'cb2'], ['LB', 'lb'], ['RB', 'rb'],
    ['CM', 'cm1'], ['CM', 'cm2'], ['CAM', 'cam'], ['LM', 'lm'], ['ST', 'st1'], ['ST', 'st2'],
  ]
  const bench: [string, string][] = [
    ['GK', 'sgk'], ['CB', 'scb'], ['CM', 'scm'], ['ST', 'sst'], ['RB', 'srb'], ['LM', 'slm'], ['ST', 'shurt'],
  ]
  const rows = [
    ...xi.map(([pos, nm], i) => `('${P(base + i)}', '${tag}-${nm}', '${club}', '${pos}', 'Starting XI', ${80 - i}, 0)`),
    ...bench.map(([pos, nm], i) =>
      `('${P(base + 11 + i)}', '${tag}-${nm}', '${club}', '${pos}', 'Bench', ${70 - i}, ${nm === 'shurt' ? 3 : 0})`),
    `('${P(base + 18)}', '${tag}-res', '${club}', 'CB', 'Reserve', 55, 0)`,
  ]
  return `insert into players (id, name, club_id, position, squad_role, overall_rating, injured_for) values\n${rows.join(',\n')};`
}

// side A: ids 1..19   side B: ids 31..49
const A = { gk: P(1), cb1: P(2), st1: P(9 + 1), st2: P(10 + 1), sgk: P(12), scb: P(13), scm: P(14), sst: P(15), srb: P(16), slm: P(17), hurt: P(18), res: P(19) }
const B = { gk: P(31), st1: P(40), sgk: P(42) }

const SEED = `
insert into clubs (id, name, claimed_by) values
  ('${CLUB_A}', 'Da Newbreed FC', '${BOSS_A}'),
  ('${CLUB_B}', 'BARCA KINGS FC', '${BOSS_B}');
${squad(CLUB_A, 1, 'a')}
${squad(CLUB_B, 31, 'b')}
insert into matches (id, status, home_club_id, away_club_id, paused_until, pause_minute, lineup_before)
values ('${MATCH}', 'live', '${CLUB_A}', '${CLUB_B}', now() + interval '30 seconds', 47,
  jsonb_build_object(
    'home', jsonb_build_object(
      'xi', (select jsonb_agg(id) from players where club_id = '${CLUB_A}' and squad_role = 'Starting XI'),
      'bench', (select jsonb_agg(id) from players where club_id = '${CLUB_A}' and squad_role = 'Bench')),
    'away', jsonb_build_object(
      'xi', (select jsonb_agg(id) from players where club_id = '${CLUB_B}' and squad_role = 'Starting XI'),
      'bench', (select jsonb_agg(id) from players where club_id = '${CLUB_B}' and squad_role = 'Bench'))));
`

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  — ' + got}`)
  if (!cond) fail++
}

async function fresh() {
  const db = await PGlite.create()
  await db.exec(SCHEMA)
  await db.exec(fn('025_no_injured_substitute.sql', 'make_sub'))
  await db.exec(fn('009_in_match_changes.sql', 'restore_lineups'))
  await db.exec(SEED)
  return db
}

/** make_sub, returning either the result or the error code it raised */
async function sub(db: PGlite, boss: string, off: string, on: string): Promise<string> {
  try {
    const r = await db.query<{ make_sub: { on: string; off: string; subsLeft: number } }>(
      `select make_sub('${boss}'::uuid, '${MATCH}'::uuid, '${off}'::uuid, '${on}'::uuid)`)
    const v = r.rows[0].make_sub
    return `ok:${v.on} for ${v.off} (${v.subsLeft} left)`
  } catch (e) {
    return String((e as Error).message)
  }
}

;(async () => {
  say('make_sub AND restore_lineups, FOR REAL. PostgreSQL in this process.')

  // ---------------------------------------------------------------- 1
  rule('A PLAN OF THREE, SENT ONE AT A TIME')
  {
    const db = await fresh()
    const r1 = await sub(db, BOSS_A, A.st1, A.sst)
    const r2 = await sub(db, BOSS_A, A.cb1, A.scb)
    const r3 = await sub(db, BOSS_A, A.gk, A.sgk)
    say(`      ${r1}`); say(`      ${r2}`); say(`      ${r3}`)
    ok('all three go through', [r1, r2, r3].every((r) => r.startsWith('ok:')))

    const left = (await db.query<{ c: number }>(
      `select (subs_used->>'home')::int c from matches where id = '${MATCH}'`)).rows[0].c
    ok('three are counted against the five', left === 3, String(left))

    const xi = (await db.query<{ c: number }>(
      `select count(*)::int c from players where club_id = '${CLUB_A}' and squad_role = 'Starting XI'`)).rows[0].c
    ok('eleven are still standing', xi === 11, String(xi))

    const keepers = (await db.query<{ c: number }>(
      `select count(*)::int c from players where club_id = '${CLUB_A}'
        and squad_role = 'Starting XI' and position = 'GK'`)).rows[0].c
    ok('exactly one of them keeps goal', keepers === 1, String(keepers))

    const used = (await db.query<{ c: number }>(
      `select count(*)::int c from players where club_id = '${CLUB_A}' and squad_role = 'Used'`)).rows[0].c
    ok('the three who came off are marked used', used === 3, String(used))
    await db.close()
  }

  // ---------------------------------------------------------------- 2
  rule('THE SIXTH')
  {
    const db = await fresh()
    const pairs: [string, string][] = [
      [A.st1, A.sst], [A.cb1, A.scb], [A.st2, A.scm], [P(4), A.srb], [P(9), A.slm],
    ]
    for (const [off, on] of pairs) await sub(db, BOSS_A, off, on)
    const sixth = await sub(db, BOSS_A, A.gk, A.sgk)
    say(`      ${sixth}`)
    ok('the sixth is refused', sixth.includes('NO_SUBS_LEFT'), sixth)
    await db.close()
  }

  // ---------------------------------------------------------------- 3
  rule('THE GOALKEEPER')
  {
    const db = await fresh()
    const outfieldForKeeper = await sub(db, BOSS_A, A.gk, A.sst)
    say(`      keeper off, striker on -> ${outfieldForKeeper}`)
    ok('refused: it would leave no keeper', outfieldForKeeper.includes('NEED_ONE_KEEPER'), outfieldForKeeper)

    const twoKeepers = await sub(db, BOSS_A, A.st1, A.sgk)
    say(`      striker off, keeper on -> ${twoKeepers}`)
    ok('refused: it would leave two keepers', twoKeepers.includes('NEED_ONE_KEEPER'), twoKeepers)

    const proper = await sub(db, BOSS_A, A.gk, A.sgk)
    ok('keeper for keeper is allowed', proper.startsWith('ok:'), proper)
    await db.close()
  }

  // ---------------------------------------------------------------- 4
  rule('WHO CANNOT COME ON')
  {
    const db = await fresh()
    ok('an injured substitute', (await sub(db, BOSS_A, A.st1, A.hurt)).includes('INJURED'))
    ok('a reserve', (await sub(db, BOSS_A, A.st1, A.res)).includes('NOT_A_SUBSTITUTE'))
    ok('a man already on the pitch', (await sub(db, BOSS_A, A.st1, A.st2)).includes('ALREADY_ON'))
    ok('another club\'s player', (await sub(db, BOSS_A, A.st1, B.sgk)).includes('NOT_YOURS'))
    ok('a man who is not on the pitch', (await sub(db, BOSS_A, A.sst, A.scb)).includes('NOT_ON_PITCH'))

    await sub(db, BOSS_A, A.st1, A.sst)
    ok('a man already substituted cannot come back', (await sub(db, BOSS_A, A.st2, A.st1)).includes('ALREADY_USED'))
    await db.close()
  }

  // ---------------------------------------------------------------- 5
  rule('OUTSIDE A PAUSE')
  {
    const db = await fresh()
    await db.exec(`update matches set paused_until = now() - interval '1 second' where id = '${MATCH}';`)
    const late = await sub(db, BOSS_A, A.st1, A.sst)
    say(`      ${late}`)
    ok('a change after play restarts is refused', late.includes('NOT_PAUSED'), late)
    await db.close()
  }

  // ---------------------------------------------------------------- 6
  rule('TWO MANAGERS AT THE SAME WHISTLE')
  {
    const db = await fresh()
    // both sides fire their plans into the one break, interleaved
    const results = await Promise.all([
      sub(db, BOSS_A, A.st1, A.sst),
      sub(db, BOSS_B, B.st1, B.sgk === B.sgk ? P(43) : P(43)),
      sub(db, BOSS_A, A.cb1, A.scb),
      sub(db, BOSS_B, B.gk, B.sgk),
    ])
    for (const r of results) say(`      ${r}`)
    ok('all four go through', results.every((r) => r.startsWith('ok:')), results.join(' | '))

    const counts = (await db.query<{ home: number; away: number }>(
      `select (subs_used->>'home')::int home, (subs_used->>'away')::int away from matches where id = '${MATCH}'`)).rows[0]
    say(`      subs_used -> home ${counts.home}, away ${counts.away}`)
    ok('each side is counted separately, neither lost', counts.home === 2 && counts.away === 2,
      JSON.stringify(counts))

    for (const [club, label] of [[CLUB_A, 'home'], [CLUB_B, 'away']] as const) {
      const xi = (await db.query<{ c: number }>(
        `select count(*)::int c from players where club_id = '${club}' and squad_role = 'Starting XI'`)).rows[0].c
      ok(`${label} still has eleven`, xi === 11, String(xi))
    }
    await db.close()
  }

  // ---------------------------------------------------------------- 7
  rule('FULL TIME PUTS THE SQUADS BACK')
  {
    const db = await fresh()
    await sub(db, BOSS_A, A.st1, A.sst)
    await sub(db, BOSS_A, A.cb1, A.scb)
    await db.query(`select restore_lineups('${MATCH}'::uuid)`)

    const roles = (await db.query<{ squad_role: string; c: number }>(
      `select squad_role, count(*)::int c from players where club_id = '${CLUB_A}' group by squad_role order by squad_role`)).rows
    say(`      ${roles.map((r) => `${r.squad_role} ${r.c}`).join(', ')}`)
    ok('nobody is left marked used', !roles.some((r) => r.squad_role === 'Used'),
      roles.map((r) => r.squad_role).join(','))
    ok('the eleven he picked are back', roles.find((r) => r.squad_role === 'Starting XI')?.c === 11)
    ok('and so is the bench', roles.find((r) => r.squad_role === 'Bench')?.c === 7)

    const backOn = (await db.query<{ squad_role: string }>(
      `select squad_role from players where id = '${A.st1}'`)).rows[0].squad_role
    ok('the man taken off starts again next week', backOn === 'Starting XI', backOn)
    await db.close()
  }

  // ---------------------------------------------------------------- 8
  rule('THE TEN-MAN CASE, WHICH IS A KNOWN DEFECT')
  {
    const db = await fresh()
    // a side that kicked off with ten: lineup_before holds ten, not eleven
    await db.exec(`update matches
       set lineup_before = jsonb_set(lineup_before, '{home,xi}',
             (lineup_before->'home'->'xi') - 0)
     where id = '${MATCH}';`)
    await sub(db, BOSS_A, A.st1, A.sst)
    await db.query(`select restore_lineups('${MATCH}'::uuid)`)
    const stuck = (await db.query<{ c: number }>(
      `select count(*)::int c from players where club_id = '${CLUB_A}' and squad_role = 'Used'`)).rows[0].c
    say(`      players left marked Used after full time: ${stuck}`)
    ok('restore_lineups skips a side that did not start eleven, so a man stays Used',
      stuck === 1, String(stuck))
    say('      (recorded in KNOWN-DEFECTS.md; not repaired here)')
    await db.close()
  }

  say('')
  say(fail === 0 ? 'Every check passed.' : `${fail} check(s) failed.`)
  process.exit(fail === 0 ? 0 : 1)
})()
