/**
 * Tactix FM — a goal must follow the man, not his name.
 *
 *   npx --yes tsx sim/stats-by-row.ts
 *
 * The real apply_match_fatigue bodies, on PostgreSQL in this process. No
 * connection to Supabase is opened, so neither production nor the bench can
 * be touched by running this.
 *
 * Both versions are loaded and every case is run twice -- 034 as production
 * had it, and 083 with the fix. A regression test that passes against the
 * broken code is not a test, so the report says which cases 034 gets wrong
 * and fails if the answer is none.
 *
 * The case that matters is the one that happened: FMT's scorer was deleted
 * mid-match by replace_squad, and his goal landed on a replacement player
 * who happened to be another S. Adjei. Production still shows it -- that
 * man carries goals = 1 with apps = 0, which is impossible for anyone who
 * was actually on the pitch.
 */

import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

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

const OLD = fn('034_player_stats.sql', 'apply_match_fatigue')
const NEW = fn('083_goals_are_credited_by_row.sql', 'apply_match_fatigue')

const HOME = '11111111-1111-4111-8111-111111111111'
const AWAY = '22222222-2222-4222-8222-222222222222'
const MATCH = '55555555-5555-4555-8555-555555555555'

/** two men at the same club with the same name: the collision, made explicit */
const SCORER = 'aaaa0001-0000-4000-8000-000000000000'   // played, scored
const TWIN   = 'aaaa0002-0000-4000-8000-000000000000'   // same name, did not play
const MAKER  = 'aaaa0003-0000-4000-8000-000000000000'   // played, assisted
const KEEPER = 'aaaa0004-0000-4000-8000-000000000000'

const SCHEMA = `
create table clubs (id uuid primary key, name text);
create table players (
  id uuid primary key, name text, club_id uuid references clubs(id) on delete cascade,
  position text, squad_role text, overall_rating integer,
  freshness integer default 100, stamina integer default 60, injured_for integer default 0,
  apps integer not null default 0, goals integer not null default 0,
  assists integer not null default 0, clean_sheets integer not null default 0);
create table matches (
  id uuid primary key, home_club_id uuid, away_club_id uuid,
  home_score integer default 0, away_score integer default 0,
  commentary jsonb, fatigue_applied boolean not null default false);
`

let failures = 0
const ok = (name: string, pass: boolean, got = '') => {
  console.log('      ' + (pass ? 'PASS' : 'FAIL') + '  ' + name + (pass ? '' : '   -- ' + got))
  if (!pass) failures++
}

interface Case {
  name: string
  commentary: unknown[]
  /** anything that happens between kickoff and full time */
  before?: (db: PGlite) => Promise<void>
  check: (get: (id: string) => Promise<Row>) => Promise<void>
}
interface Row { goals: number; assists: number; apps: number; name: string | null }

async function fresh(version: string, commentary: unknown[]) {
  const db = new PGlite()
  await db.exec(SCHEMA)
  await db.exec(`
    insert into clubs (id, name) values ('${HOME}', 'Home FC'), ('${AWAY}', 'Away FC');
    insert into players (id, name, club_id, position, squad_role, overall_rating) values
      ('${SCORER}', 'S. Adjei',   '${HOME}', 'ST', 'Starting XI', 70),
      ('${TWIN}',   'S. Adjei',   '${HOME}', 'CB', 'Reserve',     60),
      ('${MAKER}',  'B. Afolabi', '${HOME}', 'LM', 'Starting XI', 65),
      ('${KEEPER}', 'I. Ndlovu',  '${HOME}', 'GK', 'Starting XI', 62);
    insert into matches (id, home_club_id, away_club_id, home_score, away_score, commentary)
    values ('${MATCH}', '${HOME}', '${AWAY}', 2, 1, '${JSON.stringify(commentary)}'::jsonb);
  `)
  await db.exec(version)
  return db
}

const goal = (withIds: boolean) => ({
  minute: 23, type: 'goal', team: 'home', player: 'S. Adjei', assist: 'B. Afolabi',
  commentary: 'He scores!',
  ...(withIds ? { playerId: SCORER, assistId: MAKER } : {}),
})

