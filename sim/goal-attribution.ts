/**
 * Tactix FM — a goal belongs to the man who scored it (100)
 *
 *   npx --yes tsx sim/goal-attribution.ts
 *   npx --yes tsx sim/goal-attribution.ts restore              (after a crash)
 *   npx --yes tsx sim/goal-attribution.ts --keep-stats-columns
 *
 * THE DEFECT THIS EXISTS FOR. apply_match_fatigue credits goals, assists and
 * clean sheets by the player's CURRENT club_id -- and for the clean sheet, by
 * his CURRENT squad_role as well. The pass runs on a tick AFTER the final
 * whistle, so a transfer completing in that gap moves him out of both clubs,
 * the row matches nothing, and the goal is never credited. Silently and
 * permanently: no error, no alert, nothing on any leaderboard to say a goal
 * is missing from it. Sixteen transfers completed on production in a
 * four-hour window on 12 November 2026.
 *
 * It is the same mechanism Release A.1 (099) fixed for cards, in a different
 * function, and this is its own release.
 *
 * WHY THIS IS NOT CIRCULAR. The same fixture, the same commentary and the same
 * players are processed TWICE: once with 086's definition installed and once
 * with 100's, swapped on the connection between the two runs. 086 is REQUIRED
 * to lose the goal, the assist and the clean sheet, and 100 to keep them. A
 * fix that changed nothing would fail here, and so would one that changed the
 * ordinary no-transfer case -- which is checked by processing it under both
 * definitions and demanding the stats agree exactly, down to the counts the
 * four untouched blocks return.
 *
 * THE BENCH ONLY (zmbyehqbmvbooxrhxhkw). The address is checked before the
 * client is built and the cluster that answers is checked before the first
 * write. Every row touched -- the fixture, and every player of the three
 * clubs involved -- is recorded to .goal-attribution/ BEFORE anything is
 * written, restored in a `finally`, on Ctrl-C, or afterwards with `restore`,
 * and read back field by field.
 *
 * THE ONE WRITE THAT COMES BEFORE THE RECORDING, and why. The bench's
 * `players` table has no goals, assists or clean_sheets columns: migration 034
 * was never applied there, which means the installed apply_match_fatigue
 * cannot run on the bench at all -- plpgsql plans a statement on first
 * execution, so the function exists and raises `column "goals" does not
 * exist` the moment it is called. The rows cannot be recorded before the
 * columns exist, so 034's three `add column if not exists` statements run
 * first; which of them actually added anything is recorded, and in the
 * `finally` exactly those are dropped again, leaving the bench as it was
 * found. `--keep-stats-columns` leaves them in place instead, which is the
 * better long-term state for the bench but is not this harness's decision.
 */
import { Client } from 'pg'
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

const SAVE = '.goal-attribution/before.json'
const RESTORE_ONLY = process.argv.includes('restore')
const KEEP_COLUMNS = process.argv.includes('--keep-stats-columns')

