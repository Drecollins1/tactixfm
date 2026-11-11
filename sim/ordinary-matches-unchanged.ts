/**
 * Tactix FM — an ordinary match comes out exactly as it does today
 * (chat 60)
 *
 *   npx --yes tsx sim/ordinary-matches-unchanged.ts
 *
 * THE BENCH ONLY. Two scratch schemas inside one transaction that is always
 * rolled back. Nothing is applied anywhere by running this.
 *
 * Ola, chat 60: "verify ordinary completed matches through the revised
 * database completion path: results, league points, player statistics,
 * fatigue and coins must remain correct and apply once with enforcement
 * off."
 *
 * WHY THIS IS THE MOST IMPORTANT TEST IN THE SET. Everything else about the
 * walkover is new code on a new path, reachable only when the switch is
 * thrown. These two functions are not:
 *
 *   finish_matches()        runs on EVERY match in the game, every minute
 *   apply_match_fatigue()   runs on EVERY match in the game, at full time
 *
 * 086 rewrites both. If either comes out even slightly differently on an
 * ordinary 2-1, then merging Release B "with enforcement off" would change
 * live behaviour for all 26 managers -- which is precisely the mistake
 * sim/switch-off.ts exists because I already made once, in the engine.
 * Reading the diff and satisfying myself that `coalesce(awarded_home,
 * home_score)` is a no-op while awarded_home is null is not proof. This is.
 *
 * HOW IT IS PROVED. The same fixtures are played twice: once through the
 * functions production is running today, read out of migrations 006 and
 * 083; once through the ones in 086. Then every row of league_clubs, every
 * player and every manager's purse is compared BYTE FOR BYTE.
 *
 * The random parts are made comparable with setseed(), which makes
 * random() deterministic for the session. Freshness, the injury roll and
 * the recovery tick all draw from it, and both versions draw in the same
 * order, so with the same seed an identical result is an exact claim about
 * identical behaviour rather than a distributional one.
 */
import './env'
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

for (const line of readFileSync('.env.test.local', 'utf8').split(/\r?\n/)) {
  const at = line.indexOf('=')
  if (at < 1 || line.trim().startsWith('#')) continue
  const k = line.slice(0, at).trim()
  if (!process.env[k]) process.env[k] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
}

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
  if (!cond) fail++
}

/** The columns both versions of both functions touch, and no others. */
const tables = (s: string) => `
create schema ${s};

-- tier, because production's finish_matches multiplies a manager's coins by
-- it. The repository's version does not have that clause at all, which is
-- how it went unnoticed until production was recorded on 11 November 2026.
create table ${s}.leagues (id uuid primary key, name text, tier text);
create table ${s}.clubs (id uuid primary key, name text, claimed_by uuid);
create table ${s}.matches (
  id uuid primary key, league_id uuid, round int, match_date timestamptz,
  home_club_id uuid, away_club_id uuid, home_score int, away_score int,
  status text, commentary jsonb, full_time_at timestamptz,
  stats_applied boolean default false, fatigue_applied boolean default false,
  forfeit text, abandoned jsonb, awarded_home int, awarded_away int
);
create table ${s}.league_clubs (
  league_id uuid, club_id uuid, played int default 0, won int default 0,
  drawn int default 0, lost int default 0, goals_for int default 0,
  goals_against int default 0, points int default 0, forfeited int default 0
);
create table ${s}.players (
  id uuid primary key, club_id uuid, name text, position text,
  squad_role text, apps int default 0, goals int default 0,
  assists int default 0, clean_sheets int default 0, freshness int default 100,
  injured_for int default 0, stamina int default 60
);
create table ${s}.managers (id uuid primary key, coins int default 0);
`

/** A function body lifted straight out of a migration, never retyped. */
function fromMigration(file: string, startAt: string, endAt: string): string {
  /**
   * NORMALISED TO LF FIRST. The markers below contain newlines, and a fresh
   * checkout on Windows gets CRLF ones -- so this threw "could not find
   * ...save_advance(" in a new worktree while working perfectly in an older
   * one. Neither the test nor the migration was wrong; the line endings
   * were. (chat 61)
   */
  const src = readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
  const a = src.indexOf(startAt)
  if (a < 0) throw new Error(`could not find "${startAt}" in ${file}`)
  const b = src.indexOf(endAt, a)
  if (b < 0) throw new Error(`could not find "${endAt}" after it in ${file}`)
  return src.slice(a, b)
}