const CASES: Case[] = [
  {
    name: '1. the event carries ids: the man who scored is credited, not his namesake',
    commentary: [goal(true)],
    check: async (get) => {
      const s = await get(SCORER), t = await get(TWIN), m = await get(MAKER)
      ok('the scorer has his goal', s.goals === 1, String(s.goals))
      ok('his namesake has none', t.goals === 0, String(t.goals))
      ok('the provider has his assist', m.assists === 1, String(m.assists))
      ok('the scorer also has an appearance', s.apps === 1, String(s.apps))
      ok('his namesake, who did not play, has none', t.apps === 0, String(t.apps))
    },
  },
  {
    name: '2. an event from before ids existed: still counted, by name',
    commentary: [goal(false)],
    check: async (get) => {
      const s = await get(SCORER), t = await get(TWIN), m = await get(MAKER)
      // both namesakes are at the club, so the old rule credits BOTH -- which
      // is the weakness itself. What must not happen is the goal vanishing.
      ok('the goal is still counted', s.goals + t.goals >= 1, s.goals + '/' + t.goals)
      ok('the assist is still counted', m.assists === 1, String(m.assists))
    },
  },
  {
    name: '3. THE ONE THAT HAPPENED: the scorer was deleted mid-match',
    commentary: [goal(true)],
    before: async (db) => {
      // replace_squad deleted the man who scored; the namesake remains
      await db.exec(`delete from players where id = '${SCORER}';`)
    },
    check: async (get) => {
      const t = await get(TWIN)
      ok('the namesake is NOT credited with a goal he could not have scored',
        t.goals === 0, String(t.goals))
      ok('and takes no assist either', t.assists === 0, String(t.assists))
    },
  },
  {
    name: '4. a stray id belonging to another club credits nobody',
    commentary: [{ minute: 10, type: 'goal', team: 'away', player: 'S. Adjei', playerId: SCORER, commentary: 'x' }],
    check: async (get) => {
      const s = await get(SCORER)
      ok('a home player is not credited for an away goal', s.goals === 0, String(s.goals))
    },
  },
  {
    name: '5. an own goal is still never counted',
    commentary: [{ minute: 5, type: 'own_goal', team: 'away', player: 'S. Adjei', playerId: SCORER, commentary: 'x' }],
    check: async (get) => {
      const s = await get(SCORER)
      ok('no goal for an own goal', s.goals === 0, String(s.goals))
    },
  },
  {
    name: '6. a penalty counts, by row',
    commentary: [{ minute: 60, type: 'penalty_goal', team: 'home', player: 'S. Adjei', playerId: SCORER, commentary: 'x' }],
    check: async (get) => {
      ok('the taker has his goal', (await get(SCORER)).goals === 1)
      ok('his namesake has none', (await get(TWIN)).goals === 0)
    },
  },
  {
    name: '7. both kinds of event in one match, each counted its own way',
    commentary: [goal(true), { minute: 70, type: 'goal', team: 'home', player: 'B. Afolabi', commentary: 'x' }],
    check: async (get) => {
      ok('the event with an id credits the scorer', (await get(SCORER)).goals === 1)
      ok('his namesake still has none', (await get(TWIN)).goals === 0)
      ok('the event without one credits by name', (await get(MAKER)).goals === 1)
    },
  },
]

async function runCase(version: string, c: Case) {
  const db = await fresh(version, c.commentary)
  if (c.before) await c.before(db)
  let threw: string | null = null
  try {
    await db.query('select apply_match_fatigue($1)', [MATCH])
  } catch (err) {
    threw = err instanceof Error ? err.message : String(err)
  }
  const get = async (id: string): Promise<Row> => {
    const r = await db.query<Row>('select name, goals, assists, apps from players where id = $1', [id])
    return r.rows[0] ?? { goals: 0, assists: 0, apps: 0, name: null }
  }
  return { db, threw, get }
}

void (async () => {
  console.log('apply_match_fatigue, both versions, on PostgreSQL in this process')

  console.log('\n================ 083, the fix ================')
  for (const c of CASES) {
    console.log('\n   ' + c.name)
    const { db, threw, get } = await runCase(NEW, c)
    ok('it did not throw', threw === null, String(threw))
    if (threw === null) await c.check(get)
    // the rest of the function must be untouched by this change
    const r = await db.query<{ n: number }>(
      `select count(*)::int as n from players where club_id = '${HOME}'
        and squad_role = 'Starting XI' and freshness < 100`)
    ok('the eleven were still tired by the match', r.rows[0].n >= 1, JSON.stringify(r.rows[0]))
    await db.close()
  }

  console.log('\n================ 034, as production had it ================')
  const wrong: string[] = []
  for (const c of CASES) {
    const { db, threw, get } = await runCase(OLD, c)
    const t = await get(TWIN)
    const verdict = threw !== null ? 'THREW'
      : t.goals > 0 || t.assists > 0 ? 'CREDITED THE NAMESAKE (goals ' + t.goals + ', assists ' + t.assists + ')'
      : 'no misattribution'
    console.log('   ' + c.name.slice(0, 58).padEnd(60) + verdict)
    if (verdict !== 'no misattribution') wrong.push(c.name)
    await db.close()
  }

  console.log('\n   cases 034 gets wrong: ' + wrong.length + ' of ' + CASES.length)
  if (wrong.length === 0) {
    console.log('   ^^ then this file is not testing the bug. Treat every PASS above as unproven.')
    failures++
  }

  console.log()
  console.log(failures === 0
    ? 'Every check passed, and the old code fails the cases it should.'
    : failures + ' FAILED.')
  process.exit(failures === 0 ? 0 : 1)
})()