function env() {
  for (const f of ['.env.test.local', '.env.local']) {
    let t = ''
    try { t = readFileSync(f, 'utf8') } catch { continue }
    for (const line of t.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
let pass = 0
const fail: string[] = []
const ok = (what: string, cond: boolean, detail = '') => {
  if (cond) { pass++; say(`   PASS  ${what}${detail ? `  (${detail})` : ''}`) }
  else { fail.push(what); say(`   FAIL  ${what}${detail ? `  (${detail})` : ''}`) }
}

type Row = Record<string, unknown>
const j = (v: unknown) => JSON.stringify(v)
const n = (v: unknown) => Number(v)

/* ------------------------------------------------------------------ *
 *  THE TWO DEFINITIONS, READ FROM THE MIGRATIONS THEMSELVES
 * ------------------------------------------------------------------ */
const FN = 'apply_match_fatigue'

/**
 * 086 and 100 both close the body with `$function$;` on its own line. Older
 * definitions of this function (023, 054) use a different delimiter and are
 * deliberately not found: this harness compares the two definitions that
 * matter, and a file it cannot read cleanly must not be silently half-read.
 */
function definitionIn(file: string): string | null {
  const t = readFileSync(`supabase/migrations/${file}`, 'utf8').replace(/\r\n/g, '\n')
  const head = `create or replace function public.${FN}`
  const a = t.indexOf(head)
  if (a < 0) return null
  const b = t.indexOf('\n$function$;\n', a)
  if (b < 0) return null
  return t.slice(a, b + '\n$function$;\n'.length)
}

/** The body as Postgres will store it, for comparing against pg_proc. */
function bodyOf(sql: string): string {
  return sql.slice(sql.indexOf('as $function$') + 'as $function$'.length,
    sql.lastIndexOf('$function$;'))
}

/**
 * THE NEWEST MIGRATION THAT DEFINES IT, not a file named by hand.
 *
 * 099's harness learned this the hard way: an earlier version restored a
 * function from a file named in the source, and when a later migration changed
 * that function every run silently downgraded the bench to a definition three
 * migrations old. So the file is found, never named.
 */
function newestDefining(): { file: string; sql: string } {
  const files = readdirSync('supabase/migrations')
    .filter((f) => f.endsWith('.sql')).sort()
  for (let i = files.length - 1; i >= 0; i--) {
    const sql = definitionIn(files[i])
    if (sql) return { file: files[i], sql }
  }
  throw new Error(`no migration defines ${FN}`)
}

function fileDefining(prefix: string): { file: string; sql: string } {
  const file = readdirSync('supabase/migrations')
    .filter((f) => f.startsWith(prefix) && f.endsWith('.sql')).sort().pop()
  if (!file) throw new Error(`no migration starts with ${prefix}`)
  const sql = definitionIn(file)
  if (!sql) throw new Error(`${file} does not define ${FN}`)
  return { file, sql }
}

/** 100 also adds a helper, which has to be installed before 100 will run. */
function helperIn(file: string): string {
  const t = readFileSync(`supabase/migrations/${file}`, 'utf8').replace(/\r\n/g, '\n')
  const head = 'create or replace function public.started_the_match'
  const a = t.indexOf(head)
  if (a < 0) throw new Error(`${file} does not define started_the_match`)
  const b = t.indexOf('\n$fn$;\n', a)
  if (b < 0) throw new Error(`${file}: cannot find the end of started_the_match`)
  return t.slice(a, b + '\n$fn$;\n'.length)
}

/* ------------------------------------------------------------------ *
 *  RECORDING AND PUTTING BACK
 * ------------------------------------------------------------------ */
interface Saved {
  match: Row
  players: Row[]
  unrelated: Row[]
  installed: string
  addedColumns: string[]
}

/** Everything this run can change on a player row. */
const PFIELDS = ['club_id', 'name', 'squad_role', 'position',
  'goals', 'assists', 'clean_sheets', 'apps', 'freshness', 'injured_for']
/** The three the fix is about, compared on their own where randomness is not. */
const STAT = ['goals', 'assists', 'clean_sheets']
const MATCH_FIELDS = ['status', 'fatigue_applied', 'commentary', 'match_stats',
  'home_score', 'away_score', 'lineup_before', 'match_date', 'is_friendly',
  'league_id', 'forfeit']

/** 034's three statements, verbatim, and the columns they add. */
const STATS_COLUMNS = ['goals', 'assists', 'clean_sheets']
const ADD_COLUMN = (c: string) =>
  `alter table players add column if not exists ${c} integer not null default 0`

/**
 * EVERY JSONB VALUE GOES BACK AS TEXT WITH AN EXPLICIT CAST, and that is not
 * tidiness. node-postgres serialises a JavaScript ARRAY as a Postgres array
 * literal, so an empty jsonb of `[]` is written into the column as `{}` -- an
 * object, not an empty list, which `jsonb_array_length` will not even read.
 * On 099 that corrupted all 61 recorded rows on the restore's first run and
 * the field-for-field read-back is the only reason anybody knew. A plain
 * object survives because pg falls through to JSON.stringify for those; an
 * array does not. So: stringify, and say ::jsonb.
 */
const jsonb = (v: unknown) => (v === null || v === undefined ? null : JSON.stringify(v))

async function putBackPlayers(db: Client, players: Row[]) {
  for (const p of players) {
    await db.query(
      `update players set club_id = $2, name = $3, squad_role = $4, position = $5,
         goals = $6, assists = $7, clean_sheets = $8, apps = $9,
         freshness = $10, injured_for = $11
       where id = $1`,
      [p.id, p.club_id, p.name, p.squad_role, p.position, p.goals, p.assists,
        p.clean_sheets, p.apps, p.freshness, p.injured_for])
  }
}

async function putBack(db: Client, s: Saved) {
  await db.query(
    `update matches set status = $2, fatigue_applied = $3, commentary = $4::jsonb,
       match_stats = $5::jsonb, home_score = $6, away_score = $7,
       lineup_before = $8::jsonb, match_date = $9, is_friendly = $10,
       league_id = $11, forfeit = $12
     where id = $1`,
    [s.match.id, s.match.status, s.match.fatigue_applied,
      jsonb(s.match.commentary), jsonb(s.match.match_stats),
      s.match.home_score, s.match.away_score, jsonb(s.match.lineup_before),
      s.match.match_date, s.match.is_friendly, s.match.league_id, s.match.forfeit])

  await putBackPlayers(db, s.players)

  /* the definition the bench should be left with: the newest migration's */
  const newest = newestDefining()
  try { await db.query(helperIn(newest.file)) } catch { /* not every file has one */ }
  await db.query(newest.sql)
}

/**
 * The columns this run created, and only those. Dropped last of all, after
 * the row restore has been read back -- the read-back needs them.
 */
async function dropAdded(db: Client, added: string[]) {
  for (const c of added) {
    if (!STATS_COLUMNS.includes(c)) throw new Error(`refusing to drop ${c}`)
    await db.query(`alter table players drop column if exists ${c}`)
  }
}

/* ------------------------------------------------------------------ *
 *  THE RUN
 * ------------------------------------------------------------------ */
async function main() {
  env()
  const PG = process.env.TEST_PG
  const ref = requireBenchConnection(PG)
  const db = new Client({ connectionString: PG, ssl: { rejectUnauthorized: false } })
  await db.connect()
  await requireBenchServer(db, ref)

  if (RESTORE_ONLY) {
    if (!existsSync(SAVE)) { say('nothing recorded to put back'); await db.end(); return }
    const s = JSON.parse(readFileSync(SAVE, 'utf8')) as Saved
    await putBack(db, s)
    await dropAdded(db, KEEP_COLUMNS ? [] : (s.addedColumns ?? []))
    say('put back from the recording')
    await db.end()
    return
  }

  let saved: Saved | null = null
  /**
   * Tracked OUTSIDE `saved`, because the columns go on before the rows can be
   * recorded and a failure in between -- the first run of this harness threw
   * on a squad-size check right there -- must still put them back.
   */
  let added: string[] = []
  const restore = async () => {
    if (saved) { await putBack(db, saved); say('\nput back.') }
  }
  process.on('SIGINT', async () => {
    await restore()
    await dropAdded(db, KEEP_COLUMNS ? [] : added)
    await db.end()
    process.exit(130)
  })

  try {
    /* ------------- 034's columns, before anything can be read ------------- */
    rule('the three columns 034 adds, which this bench has never had')
    const present = (await db.query(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'players'
          and column_name = any($1::text[])`, [STATS_COLUMNS]))
      .rows.map((r) => String((r as Row).column_name))
    const addedColumns = STATS_COLUMNS.filter((c) => !present.includes(c))
    say(`   already there: ${present.length ? present.join(', ') : 'none'}`)
    say(`   added by this run: ${addedColumns.length ? addedColumns.join(', ') : 'none'}`)
    for (const c of addedColumns) {
      await db.query(ADD_COLUMN(c))
      added = [...added, c]
    }
    if (addedColumns.length) {
      say(`   -> ${FN} as installed cannot run on a bench without these: plpgsql`)
      say('      plans a statement on first execution, so the function exists and')
      say('      raises `column "goals" does not exist` the moment it is called.')
      say(`   -> they will be dropped again in the finally${KEEP_COLUMNS
        ? ' -- EXCEPT that --keep-stats-columns was passed, so they stay' : ''}`)
    }

    /* ---------------- choose the football ---------------- */
    rule('the fixture, the squads and the third club')

    const mres = await db.query(
      `select m.* from matches m
        where m.status = 'completed'
          and m.league_id is not null
          and coalesce(m.is_friendly, false) = false
        order by m.match_date desc limit 1`)
    if (!mres.rows.length) throw new Error('no completed league fixture to work with')
    const M = mres.rows[0] as Row
    const H = M.home_club_id as string
    const A = M.away_club_id as string

    /**
     * THE TEAM SHEET IS STAGED, because the bench's completed fixtures were
     * written as data and never played, so none of them carries one. On
     * production lineup_before is written by playMatch at kickoff and never
     * cleared; here it is built from the two squads, recorded as null, and put
     * back. The shape is the one playMatch writes:
     *   { home: { xi: [...], bench: [...] }, away: { ... } }
     *
     * The keepers are placed deliberately rather than by id order: one in the
     * xi, one on the bench. That is the whole of the clean-sheet case.
     */
    const squadOf = async (club: string, gk: boolean) => (await db.query(
      `select id from players where club_id = $1 and position ${gk ? '=' : '<>'} 'GK'
        order by id`, [club])).rows.map((r) => (r as Row).id as string)

    const homeGKs = await squadOf(H, true)
    const homeOut = await squadOf(H, false)
    const awayGKs = await squadOf(A, true)
    const awayOut = await squadOf(A, false)
    if (!homeGKs.length || !awayGKs.length) throw new Error('a club with no keeper')
    /**
     * Eleven on each sheet, and the home bench must reach its eleventh
     * outfielder because that man is the substitute who scores. The bench
     * beyond him is padding and may be short.
     */
    if (homeOut.length < 11 || awayOut.length < 10) {
      throw new Error(`squads too small: home ${homeOut.length} outfielders +`
        + ` ${homeGKs.length} keeper(s), away ${awayOut.length} + ${awayGKs.length}`)
    }

    const P_GK = homeGKs[0]
    const P_GK2 = homeGKs[1] ?? null
    const A_GK = awayGKs[0]
    const STAGED_LINEUP = {
      home: {
        xi: [P_GK, ...homeOut.slice(0, 10)],
        bench: [...(P_GK2 ? [P_GK2] : []), ...homeOut.slice(10, 16)],
      },
      away: { xi: [A_GK, ...awayOut.slice(0, 10)], bench: awayOut.slice(10, 17) },
    }
    const P_SCORER = homeOut[0]
    const P_ASSIST = homeOut[1]
    const P_NAMED = homeOut[2]
    const P_BENCH = homeOut[10]          /* on the sheet's bench: a substitute */

    const third = await db.query(
      `select c.id from clubs c join players p on p.club_id = c.id
        where c.id <> $1 and c.id <> $2
        group by c.id having count(p.id) > 5 order by c.id limit 1`, [H, A])
    if (!third.rows.length) throw new Error('no third club with a squad')
    const C = (third.rows[0] as Row).id as string

    const outsider = await db.query(
      `select id from players where club_id = $1 order by id limit 1`, [C])
    const P_OUT = (outsider.rows[0] as Row).id as string

    /**
     * A NAME NOBODY ELSE HAS. The name fallback is the branch 083 kept for
     * every event recorded before it, and it has the same defect. The bench
     * holds seven players called "Player 1", so testing that branch against a
     * real name would prove nothing at all: the sentinel is unique by
     * construction, recorded, and put back.
     */
    const SENTINEL = `zz-100-${randomUUID().slice(0, 8)}`

    say(`   fixture   ${String(M.id)}  ${String(M.match_date)}`)
    say(`   home ${H}   away ${A}   third club ${C}`)
    say(`   scorer (xi)        ${P_SCORER}`)
    say(`   assister (xi)      ${P_ASSIST}`)
    say(`   named only (xi)    ${P_NAMED}  as "${SENTINEL}"`)
    say(`   substitute (bench) ${P_BENCH}`)
    say(`   keeper, in the xi  ${P_GK}`)
    say(`   keeper, on the bench ${P_GK2 ?? '(this club has only one keeper)'}`)
    say(`   away keeper        ${A_GK}`)
    say(`   outsider (third club, on no sheet) ${P_OUT}`)

    /* ---------------- record, before any row is written ---------------- */
    const cast = [P_SCORER, P_ASSIST, P_NAMED, P_BENCH, P_GK, A_GK, P_OUT]
      .concat(P_GK2 ? [P_GK2] : [])
    const playersBefore = (await db.query(
      `select id, ${PFIELDS.join(',')} from players
        where club_id = any($1::uuid[]) or id = any($2::uuid[]) order by id`,
      [[H, A, C], cast])).rows as Row[]
    const unrelated = (await db.query(
      `select id, ${PFIELDS.join(',')} from players
        where club_id is not null and club_id <> all($1::uuid[])
        order by id limit 40`, [[H, A, C]])).rows as Row[]
    const installed = (await db.query(
      `select p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = $1`, [FN])).rows[0]?.prosrc as string

    saved = { match: M, players: playersBefore, unrelated, installed, addedColumns }
    mkdirSync('.goal-attribution', { recursive: true })
    writeFileSync(SAVE, JSON.stringify(saved, null, 1))
    say(`\n   recorded ${playersBefore.length} player row(s) and the fixture to ${SAVE}`)

    const OLD = fileDefining('086')
    const NEW = fileDefining('100')
    say(`   old definition from ${OLD.file}`)
    say(`   new definition from ${NEW.file}`)
    ok('the bench is running 086 to begin with, body for body',
      installed.replace(/\r/g, '') === bodyOf(OLD.sql),
      installed.replace(/\r/g, '') === bodyOf(OLD.sql)
        ? `${bodyOf(OLD.sql).length} characters`
        : `installed ${installed.replace(/\r/g, '').length}, `
          + `${OLD.file} ${bodyOf(OLD.sql).length}`)

    /* ---------------- the staging ---------------- */
    /**
     * Five home goals, and the fixture says 5-0 so the HOME keeper earns the
     * clean sheet and the away keeper does not.
     *
     *   2 to the scorer    one open play, one penalty -- both count
     *   1 to the named man no playerId at all: the pre-083 branch
     *   1 to the substitute on the sheet's bench, not in the xi
     *   1 to the outsider  at a third club and on no sheet: never credited,
     *                      which is the same shape as an awarded goal
     *
     * and one own goal, which has never counted and still must not.
     */
    const COMMENTARY = [
      { minute: 9, type: 'goal', team: 'home', playerId: P_SCORER, player: 'scorer',
        assistId: P_ASSIST, assist: 'assister', commentary: 'Tucked away.' },
      { minute: 24, type: 'penalty_goal', team: 'home', playerId: P_SCORER,
        player: 'scorer', commentary: 'From the spot.' },
      { minute: 38, type: 'goal', team: 'home', player: SENTINEL,
        commentary: 'An event from before the engine wrote rows.' },
      { minute: 61, type: 'goal', team: 'home', playerId: P_BENCH,
        player: 'substitute', commentary: 'Off the bench and in.' },
      { minute: 74, type: 'goal', team: 'home', playerId: P_OUT, player: 'outsider',
        commentary: 'A goal for a man who was not here.' },
      { minute: 82, type: 'own_goal', team: 'home', playerId: P_SCORER,
        player: 'scorer', commentary: 'Into his own net.' },
    ]

    /** Back to the recorded state, so every case starts from the same place. */
    const reset = async () => { await putBackPlayers(db, saved!.players) }

    const stage = async (sheet: unknown = STAGED_LINEUP) => {
      await db.query('update players set name = $2 where id = $1', [P_NAMED, SENTINEL])
      await db.query(
        `update players set squad_role = 'Starting XI' where id = $1`, [P_GK])
      if (P_GK2) {
        await db.query(`update players set squad_role = 'Bench' where id = $1`, [P_GK2])
      }
      await db.query(
        `update matches set commentary = $2::jsonb, fatigue_applied = false,
           status = 'completed', lineup_before = $3::jsonb, home_score = 5,
           away_score = 0, forfeit = null where id = $1`,
        [M.id, JSON.stringify(COMMENTARY), sheet === null ? null : JSON.stringify(sheet)])
    }

    const moveOut = async () => {
      await db.query('update players set club_id = $2 where id = any($1::uuid[])',
        [[P_SCORER, P_ASSIST, P_NAMED, P_BENCH, P_GK], C])
    }

    const run = async () => (await db.query(
      `select ${FN}($1) as r`, [M.id])).rows[0].r as Record<string, unknown>

    const statOf = async (id: string) => (await db.query(
      `select ${STAT.join(',')} from players where id = $1`, [id])).rows[0] as Row

    /** Every player of the three clubs, stats only: the strong equality check. */
    const statsAll = async () => (await db.query(
      `select id, ${STAT.join(',')} from players
        where club_id = any($1::uuid[]) or id = any($2::uuid[]) order by id`,
      [[H, A, C], cast])).rows as Row[]

    const installHelper = async (file: string) => { await db.query(helperIn(file)) }

    /* ============================================================ *
     * 1. THE DEFECT, UNDER THE DEFINITION THAT IS LIVE TODAY
     * ============================================================ */
    rule('1. 086, with five men transferred out before the tick')
    await db.query(OLD.sql)
    await reset(); await stage(); await moveOut()
    const r086 = await run()
    say(`   the pass returned ${j(r086)}`)
    const g086 = await statOf(P_SCORER)
    const a086 = await statOf(P_ASSIST)
    const nm086 = await statOf(P_NAMED)
    const b086 = await statOf(P_BENCH)
    const k086 = await statOf(P_GK)
    ok('086 LOSES both of the scorer\'s goals', n(g086.goals) === 0,
      `goals ${g086.goals}`)
    ok('086 LOSES the assist', n(a086.assists) === 0, `assists ${a086.assists}`)
    ok('086 LOSES the goal credited by name', n(nm086.goals) === 0,
      `goals ${nm086.goals}`)
    ok('086 LOSES the substitute\'s goal', n(b086.goals) === 0, `goals ${b086.goals}`)
    ok('086 LOSES the keeper\'s clean sheet', n(k086.clean_sheets) === 0,
      `clean sheets ${k086.clean_sheets}`)
    say('   -> this is the defect, reproduced. Four goals, an assist and a')
    say('      clean sheet, silently gone from six players\' records.')

    /* ============================================================ *
     * 2. THE SAME FOOTBALL UNDER 100
     * ============================================================ */
    rule('2. 100, the same fixture, the same transfer')
    await installHelper(NEW.file)
    await db.query(NEW.sql)
    await reset(); await stage(); await moveOut()
    const r100 = await run()
    say(`   the pass returned ${j(r100)}`)
    const g100 = await statOf(P_SCORER)
    const a100 = await statOf(P_ASSIST)
    const nm100 = await statOf(P_NAMED)
    const b100 = await statOf(P_BENCH)
    const k100 = await statOf(P_GK)
    const k2100 = P_GK2 ? await statOf(P_GK2) : null
    const ak100 = await statOf(A_GK)
    const o100 = await statOf(P_OUT)
    ok('the scorer keeps both goals, open play and penalty', n(g100.goals) === 2,
      `goals ${g100.goals}`)
    ok('and the own goal is still not one of them', n(g100.goals) === 2)
    ok('the assister keeps his assist', n(a100.assists) === 1,
      `assists ${a100.assists}`)
    ok('the goal credited by name alone is kept too', n(nm100.goals) === 1,
      `goals ${nm100.goals}`)
    ok('the substitute who came on and scored is credited', n(b100.goals) === 1,
      `goals ${b100.goals}`)
    ok('the keeper who started keeps his clean sheet', n(k100.clean_sheets) === 1,
      `clean sheets ${k100.clean_sheets}`)
    if (k2100) {
      ok('the keeper who sat on the bench gets none', n(k2100.clean_sheets) === 0,
        `clean sheets ${k2100.clean_sheets}`)
    }
    ok('the away keeper, whose side conceded five, gets none',
      n(ak100.clean_sheets) === 0, `clean sheets ${ak100.clean_sheets}`)
    ok('a goal named for a man at neither club and on no sheet is still ignored',
      n(o100.goals) === 0 && n(o100.assists) === 0 && n(o100.clean_sheets) === 0,
      `goals ${o100.goals}, assists ${o100.assists}`)

    /* ============================================================ *
     * 3. NO DUPLICATES ON A SECOND TICK
     * ============================================================ */
    rule('3. the pass runs again, as a retry would')
    const again = await run()
    say(`   the pass returned ${j(again)}`)
    ok('the second run claims nothing', again.alreadyDone === true)
    ok('the scorer is unchanged', n((await statOf(P_SCORER)).goals) === 2)
    ok('the assister is unchanged', n((await statOf(P_ASSIST)).assists) === 1)
    ok('the keeper is unchanged', n((await statOf(P_GK)).clean_sheets) === 1)

    /* ============================================================ *
     * 4. A TRANSFER AFTER PROCESSING CHANGES NOTHING
     * ============================================================ */
    rule('4. the transfer lands AFTER the pass has run')
    await reset(); await stage()
    await run()                                  /* processed while still at home */
    const beforeMove = [await statOf(P_SCORER), await statOf(P_ASSIST),
      await statOf(P_GK)]
    await moveOut()                              /* now they leave */
    const afterMove = [await statOf(P_SCORER), await statOf(P_ASSIST),
      await statOf(P_GK)]
    ok('the record follows the player out of the club', j(beforeMove) === j(afterMove))
    ok('and it is the right record',
      n(afterMove[0].goals) === 2 && n(afterMove[1].assists) === 1
      && n(afterMove[2].clean_sheets) === 1,
      `${afterMove[0].goals}, ${afterMove[1].assists}, ${afterMove[2].clean_sheets}`)

    /* ============================================================ *
     * 5. THE ORDINARY CASE IS UNTOUCHED
     * ============================================================ *
     * Every player of all three clubs, compared row for row.
     *
     * `tired` and `rested` are row counts over deterministic predicates, so
     * the two definitions must return the same ones from the same starting
     * state -- which is what proves the four squad-wide blocks are unchanged
     * in effect as well as in text. `hurt` and `recovering` are not compared:
     * the injury roll is random by design, and `recovering` counts the men it
     * just injured.
     */
    rule('5. nobody transfers: 086 and 100 must agree exactly')
    await db.query(OLD.sql)
    await reset(); await stage()
    const plain086run = await run()
    const plain086 = await statsAll()
    await db.query(NEW.sql)
    await reset(); await stage()
    const plain100run = await run()
    const plain100 = await statsAll()
    ok('the two definitions produce identical goals, assists and clean sheets',
      j(plain086) === j(plain100), `${plain086.length} player row(s) compared`)
    ok('and the untouched blocks still report the same counts',
      n(plain086run.tired) === n(plain100run.tired)
      && n(plain086run.rested) === n(plain100run.rested),
      `tired ${plain086run.tired}/${plain100run.tired},`
      + ` rested ${plain086run.rested}/${plain100run.rested}`)
    const nonZero = plain100.filter((p) => STAT.some((f) => n(p[f]) > 0))
    ok('and it is not vacuous: somebody was credited', nonZero.length >= 5,
      `${nonZero.length} player row(s) carry a goal, an assist or a clean sheet`)

    /* ============================================================ *
     * 6. A FIXTURE WITH NO TEAM SHEET FALLS BACK TO THE CLUB
     * ============================================================ */
    rule('6. a fixture with no team sheet at all')
    await reset(); await stage(null)
    await run()
    ok('with no sheet and no transfer, the club test still credits the goals',
      n((await statOf(P_SCORER)).goals) === 2
      && n((await statOf(P_ASSIST)).assists) === 1
      && n((await statOf(P_NAMED)).goals) === 1
      && n((await statOf(P_BENCH)).goals) === 1)
    ok('and the keeper in the Starting XI role still gets the clean sheet',
      n((await statOf(P_GK)).clean_sheets) === 1)
    await reset(); await stage(null); await moveOut()
    await run()
    ok('with no sheet AND a transfer, 100 loses exactly what 086 loses',
      n((await statOf(P_SCORER)).goals) === 0
      && n((await statOf(P_GK)).clean_sheets) === 0,
      'no sheet means no evidence; the fallback is the old behaviour, unchanged')

    /* ============================================================ *
     * 7. WHAT THE STRICT SUPERSET COSTS, MEASURED
     * ============================================================ *
     * The clean sheet keeps `club + squad_role` as an alternative, so a
     * keeper promoted into the XI after the whistle still collects a clean
     * sheet he played no part in. That is TODAY's behaviour, kept on purpose
     * so no keeper's total can go down -- and asserted here so that taking it
     * away later is a visible change rather than a surprise.
     */
    if (P_GK2) {
      rule('7. the keeper who did not play, before and after')
      await db.query(OLD.sql)
      await reset(); await stage()
      await db.query(`update players set squad_role = 'Starting XI' where id = $1`, [P_GK2])
      await moveOut()
      await run()
      const was = [await statOf(P_GK), await statOf(P_GK2)]
      ok('086 gives the clean sheet to the keeper who did NOT play',
        n(was[0].clean_sheets) === 0 && n(was[1].clean_sheets) === 1,
        `played ${was[0].clean_sheets}, did not play ${was[1].clean_sheets}`)

      await db.query(NEW.sql)
      await reset(); await stage()
      await db.query(`update players set squad_role = 'Starting XI' where id = $1`, [P_GK2])
      await moveOut()
      await run()
      const now = [await statOf(P_GK), await statOf(P_GK2)]
      ok('100 gives it to the man who played', n(now[0].clean_sheets) === 1,
        `clean sheets ${now[0].clean_sheets}`)
      ok('AND leaves the stale credit where it was -- the superset\'s cost,'
        + ' deliberate', n(now[1].clean_sheets) === 1,
        `the man who did not play still has ${now[1].clean_sheets};`
        + ' the header of 100 has the one line that would take it off')
    } else {
      say('\n7. skipped: this home club has only one keeper, so the stale credit')
      say('   cannot be staged on this fixture.')
    }

    /* the fixture as the pass found it, to prove the pass changed none of it */
    await db.query(NEW.sql)
    await reset(); await stage()
    const preRun = (await db.query(
      `select ${MATCH_FIELDS.join(',')} from matches where id = $1`, [M.id])).rows[0] as Row
    await run()

    /* ============================================================ *
     * 8. NOTHING ELSE MOVED
     * ============================================================ */
    rule('8. the match, and everybody not involved')
    const nowM = (await db.query(
      `select ${MATCH_FIELDS.join(',')} from matches where id = $1`, [M.id])).rows[0] as Row
    const changed = MATCH_FIELDS.filter((f) => f !== 'fatigue_applied'
      && j(nowM[f]) !== j(preRun[f]))
    ok('the pass changed nothing on the fixture but its own claim',
      changed.length === 0, changed.length ? changed.join(', ') : 'score, status, '
        + 'commentary, statistics, sheet, forfeit and date all identical')
    ok('and the claim is the one thing it did change',
      nowM.fatigue_applied === true && preRun.fatigue_applied === false)
    const unrelatedNow = (await db.query(
      `select id, ${PFIELDS.join(',')} from players where id = any($1::uuid[])
        order by id`, [unrelated.map((p) => p.id)])).rows as Row[]
    ok('no player outside the three clubs was touched -- stats, apps, freshness'
      + ' or fitness', j(unrelatedNow) === j(unrelated), `${unrelated.length} checked`)

    /* ============================================================ *
     * 9. WHAT IS INSTALLED WHEN THIS FINISHES
     * ============================================================ */
    rule('9. the definition this leaves on the bench')
    const newest = newestDefining()
    await installHelper(newest.file)
    await db.query(newest.sql)
    const live = (await db.query(
      `select p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = $1`, [FN])).rows[0].prosrc as string
    ok(`the bench is left running ${newest.file}`,
      live.replace(/\r/g, '') === bodyOf(newest.sql),
      live.replace(/\r/g, '') === bodyOf(newest.sql) ? newest.file
        : 'the installed body differs from the migration')
    const helperLive = (await db.query(
      `select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'started_the_match'`))
      .rows[0] as Row
    ok('and the helper 100 needs is installed beside it', n(helperLive.n) === 1)
  } finally {
    await restore()
    /* read it back rather than trusting the writes -- and BEFORE the columns go */
    if (saved) {
      const m = (await db.query(
        `select ${MATCH_FIELDS.join(',')} from matches where id = $1`,
        [saved.match.id])).rows[0] as Row
      const back = MATCH_FIELDS.every((f) => j(m[f]) === j(saved!.match[f]))
      ok('the fixture is back as it was, field for field', back,
        back ? '' : MATCH_FIELDS.filter((f) => j(m[f]) !== j(saved!.match[f])).join(', '))
      const ps = (await db.query(
        `select id, ${PFIELDS.join(',')} from players where id = any($1::uuid[])
          order by id`, [saved.players.map((p) => p.id)])).rows as Row[]
      ok('every recorded player is back as they were, field for field',
        j(ps) === j(saved.players), `${saved.players.length} player row(s)`)
    }
    if (!KEEP_COLUMNS && added.length) {
      await dropAdded(db, added)
      say(`\nthe columns this run added are dropped again: ${added.join(', ')}.`)
      say('The bench is as it was found -- which means apply_match_fatigue still')
      say('cannot run there. Applying 034 to the bench for good is Ola\'s call;')
      say('--keep-stats-columns does it.')
    }
    await db.end()
  }

  say()
  say(fail.length === 0
    ? `ALL ${pass} CHECKS PASSED.`
    : `${pass} passed, ${fail.length} FAILED:\n  - ${fail.join('\n  - ')}`)
  process.exit(fail.length === 0 ? 0 : 1)
}

main().catch((e) => { console.error('\nFAILED:', e); process.exit(1) })
