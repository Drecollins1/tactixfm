/**
 * Tactix FM — a stale lineup snapshot must not rewrite a squad.
 *
 *   npx --yes tsx sim/restore-lineups-guard.ts
 *
 * The real function bodies, on PostgreSQL in this process. Nothing here opens
 * a connection to Supabase, so neither production nor the bench can be
 * touched by running it.
 *
 * WHY BOTH VERSIONS ARE LOADED. A regression test that passes against the
 * broken code proves nothing at all. Every case below is run twice: once
 * against restore_lineups as migration 009 wrote it, and once against 082.
 * The report says which ones 009 fails -- if it failed none of them, this
 * file would be testing the wrong thing and would say so.
 *
 * The case that matters is the one that happened: FMT's manager replaced his
 * squad at 11:30:16 while a fixture that had kicked off at 11:26:12 was still
 * being played. At full time the snapshot named eleven players who no longer
 * existed, and every player at the club was sent to the reserves.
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

const OLD = fn('009_in_match_changes.sql', 'restore_lineups')
const NEW = fn('082_restore_lineups_checks_the_squad.sql', 'restore_lineups')

const HOME = '11111111-1111-4111-8111-111111111111'
const AWAY = '22222222-2222-4222-8222-222222222222'
const MATCH = '55555555-5555-4555-8555-555555555555'
const GHOST = '99999999-9999-4999-8999-999999999999'

const SCHEMA = `
create table clubs (id uuid primary key, name text, claimed_by uuid);
create table players (
  id uuid primary key, name text, club_id uuid references clubs(id) on delete cascade,
  position text, squad_role text, overall_rating integer, injured_for integer default 0);
create table matches (
  id uuid primary key, status text, home_club_id uuid, away_club_id uuid,
  paused_until timestamptz, pause_minute integer,
  ready jsonb default '{}'::jsonb, lineup_before jsonb);
`

/** 25 ids for a club, distinct per club and stable between runs */
const ids = (club: 'h' | 'a', from = 0) =>
  Array.from({ length: 25 }, (_, i) =>
    `${club === 'h' ? 'aaaa' : 'bbbb'}${String(from + i).padStart(4, '0')}-0000-4000-8000-000000000000`)

const SHAPE = ['GK', 'CB', 'CB', 'LB', 'RB', 'CM', 'CM', 'CAM', 'LM', 'ST', 'ST']

/** eleven, seven on the bench, seven reserves -- what replace_squad writes */
function squadSql(clubId: string, list: string[]) {
  return list.map((id, i) => {
    const role = i < 11 ? 'Starting XI' : i < 18 ? 'Bench' : 'Reserve'
    const pos = i < 11 ? SHAPE[i] : i === 11 ? 'GK' : 'CM'
    return `insert into players (id, name, club_id, position, squad_role, overall_rating)
            values ('${id}', 'P${i}', '${clubId}', '${pos}', '${role}', ${80 - i});`
  }).join('\n')
}

const snapshot = (list: string[]) =>
  JSON.stringify({ xi: list.slice(0, 11), bench: list.slice(11, 18) })

let failures = 0
const ok = (name: string, pass: boolean, got = '') => {
  console.log('      ' + (pass ? 'PASS' : 'FAIL') + '  ' + name + (pass ? '' : '   -- ' + got))
  if (!pass) failures++
}

type Roles = Record<string, string>

/** a fresh database with both squads, the match, and one version loaded */
async function fresh(version: string, lineupBefore: string) {
  const db = new PGlite()
  await db.exec(SCHEMA)
  await db.exec(`
    insert into clubs (id, name) values ('${HOME}', 'Home FC'), ('${AWAY}', 'Away FC');
    ${squadSql(HOME, ids('h'))}
    ${squadSql(AWAY, ids('a'))}
    insert into matches (id, status, home_club_id, away_club_id, lineup_before,
                         paused_until, pause_minute, ready)
    values ('${MATCH}', 'live', '${HOME}', '${AWAY}', '${lineupBefore}'::jsonb,
            now(), 44, '{"home":true}'::jsonb);
  `)
  await db.exec(version)
  return db
}