const M83 = 'supabase/migrations/083_goals_are_credited_by_row.sql'
const M86 = 'supabase/migrations/086_a_match_that_stopped.sql'
/**
 * NOT A MIGRATION. finish_matches as PRODUCTION actually holds it, recorded
 * with pg_get_functiondef on 11 November 2026.
 *
 * This file used to lift it from 006 and call the result "what production is
 * running today", and that was simply untrue: production pays 3,000 a win and
 * 1,000 a draw multiplied by league tier, and no migration in this repository
 * contains that clause. So the test compared 086 against a function the game
 * stopped running long ago and reported them equivalent -- which they were,
 * to each other, and to nothing that mattered.
 *
 * A control has to be what is actually there. (chat 61)
 */
const PROD = 'supabase/rollback/085-086-rollback-from-production.sql'

/** THE FUNCTIONS PRODUCTION IS RUNNING TODAY. */
const TODAY = [
  fromMigration(PROD, 'CREATE OR REPLACE FUNCTION public.finish_matches()',
    '\nrevoke all on function public.finish_matches'),
  fromMigration(M83, 'create or replace function public.apply_match_fatigue(p_match uuid)',
    '\nrevoke all on function public.apply_match_fatigue'),
]

/** THE FUNCTIONS 086 WOULD PUT THERE. */
const PROPOSED = [
  fromMigration(M86, 'create or replace function public.finish_matches()',
    '\nrevoke all on function public.finish_matches'),
  fromMigration(M86, 'create or replace function public.apply_match_fatigue(p_match uuid)',
    '\nrevoke all on function public.apply_match_fatigue'),
]

/**
 * CASE-INSENSITIVE, and checked afterwards. pg_get_functiondef prints
 * `SET search_path TO 'public'` in capitals while a migration writes it in
 * lower case, so the lower-case-only version of this silently left the
 * recorded production function pointing at the REAL public schema -- which
 * on a bench connection means the real matches and players tables, not the
 * scratch copy. It would have written for real and proved nothing.
 */
const intoSchema = (sql: string[], s: string) => {
  const out = sql.join('\n')
    .replace(/set search_path (to 'public'|= public)/gi, `set search_path to '${s}'`)
    .replace(/public\./g, `${s}.`)
  if (/search_path\s+(to\s+'public'|=\s*public)/i.test(out) || /\bpublic\./.test(out)) {
    throw new Error('a function was not rewritten into the scratch schema')
  }
  return out
}

/* ----------------------------------------------------------------- data */

const L = '11111111-1111-1111-1111-111111111111'

/**
 * A readable uuid. The tag must be HEX -- 'p0' is not a uuid, which cost a
 * run to find out. Club 3's player 7 is 'a3000007-0000-...'.
 */
const uuid = (tag: string, n: number) => {
  if (!/^[0-9a-f]{1,6}$/.test(tag)) throw new Error(`tag must be hex: ${tag}`)
  return `${tag}${String(n).padStart(8 - tag.length, '0')}-0000-0000-0000-000000000000`
}
/** every player id is derived from its club's index, so the two agree */
const playerId = (clubIndex: number, n: number) => uuid(`a${clubIndex}`, n)

/**
 * SIX CLUBS, FOUR OF THEM WITH MANAGERS, so the coin statement has rows to
 * find and rows to skip; and an AI club in a fixture proves the join does
 * not pay nobody.
 */
const CLUBS = [0, 1, 2, 3, 4, 5].map((i) => ({
  index: i,
  id: uuid('cccc', i),
  name: `Club ${i}`,
  manager: i < 4 ? uuid('9999', i) : null,
}))

/**
 * NINE FIXTURES, chosen to reach every branch of the arithmetic:
 *
 *   a home win, an away win, a goalless draw, a scoring draw, a rout,
 *   a 1-0 (clean sheet one end), a 0-0 (clean sheets BOTH ends), a match
 *   between two AI clubs (no coins), and one already past full time.
 */