const rolesOf = async (db: PGlite, club: string): Promise<Roles> => {
  const r = await db.query<{ id: string; squad_role: string }>(
    'select id, squad_role from players where club_id = $1 order by id', [club])
  const out: Roles = {}
  for (const row of r.rows) out[row.id] = row.squad_role
  return out
}
const same = (a: Roles, b: Roles) =>
  Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k])
const tally = (r: Roles) => {
  const t: Record<string, number> = {}
  for (const v of Object.values(r)) t[v] = (t[v] ?? 0) + 1
  return JSON.stringify(t)
}

/* ------------------------------------------------------------------ cases */

interface Case {
  name: string
  /** what the snapshot says */
  lineup: () => string
  /** anything that happens between kickoff and full time */
  before?: (db: PGlite) => Promise<void>
  /** what must be true afterwards */
  check: (db: PGlite, awayBefore: Roles, homeBefore: Roles, restored: number) => Promise<void>
}

const h = ids('h')
const a = ids('a')

const CASES: Case[] = [
  {
    name: '1. a valid snapshot still restores the side it describes',
    lineup: () => JSON.stringify({ home: JSON.parse(snapshot(h)), away: JSON.parse(snapshot(a)) }),
    // substitutions during the match: two men swapped, one marked Used
    before: async (db) => {
      await db.exec(`update players set squad_role = 'Bench'       where id = '${h[10]}';
                     update players set squad_role = 'Starting XI' where id = '${h[11]}';
                     update players set squad_role = 'Used'        where id = '${h[12]}';`)
    },
    check: async (db, _ab, _hb, restored) => {
      const home = await rolesOf(db, HOME)
      ok('both sides were restored', restored === 2, String(restored))
      ok('the man who came off is back in the eleven', home[h[10]] === 'Starting XI', home[h[10]])
      ok('his replacement is back on the bench', home[h[11]] === 'Bench', home[h[11]])
      ok('nobody is left marked Used', !Object.values(home).includes('Used'), tally(home))
      ok('eleven, seven and seven', tally(home) === '{"Starting XI":11,"Bench":7,"Reserve":7}', tally(home))
    },
  },
  {
    name: '2. THE ONE THAT HAPPENED: the squad was replaced while the match ran',
    lineup: () => JSON.stringify({ home: JSON.parse(snapshot(h)), away: JSON.parse(snapshot(a)) }),
    before: async (db) => {
      // replace_squad: delete the old squad outright, insert a new one
      await db.exec(`delete from players where club_id = '${AWAY}';
                     ${squadSql(AWAY, ids('a', 100))}`)
    },
    check: async (db, awayBefore, _hb, restored) => {
      const away = await rolesOf(db, AWAY)
      ok('the replacement squad is untouched', same(away, awayBefore), tally(away))
      ok('it still has an eleven', tally(away) === '{"Starting XI":11,"Bench":7,"Reserve":7}', tally(away))
      ok('the away side was NOT counted as restored', restored === 1, String(restored))
      const home = await rolesOf(db, HOME)
      ok('the home side, whose snapshot is sound, was still restored',
        tally(home) === '{"Starting XI":11,"Bench":7,"Reserve":7}', tally(home))
    },
  },
  {
    name: '3. one id in the eleven no longer exists',
    lineup: () => JSON.stringify({
      away: { xi: [...a.slice(0, 10), GHOST], bench: a.slice(11, 18) },
    }),
    check: async (db, awayBefore) => {
      ok('the squad is untouched', same(await rolesOf(db, AWAY), awayBefore), tally(await rolesOf(db, AWAY)))
    },
  },
  {
    name: '4. eleven entries, but one name written twice',
    lineup: () => JSON.stringify({
      away: { xi: [...a.slice(0, 10), a[0]], bench: a.slice(11, 18) },
    }),
    check: async (db, awayBefore) => {
      ok('ten men are not accepted as eleven', same(await rolesOf(db, AWAY), awayBefore),
        tally(await rolesOf(db, AWAY)))
    },
  },
  {
    name: '5. one of the eleven belongs to the other club',
    lineup: () => JSON.stringify({
      away: { xi: [...a.slice(0, 10), h[0]], bench: a.slice(11, 18) },
    }),
    check: async (db, awayBefore, homeBefore) => {
      ok('the away squad is untouched', same(await rolesOf(db, AWAY), awayBefore),
        tally(await rolesOf(db, AWAY)))
      ok('and the other club was not disturbed either',
        same(await rolesOf(db, HOME), homeBefore), tally(await rolesOf(db, HOME)))
    },
  },
  {
    name: '6. the eleven is sound but a substitute has gone',
    lineup: () => JSON.stringify({
      away: { xi: a.slice(0, 11), bench: [...a.slice(11, 17), GHOST] },
    }),
    check: async (db, awayBefore) => {
      ok('a stale bench is not quietly demoted to reserves',
        same(await rolesOf(db, AWAY), awayBefore), tally(await rolesOf(db, AWAY)))
    },
  },
  {
    name: '7. the snapshot is not even a list of uuids',
    lineup: () => JSON.stringify({ away: { xi: ['not-a-uuid', 1, null], bench: [] } }),
    check: async (db, awayBefore) => {
      ok('it is skipped rather than thrown', same(await rolesOf(db, AWAY), awayBefore),
        tally(await rolesOf(db, AWAY)))
    },
  },
]

/* ------------------------------------------------------------------- run */

async function runCase(version: string, c: Case) {
  const db = await fresh(version, c.lineup())
  if (c.before) await c.before(db)
  const awayBefore = await rolesOf(db, AWAY)
  const homeBefore = await rolesOf(db, HOME)
  let restored = -1
  let threw: string | null = null
  try {
    const r = await db.query<{ restore_lineups: number }>(
      'select restore_lineups($1) as restore_lineups', [MATCH])
    restored = Number(r.rows[0].restore_lineups)
  } catch (err) {
    threw = err instanceof Error ? err.message : String(err)
  }
  return { db, awayBefore, homeBefore, restored, threw }
}

void (async () => {
  console.log('restore_lineups, both versions, on PostgreSQL in this process')

  console.log('\n================ 082, the fix ================')
  for (const c of CASES) {
    console.log('\n   ' + c.name)
    const { db, awayBefore, homeBefore, restored, threw } = await runCase(NEW, c)
    ok('it did not throw', threw === null, String(threw))
    if (threw === null) await c.check(db, awayBefore, homeBefore, restored)
    // the match's own state is cleared whatever happened to the squads
    const m = await db.query<{ paused_until: string | null; pause_minute: number | null }>(
      'select paused_until, pause_minute from matches where id = $1', [MATCH])
    ok('the pause was cleared', m.rows[0].paused_until === null && m.rows[0].pause_minute === null,
      JSON.stringify(m.rows[0]))
    await db.close()
  }

  console.log('\n================ 009, as it stands on production ================')
  console.log('   (these are the cases the fix exists for: a PASS here means')
  console.log('    the old code was already safe and the case proves nothing)')
  const oldResults: string[] = []
  for (const c of CASES) {
    const { db, awayBefore, restored, threw } = await runCase(OLD, c)
    const away = await rolesOf(db, AWAY)
    const untouched = same(away, awayBefore)
    const verdict = threw !== null ? 'THREW' : untouched ? 'left alone' : 'REWROTE THE SQUAD -> ' + tally(away)
    console.log('   ' + c.name.slice(0, 54).padEnd(56) + verdict)
    oldResults.push(verdict)
    await db.close()
  }

  const caught = oldResults.filter((v) => v !== 'left alone').length
  console.log('\n   cases 009 gets wrong: ' + caught + ' of ' + CASES.length)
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