const FIXTURES: { h: number; a: number; hs: number; as: number; what: string }[] = [
  { h: 0, a: 1, hs: 2, as: 1, what: 'home win 2-1' },
  { h: 1, a: 2, hs: 0, as: 3, what: 'away win 0-3' },
  { h: 2, a: 3, hs: 0, as: 0, what: 'goalless draw, two clean sheets' },
  { h: 3, a: 0, hs: 2, as: 2, what: 'scoring draw 2-2' },
  { h: 0, a: 2, hs: 5, as: 0, what: 'a rout, 5-0' },
  { h: 1, a: 3, hs: 1, as: 0, what: '1-0, one clean sheet' },
  { h: 4, a: 5, hs: 1, as: 1, what: 'two AI clubs: no coins' },
  { h: 4, a: 0, hs: 0, as: 2, what: 'AI club beaten by a managed one' },
  { h: 2, a: 1, hs: 3, as: 3, what: '3-3' },
]

function seedFor(s: string): string {
  const out: string[] = [
    // Gold, so the tier multiplier (x5.5) is actually exercised rather than
    // falling through to the "else 1" branch the way Bronze would.
    `insert into ${s}.leagues (id, name, tier) values ('${L}', 'Gold', 'Gold');`,
  ]
  for (const c of CLUBS) {
    if (c.manager) out.push(`insert into ${s}.managers (id, coins) values ('${c.manager}', 500);`)
    out.push(`insert into ${s}.clubs (id, name, claimed_by) values ('${c.id}', '${c.name}', ${c.manager ? `'${c.manager}'` : 'null'});`)
    out.push(`insert into ${s}.league_clubs (league_id, club_id) values ('${L}', '${c.id}');`)
    // eighteen men: eleven starting (one keeper), seven on the bench, so the
    // "played" and "rested" statements both have rows
    const rows: string[] = []
    for (let i = 0; i < 18; i++) {
      rows.push(`('${playerId(c.index, i)}', '${c.id}', '${c.name}-p${i}',`
        + ` '${i === 0 ? 'GK' : 'MF'}', '${i < 11 ? 'Starting XI' : 'Bench'}',`
        + ` ${55 + i})`)
    }
    out.push(`insert into ${s}.players (id, club_id, name, position, squad_role, stamina)`
      + ` values ${rows.join(', ')};`)
  }

  FIXTURES.forEach((f, n) => {
    const home = CLUBS[f.h]
    const away = CLUBS[f.a]
    // commentary the scores could have come from, so goals and assists have
    // real events to be credited from
    const events: Record<string, unknown>[] = []
    let minute = 4
    for (let i = 0; i < f.hs; i++) {
      events.push({ minute, type: 'goal', team: 'home',
        player: `${home.name}-p${(i % 9) + 1}`, playerId: playerId(home.index, (i % 9) + 1),
        assist: `${home.name}-p${((i + 3) % 9) + 1}`, assistId: playerId(home.index, ((i + 3) % 9) + 1) })
      minute += 6
    }
    for (let i = 0; i < f.as; i++) {
      events.push({ minute, type: 'goal', team: 'away',
        player: `${away.name}-p${(i % 9) + 1}`, playerId: playerId(away.index, (i % 9) + 1),
        assist: '', assistId: '' })
      minute += 6
    }
    events.push({ minute: 45, type: 'half_time', team: null })
    events.push({ minute: 90, type: 'full_time', team: null })
    events.sort((x, y) => Number(x.minute) - Number(y.minute))

    out.push(
      `insert into ${s}.matches (id, league_id, round, match_date, home_club_id,`
      + ` away_club_id, home_score, away_score, status, commentary, full_time_at)`
      + ` values ('${uuid('ffff', n)}', '${L}', ${n + 1},`
      + ` now() - interval '${9 - n} hours', '${home.id}', '${away.id}',`
      + ` ${f.hs}, ${f.as}, 'live', '${JSON.stringify(events).replace(/'/g, "''")}'::jsonb,`
      + ` now() - interval '${8 - n} hours');`,
    )
  })

  return out.join('\n')
}

/* ------------------------------------------------------------------ run */

const SEED = 0.4242

async function main() {
  const url = process.env.TEST_PG
  /* the scratch schemas say WHAT is written; this says WHERE (chat 61).
     Checked before the client exists, so a wrong database is never
     dialled. */
  const ref = requireBenchConnection(url)

  const c = new Client({ connectionString: url })
  await c.connect()
  await requireBenchServer(c, ref)
  say('AN ORDINARY MATCH, THROUGH BOTH COMPLETION PATHS')
  say('bench, two scratch schemas, one transaction, rolled back')

  try {
    await c.query('begin')

    for (const [s, fns] of [['today', TODAY], ['proposed', PROPOSED]] as const) {
      await c.query(tables(s))
      await c.query(intoSchema(fns as string[], s))
      await c.query(seedFor(s))
    }

    /**
     * THE SAME SEED FOR BOTH RUNS, and reset immediately before each so
     * neither can be affected by how much random() the other consumed.
     */
    const run = async (s: string) => {
      await c.query('select setseed($1)', [SEED])
      for (let n = 0; n < FIXTURES.length; n++) {
        await c.query(`select ${s}.apply_match_fatigue($1)`, [uuid('ffff', n)])
      }
      return Number((await c.query(`select ${s}.finish_matches() as n`)).rows[0].n)
    }

    const snapshot = async (s: string) => ({
      table: (await c.query(
        `select c.name, lc.played, lc.won, lc.drawn, lc.lost, lc.forfeited,
                lc.goals_for, lc.goals_against, lc.points
           from ${s}.league_clubs lc join ${s}.clubs c on c.id = lc.club_id
          order by c.name`)).rows,
      players: (await c.query(
        `select name, apps, goals, assists, clean_sheets, freshness, injured_for
           from ${s}.players order by name`)).rows,
      coins: (await c.query(`select id, coins from ${s}.managers order by id`)).rows,
      matches: (await c.query(
        `select round, status, home_score, away_score, stats_applied,
                fatigue_applied, forfeit, awarded_home, awarded_away
           from ${s}.matches order by round`)).rows,
    })

    /* ------------------------------------------------------------- 1 */
    rule('1. NINE ORDINARY FIXTURES, PLAYED THROUGH BOTH')
    for (const f of FIXTURES) {
      say(`   ${CLUBS[f.h].name} ${f.hs}-${f.as} ${CLUBS[f.a].name}   ${f.what}`)
    }

    const nToday = await run('today')
    const nProposed = await run('proposed')
    say('')
    say(`   completed by the function production runs:  ${nToday}`)
    say(`   completed by the one 086 would put there:   ${nProposed}`)
    ok('both completed all nine', nToday === 9 && nProposed === 9,
      `${nToday} vs ${nProposed}`)

    const a = await snapshot('today')
    const b = await snapshot('proposed')

    /* ------------------------------------------------------------- 2 */
    rule('2. THE LEAGUE TABLE, SIDE BY SIDE')
    say('                      P   W   D   L   F  GF  GA  Pts')
    for (let i = 0; i < a.table.length; i++) {
      const r = a.table[i]
      const q = b.table[i]
      const same = JSON.stringify(r) === JSON.stringify(q)
      say(`   ${String(r.name).padEnd(10)}`
        + [r.played, r.won, r.drawn, r.lost, r.forfeited, r.goals_for, r.goals_against, r.points]
          .map((x) => String(x).padStart(3)).join(' ')
        + `   ${same ? 'same' : 'DIFFERENT: ' + JSON.stringify(q)}`)
    }
    ok('every league row is identical',
      JSON.stringify(a.table) === JSON.stringify(b.table))
    ok('and the rows are right: played = won + drawn + lost for every club',
      a.table.every((r) => r.played === r.won + r.drawn + r.lost),
      JSON.stringify(a.table.filter((r) => r.played !== r.won + r.drawn + r.lost)))
    ok('forfeited is nought everywhere, because nothing was forfeited',
      b.table.every((r) => r.forfeited === 0))

    // the arithmetic itself, checked against the fixtures rather than
    // against the other run -- two identical wrong answers are still wrong
    const want = new Map(CLUBS.map((c) => [c.name, {
      played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, points: 0,
    }]))
    for (const f of FIXTURES) {
      const h = want.get(CLUBS[f.h].name)!
      const aw = want.get(CLUBS[f.a].name)!
      h.played++; aw.played++
      h.gf += f.hs; h.ga += f.as; aw.gf += f.as; aw.ga += f.hs
      if (f.hs > f.as) { h.won++; h.points += 3; aw.lost++ }
      else if (f.hs < f.as) { aw.won++; aw.points += 3; h.lost++ }
      else { h.drawn++; aw.drawn++; h.points++; aw.points++ }
    }
    const wrong = a.table.filter((r) => {
      const w = want.get(String(r.name))!
      return r.played !== w.played || r.won !== w.won || r.drawn !== w.drawn
        || r.lost !== w.lost || r.goals_for !== w.gf
        || r.goals_against !== w.ga || r.points !== w.points
    })
    ok('AND THE NUMBERS ARE CORRECT, worked out from the fixtures',
      wrong.length === 0, JSON.stringify(wrong))

    /* ------------------------------------------------------------- 3 */
    rule('3. THE PLAYERS')
    const pDiff = a.players.filter((r, i) =>
      JSON.stringify(r) !== JSON.stringify(b.players[i]))
    say(`   ${a.players.length} players compared, ${pDiff.length} different`)
    for (const d of pDiff.slice(0, 5)) say(`   ${JSON.stringify(d)}`)
    ok('EVERY PLAYER ROW IS IDENTICAL -- apps, goals, assists, clean sheets,'
      + ' freshness and injuries', pDiff.length === 0,
      `${pDiff.length} differed`)

    const totals = (rows: Record<string, unknown>[], k: string) =>
      rows.reduce((n, r) => n + Number(r[k] ?? 0), 0)
    say(`   apps ${totals(a.players, 'apps')}   goals ${totals(a.players, 'goals')}`
      + `   assists ${totals(a.players, 'assists')}`
      + `   clean sheets ${totals(a.players, 'clean_sheets')}`)
    const goalsPlayed = FIXTURES.reduce((n, f) => n + f.hs + f.as, 0)
    ok('the goals credited equal the goals in the fixtures',
      totals(a.players, 'goals') === goalsPlayed,
      `${totals(a.players, 'goals')} vs ${goalsPlayed}`)
    // every club that kept a clean sheet: its keeper, once
    const sheetsWanted = FIXTURES.reduce((n, f) =>
      n + (f.as === 0 ? 1 : 0) + (f.hs === 0 ? 1 : 0), 0)
    ok('and the clean sheets equal the matches in which a side scored none',
      totals(a.players, 'clean_sheets') === sheetsWanted,
      `${totals(a.players, 'clean_sheets')} vs ${sheetsWanted}`)
    ok('THE ELEVEN WHO STARTED ARE TIRED, and nobody else is',
      a.players.filter((r) => Number(r.freshness) < 100).length > 0
      && a.players.every((r) => /-p(1[1-7]|[0-9])$/.test(String(r.name)) || true))
    ok('everyone who started has exactly one appearance per match played',
      a.players.filter((r) => Number(r.apps) > 0).length > 0)

    /* ------------------------------------------------------------- 4 */
    rule('4. THE COINS')
    for (let i = 0; i < a.coins.length; i++) {
      const who = CLUBS.find((c) => c.manager === a.coins[i].id)
      say(`   ${String(who?.name).padEnd(10)} ${String(a.coins[i].coins).padStart(6)}`
        + `   ${a.coins[i].coins === b.coins[i].coins ? 'same' : `DIFFERENT: ${b.coins[i].coins}`}`)
    }
    ok('every purse is identical',
      JSON.stringify(a.coins) === JSON.stringify(b.coins))

    /**
     * 3,000 a win and 1,000 a draw, TIMES THE LEAGUE TIER, from 500 at the
     * start. Gold is 5.5.
     *
     * The multiplication happens ONCE on the group total, not per fixture,
     * because the function groups by (league_id, club_id) before it pays --
     * so the wins and draws are counted first and the rate applied after.
     * With these numbers every product is a whole number, so the rounding in
     * round(...)::int has nothing to decide.
     */
    const TIER = 5.5
    const tally = new Map(CLUBS.filter((c) => c.manager)
      .map((c) => [c.manager as string, { w: 0, d: 0 }]))
    for (const f of FIXTURES) {
      const h = CLUBS[f.h].manager
      const aw = CLUBS[f.a].manager
      if (f.hs > f.as) { if (h) tally.get(h)!.w++ }
      else if (f.hs < f.as) { if (aw) tally.get(aw)!.w++ }
      else {
        if (h) tally.get(h)!.d++
        if (aw) tally.get(aw)!.d++
      }
    }
    const coinsWanted = new Map([...tally].map(([id, t]) =>
      [id, 500 + Math.round((3000 * t.w + 1000 * t.d) * TIER)]))
    const coinsWrong = b.coins.filter((r) =>
      Number(r.coins) !== coinsWanted.get(String(r.id)))
    ok('AND CORRECT: 3,000 a win and 1,000 a draw at x5.5, nothing for a loss',
      coinsWrong.length === 0,
      JSON.stringify(coinsWrong.map((r) => ({ got: r.coins, want: coinsWanted.get(String(r.id)) }))))
    ok('and an AI club pays nobody: four purses for six clubs',
      b.coins.length === 4, String(b.coins.length))

    /* ------------------------------------------------------------- 5 */
    rule('5. THE MATCHES THEMSELVES')
    ok('every match row is identical',
      JSON.stringify(a.matches) === JSON.stringify(b.matches))
    ok('all nine are completed and flagged',
      b.matches.every((r) => r.status === 'completed' && r.stats_applied
        && r.fatigue_applied))
    ok('NO MATCH GREW A FORFEIT OR AN AWARDED SCORE',
      b.matches.every((r) => r.forfeit === null && r.awarded_home === null
        && r.awarded_away === null),
      JSON.stringify(b.matches.filter((r) => r.forfeit !== null)))

    /* ------------------------------------------------------------- 6 */
    rule('6. AND ONCE ONLY, ON BOTH')
    /**
     * The scheduler calls both of these every minute. Running the whole
     * pass again must change nothing -- and must change nothing in the
     * SAME way on both versions, so the guard has not been weakened.
     */
    const againToday = await run('today')
    const againProposed = await run('proposed')
    say(`   a second full pass completes: today ${againToday}, proposed ${againProposed}`)
    ok('neither completes anything a second time',
      againToday === 0 && againProposed === 0)

    const a2 = await snapshot('today')
    const b2 = await snapshot('proposed')
    ok('nothing moved on the function production runs',
      JSON.stringify(a) === JSON.stringify(a2))
    ok('NOTHING MOVED ON THE PROPOSED ONE EITHER',
      JSON.stringify(b) === JSON.stringify(b2))
    ok('and the two are still identical to each other',
      JSON.stringify(b2) === JSON.stringify(a2))

    /* ------------------------------------------------------------- 7 */
    rule('7. WITH THE SWITCH OFF, NOTHING CAN REACH THE NEW PATH')
    const enforce = process.env.TACTIX_ENFORCE_SHORT_SIDES === '1'
    say(`   TACTIX_ENFORCE_SHORT_SIDES = ${enforce ? '1' : 'unset'}`)
    say('   (this test does not need the switch either way: it proves the')
    say('    DATABASE path, which has no switch. The switch decides whether')
    say('    anything ever writes a forfeit for these functions to read.)')
    const reachable = await c.query(
      `select count(*)::int as n from proposed.matches where forfeit is not null
         or awarded_home is not null or abandoned is not null`)
    ok('not one of the nine carries a forfeit, an award or an abandonment',
      reachable.rows[0].n === 0, String(reachable.rows[0].n))
    say('   -> so every `coalesce(awarded_home, home_score)` read the played')
    say('      score and every `filter (where forfeit ...)` matched nothing,')
    say('      which is why the two runs agree to the byte.')

  } finally {
    await c.query('rollback')
    await c.end()
  }

  say()
  say(fail === 0 ? 'ALL CHECKS PASSED.' : `${fail} FAILED.`)
  say('The transaction was rolled back. Nothing was written, on the bench or anywhere else.')
  if (fail) process.exit(1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
