/**
 * Tactix FM — a goal belongs to the man who scored it (100)
 *
 *   npx --yes tsx sim/goal-attribution.ts
 *   npx --yes tsx sim/goal-attribution.ts restore              (after a crash)
 *   npx --yes tsx sim/goal-attribution.ts --keep-stats-columns
 *
 * THE DEFECT THIS EXISTS FOR. apply_match_fatigue credits goals, assists and
 * clean sheets by the player's CURRENT club_id -- and the clean sheet by his
 * CURRENT squad_role as well. The pass runs on a tick AFTER the final whistle,
 * so a transfer completing in that gap moves him out of both clubs, the row
 * matches nothing, and the goal is never credited. Silently and permanently:
 * no error, no alert, nothing on any leaderboard to say a goal is missing from
 * it. Sixteen transfers completed on production in a four-hour window on 12
 * November 2026.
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
 * AND THE CASES THAT ARE NOT ABOUT LOSING A GOAL BUT GIVING IT TO THE WRONG
 * MAN: a transferred scorer and assister with a same-named replacement at the
 * old club, a legacy name-only event with a same-named player now at the club
 * (where 086 credits the replacement and 100 credits the man on the sheet), a
 * genuinely ambiguous name-only event that must go to nobody and be reported,
 * and a keeper promoted into the XI after the whistle who must get nothing.
 *
 * THE BENCH ONLY (zmbyehqbmvbooxrhxhkw). The address is checked before the
 * client is built and the cluster that answers is checked before the first
 * write.
 *
 * WHAT THIS RUN LEAVES BEHIND, exactly:
 *
 *   DATA -- restored. Every row it can touch (the fixture, and every player of
 *   the three clubs involved) is recorded to .goal-attribution/ BEFORE
 *   anything is written, put back in a `finally`, on Ctrl-C, or afterwards
 *   with `restore`, and then READ BACK field by field and reported.
 *
 *   FUNCTIONS -- changed. It leaves the NEWEST migration's apply_match_fatigue
 *   installed, and started_the_match beside it, as 099's harness does for its
 *   own function. The bench is a rehearsal database and that is the point of
 *   it; production is untouched either way.
 *
 *   SCHEMA -- restored by default. See the next paragraph.
 *
 * THE THREE COLUMNS, AND THE ONE WRITE THAT COMES BEFORE THE RECORDING. The
 * bench's `players` table has no goals, assists or clean_sheets columns, so
 * apply_match_fatigue cannot run against the bench's own tables at all:
 * plpgsql plans a statement on first execution, so the function exists and
 * raises `column p.goals does not exist` the moment it is called. That is a
 * fact about the bench state inspected on 13 November 2026 and nothing more --
 * in particular it says nothing about harnesses that build their own scratch
 * schema and apply migrations into it (sim/abandoned.ts and
 * sim/ordinary-matches-unchanged.ts do exactly that, and both pass).
 *
 * The rows cannot be recorded before the columns exist, so the three
 * `add column if not exists` statements run first -- those three statements
 * only, NOT the rest of migration 034, which also replaces the function.
 * Which of them actually added anything is recorded, and in the `finally`
 * exactly those are dropped again. `--keep-stats-columns` leaves them in
 * place for a later run instead; that is not an application of 034 either,
 * and it is not the default.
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
const num = (v: unknown) => Number(v)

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

/**
 * 100 also adds a helper, which has to be installed before 100 will run.
 *
 * THE REVOKE AND THE GRANT COME WITH IT, and that is not tidiness either. A
 * NEW function is created with EXECUTE to PUBLIC, which is how Postgres makes
 * them; the migration takes that away on the next two lines. An earlier
 * version of this function stopped at the body, so the bench ended up with
 * started_the_match executable by `anon` and `authenticated` -- a definition
 * the migration would never have produced. It was found by taking the capture
 * described in 100's header against the bench and reading the grants column,
 * which is the whole argument for taking captures.
 *
 * apply_match_fatigue needs no such care: `create or replace` on a function
 * that already exists keeps the grants that are on it.
 */
function helperIn(file: string): string | null {
  const t = readFileSync(`supabase/migrations/${file}`, 'utf8').replace(/\r\n/g, '\n')
  const head = 'create or replace function public.started_the_match'
  const a = t.indexOf(head)
  if (a < 0) return null
  const b = t.indexOf('\n$fn$;\n', a)
  if (b < 0) throw new Error(`${file}: cannot find the end of started_the_match`)
  /* through the last grant line that mentions it, so the privileges come too */
  const tail = t.indexOf('\n', t.lastIndexOf(
    'grant execute on function public.started_the_match'))
  if (tail < 0) throw new Error(`${file}: started_the_match has no grant line`)
  return t.slice(a, tail + 1)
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

/** 034's three column statements, verbatim, and nothing else from 034. */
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
  const helper = helperIn(newest.file)
  if (helper) await db.query(helper)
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
    /* ------------- the three columns, before anything can be read ------------- */
    rule('the three columns 034 adds, which this bench does not have')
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
      say(`   -> without them ${FN} cannot run against the bench's own tables:`)
      say('      plpgsql plans a statement on first execution, so the function')
      say('      exists and raises `column p.goals does not exist` when called.')
      say('      Only these three statements are run, not the rest of 034.')
      say(`   -> ${KEEP_COLUMNS
        ? 'left in place: --keep-stats-columns was passed'
        : 'dropped again in the finally, so the schema is left as it was found'}`)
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
     * production lineup_before is written by playMatch at kickoff -- for every
     * match since migration 009 -- and never cleared; here it is built from
     * the two squads, recorded as null, and put back. The shape is the one
     * playMatch writes:
     *   { home: { xi: [...], bench: [...] }, away: { ... } }
     *
     * THREE THINGS ARE PLACED DELIBERATELY RATHER THAN BY ID ORDER:
     *   one keeper in the xi and one on the bench -- the clean-sheet case;
     *   one outfielder on the bench -- the substitute who scores;
     *   and the home bench is left SHORT, so two home players are at the club
     *   and on no sheet at all. Those two are the same-named replacements, and
     *   without them the "wrong man credited" cases cannot be staged.
     */
    const squadOf = async (club: string, gk: boolean) => (await db.query(
      `select id from players where club_id = $1 and position ${gk ? '=' : '<>'} 'GK'
        order by id`, [club])).rows.map((r) => (r as Row).id as string)

    const homeGKs = await squadOf(H, true)
    const homeOut = await squadOf(H, false)
    const awayGKs = await squadOf(A, true)
    const awayOut = await squadOf(A, false)
    if (!homeGKs.length || !awayGKs.length) throw new Error('a club with no keeper')
    if (homeOut.length < 15 || awayOut.length < 10) {
      throw new Error(`squads too small: home ${homeOut.length} outfielders +`
        + ` ${homeGKs.length} keeper(s), away ${awayOut.length} + ${awayGKs.length}`
        + ' -- this needs 15 home outfielders and 10 away')
    }

    const P_GK = homeGKs[0]
    const P_GK2 = homeGKs[1] ?? null
    const A_GK = awayGKs[0]
    const STAGED_LINEUP = {
      home: {
        xi: [P_GK, ...homeOut.slice(0, 10)],
        bench: [...(P_GK2 ? [P_GK2] : []), ...homeOut.slice(10, 14)],
      },
      away: { xi: [A_GK, ...awayOut.slice(0, 10)], bench: awayOut.slice(10, 15) },
    }
    const P_SCORER = homeOut[0]          /* xi */
    const P_ASSIST = homeOut[1]          /* xi */
    const P_NAMED = homeOut[2]           /* xi, credited by name alone */
    const P_BENCH = homeOut[10]          /* on the sheet's bench: a substitute */
    const P_TWIN_ON = homeOut[11]        /* on the sheet's bench */
    const P_TWIN_OFF = homeOut[14]       /* at the club, on NO sheet */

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
     * every event recorded before it, and it had the same defect. The bench
     * holds seven players called "Player 1", so testing that branch against a
     * real name would prove nothing at all: the sentinel is unique by
     * construction, recorded, and put back.
     */
    const SENTINEL = `zz-100-${randomUUID().slice(0, 8)}`

    say(`   fixture   ${String(M.id)}  ${String(M.match_date)}`)
    say(`   home ${H}   away ${A}   third club ${C}`)
    say(`   scorer (xi)            ${P_SCORER}`)
    say(`   assister (xi)          ${P_ASSIST}`)
    say(`   named only (xi)        ${P_NAMED}  as "${SENTINEL}"`)
    say(`   substitute (bench)     ${P_BENCH}`)
    say(`   twin on the sheet      ${P_TWIN_ON}`)
    say(`   twin at the club only  ${P_TWIN_OFF}`)
    say(`   keeper, in the xi      ${P_GK}`)
    say(`   keeper, on the bench   ${P_GK2 ?? '(this club has only one keeper)'}`)
    say(`   away keeper            ${A_GK}`)
    say(`   outsider (third club, on no sheet) ${P_OUT}`)

    /* ---------------- record, before any row is written ---------------- */
    const cast = [P_SCORER, P_ASSIST, P_NAMED, P_BENCH, P_TWIN_ON, P_TWIN_OFF,
      P_GK, A_GK, P_OUT].concat(P_GK2 ? [P_GK2] : [])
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

    const nameOf = (id: string) =>
      String((saved!.players.find((p) => p.id === id) as Row).name)

    const OLD = fileDefining('086')
    const NEW = fileDefining('100')
    say(`   old definition from ${OLD.file}`)
    say(`   new definition from ${NEW.file}`)
    /**
     * WHAT THE BENCH WAS RUNNING WHEN THIS STARTED, and what is worth
     * asserting about it.
     *
     * "it is 086" is NOT the invariant, and an earlier version of this check
     * asserted it and then failed on its own second run: this harness leaves
     * the newest migration's definition installed, so after one run the bench
     * is running 100. What is worth checking is that the body on the bench is
     * one this repository actually defines -- which catches a hand-edited
     * bench, or one left behind by a harness working from another branch --
     * and that the comparison is being made against the right text.
     *
     * On the first run, 13 November 2026, it was 086 character for character:
     * 3980 characters, md5 afa7644b49c3c0ebc1773d7acef9c76d.
     */
    const arriving = installed.replace(/\r/g, '')
    const was = [OLD, NEW].find((d) => arriving === bodyOf(d.sql))
    say(`   the bench arrived running ${was ? was.file : 'a body this repository'
      + ' does not define'} (${arriving.length} characters)`)
    ok('the definition found on the bench is one this repository defines',
      was !== undefined,
      was ? was.file : `${arriving.length} characters, matching neither`
        + ` ${OLD.file} (${bodyOf(OLD.sql).length}) nor`
        + ` ${NEW.file} (${bodyOf(NEW.sql).length})`)

    /* ---------------- the staging ---------------- */
    /**
     * Five home goals, and the fixture says 5-0 so the HOME keeper earns the
     * clean sheet and the away keeper does not.
     *
     *   2 to the scorer    one open play, one penalty -- both count
     *   1 to the named man no playerId at all: the pre-083 branch
     *   1 to the substitute on the sheet's bench, not in the xi
     *   1 to the outsider  at a third club and on no sheet: never credited by
     *                      either definition, and 100 reports it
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

    const rename = async (id: string, name: string) => {
      await db.query('update players set name = $2 where id = $1', [id, name])
    }
    const promote = async (id: string) => {
      await db.query(`update players set squad_role = 'Starting XI' where id = $1`, [id])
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

    interface Lost { stat: string; side: string; name: string; playerId: string | null
      events: number; why: string }
    const lostOf = (r: Record<string, unknown>) => (r.unattributed ?? []) as Lost[]

    const install = async (which: { file: string; sql: string }) => {
      const helper = helperIn(which.file)
      if (helper) await db.query(helper)
      await db.query(which.sql)
    }

    /* ============================================================ *
     * 1. THE DEFECT, UNDER THE DEFINITION THAT IS LIVE TODAY
     * ============================================================ */
    rule('1. 086, with five men transferred out before the tick')
    await install(OLD)
    await reset(); await stage(); await moveOut()
    const r086 = await run()
    say(`   the pass returned ${j(r086)}`)
    ok('086 LOSES both of the scorer\'s goals',
      num((await statOf(P_SCORER)).goals) === 0)
    ok('086 LOSES the assist', num((await statOf(P_ASSIST)).assists) === 0)
    ok('086 LOSES the goal credited by name',
      num((await statOf(P_NAMED)).goals) === 0)
    ok('086 LOSES the substitute\'s goal', num((await statOf(P_BENCH)).goals) === 0)
    ok('086 LOSES the keeper\'s clean sheet',
      num((await statOf(P_GK)).clean_sheets) === 0)
    ok('and says nothing about any of it', r086.unattributed === undefined,
      'no `unattributed` in 086\'s answer: the losses are silent')
    say('   -> this is the defect, reproduced. Four goals, an assist and a')
    say('      clean sheet, silently gone from five players\' records.')

    /* ============================================================ *
     * 2. THE SAME FOOTBALL UNDER 100
     * ============================================================ */
    rule('2. 100, the same fixture, the same transfer')
    await install(NEW)
    await reset(); await stage(); await moveOut()
    const r100 = await run()
    say(`   the pass returned ${j(r100)}`)
    ok('the scorer keeps both goals, open play and penalty',
      num((await statOf(P_SCORER)).goals) === 2)
    ok('and the own goal is still not one of them',
      num((await statOf(P_SCORER)).goals) === 2)
    ok('the assister keeps his assist', num((await statOf(P_ASSIST)).assists) === 1)
    ok('the goal credited by name alone is kept too',
      num((await statOf(P_NAMED)).goals) === 1)
    ok('the substitute who came on and scored is credited',
      num((await statOf(P_BENCH)).goals) === 1)
    ok('the keeper who started keeps his clean sheet',
      num((await statOf(P_GK)).clean_sheets) === 1)
    if (P_GK2) {
      ok('the keeper who sat on the bench gets none',
        num((await statOf(P_GK2)).clean_sheets) === 0)
    }
    ok('the away keeper, whose side conceded five, gets none',
      num((await statOf(A_GK)).clean_sheets) === 0)
    const o100 = await statOf(P_OUT)
    ok('a goal named for a man at neither club and on no sheet is still ignored',
      num(o100.goals) === 0 && num(o100.assists) === 0,
      `goals ${o100.goals}, assists ${o100.assists}`)
    const lost2 = lostOf(r100)
    ok('and 100 says so rather than losing it silently',
      lost2.length === 1 && lost2[0].playerId === P_OUT
      && lost2[0].why === 'no-row-for-that-id-at-this-fixture',
      j(lost2))

    /* ============================================================ *
     * 3. NO DUPLICATES ON A SECOND TICK
     * ============================================================ */
    rule('3. the pass runs again, as a retry would')
    const again = await run()
    say(`   the pass returned ${j(again)}`)
    ok('the second run claims nothing', again.alreadyDone === true)
    ok('the scorer is unchanged', num((await statOf(P_SCORER)).goals) === 2)
    ok('the assister is unchanged', num((await statOf(P_ASSIST)).assists) === 1)
    ok('the keeper is unchanged', num((await statOf(P_GK)).clean_sheets) === 1)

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
      num(afterMove[0].goals) === 2 && num(afterMove[1].assists) === 1
      && num(afterMove[2].clean_sheets) === 1,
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
    await install(OLD)
    await reset(); await stage()
    const plain086run = await run()
    const plain086 = await statsAll()
    await install(NEW)
    await reset(); await stage()
    const plain100run = await run()
    const plain100 = await statsAll()
    ok('the two definitions produce identical goals, assists and clean sheets',
      j(plain086) === j(plain100), `${plain086.length} player row(s) compared`)
    ok('and the untouched blocks still report the same counts',
      num(plain086run.tired) === num(plain100run.tired)
      && num(plain086run.rested) === num(plain100run.rested),
      `tired ${plain086run.tired}/${plain100run.tired},`
      + ` rested ${plain086run.rested}/${plain100run.rested}`)
    const nonZero = plain100.filter((p) => STAT.some((f) => num(p[f]) > 0))
    ok('and it is not vacuous: somebody was credited', nonZero.length >= 5,
      `${nonZero.length} player row(s) carry a goal, an assist or a clean sheet`)
    ok('with nobody transferred, the only thing 100 cannot place is the outsider',
      lostOf(plain100run).length === 1
      && lostOf(plain100run)[0].playerId === P_OUT,
      j(lostOf(plain100run)))

    /* ============================================================ *
     * 6. A FIXTURE WITH NO TEAM SHEET FALLS BACK TO THE CLUB
     * ============================================================ */
    rule('6. a fixture with no team sheet at all')
    await reset(); await stage(null)
    const noSheetRun = await run()
    ok('with no sheet and no transfer, the club test still credits the goals',
      num((await statOf(P_SCORER)).goals) === 2
      && num((await statOf(P_ASSIST)).assists) === 1
      && num((await statOf(P_NAMED)).goals) === 1
      && num((await statOf(P_BENCH)).goals) === 1)
    ok('and the keeper in the Starting XI role still gets the clean sheet',
      num((await statOf(P_GK)).clean_sheets) === 1)
    ok('the outsider is still reported, now against the club test',
      lostOf(noSheetRun).some((l) => l.playerId === P_OUT),
      j(lostOf(noSheetRun)))
    await reset(); await stage(null); await moveOut()
    await run()
    ok('with no sheet AND a transfer, 100 loses exactly what 086 loses',
      num((await statOf(P_SCORER)).goals) === 0
      && num((await statOf(P_GK)).clean_sheets) === 0,
      'no sheet means no evidence; the fallback is the old behaviour, unchanged')

    /* ============================================================ *
     * 7. A SAME-NAMED REPLACEMENT AT THE OLD CLUB -- EVENTS WITH IDS
     * ============================================================ *
     * The id decides who, so neither definition can credit the replacement.
     * 086 simply loses it; 100 finds the man on the sheet.
     */
    rule('7. the scorer and assister transfer out, and men of their names'
      + ' arrive')
    const SCORER_NAME = nameOf(P_SCORER)
    const ASSIST_NAME = nameOf(P_ASSIST)
    const twinUp = async () => {
      await rename(P_TWIN_OFF, SCORER_NAME)
      await rename(P_TWIN_ON, ASSIST_NAME)
    }
    await install(OLD)
    await reset(); await stage(); await twinUp(); await moveOut()
    await run()
    ok('086 loses the goal and the assist',
      num((await statOf(P_SCORER)).goals) === 0
      && num((await statOf(P_ASSIST)).assists) === 0)
    ok('and does NOT hand them to the men of the same name either --'
      + ' an id event is matched by id',
      num((await statOf(P_TWIN_OFF)).goals) === 0
      && num((await statOf(P_TWIN_ON)).assists) === 0)
    await install(NEW)
    await reset(); await stage(); await twinUp(); await moveOut()
    await run()
    ok('100 credits the men who played',
      num((await statOf(P_SCORER)).goals) === 2
      && num((await statOf(P_ASSIST)).assists) === 1,
      `goals ${(await statOf(P_SCORER)).goals},`
      + ` assists ${(await statOf(P_ASSIST)).assists}`)
    ok('and the replacements get nothing',
      num((await statOf(P_TWIN_OFF)).goals) === 0
      && num((await statOf(P_TWIN_ON)).assists) === 0)

    /* ============================================================ *
     * 8. THE SAME, FOR A LEGACY EVENT WITH NO ID AT ALL
     * ============================================================ *
     * This is the one where 086 does not merely lose the goal: it gives it to
     * the wrong man. The replacement is at the club and shares the name, and
     * he is on no team sheet.
     */
    rule('8. a name-only event, a man transferred out, and his namesake at'
      + ' the club')
    await install(OLD)
    await reset(); await stage(); await rename(P_TWIN_OFF, SENTINEL)
    await moveOut()
    await run()
    const w086 = [await statOf(P_NAMED), await statOf(P_TWIN_OFF)]
    ok('086 credits the WRONG MAN: the namesake who was on no sheet',
      num(w086[0].goals) === 0 && num(w086[1].goals) === 1,
      `the man who played ${w086[0].goals}, the namesake ${w086[1].goals}`)
    await install(NEW)
    await reset(); await stage(); await rename(P_TWIN_OFF, SENTINEL)
    await moveOut()
    const r8 = await run()
    const w100 = [await statOf(P_NAMED), await statOf(P_TWIN_OFF)]
    ok('100 credits the man on the sheet and nobody else',
      num(w100[0].goals) === 1 && num(w100[1].goals) === 0,
      `the man who played ${w100[0].goals}, the namesake ${w100[1].goals}`)
    ok('and it is not reported as unplaced, because it was placed',
      !lostOf(r8).some((l) => l.name === SENTINEL),
      j(lostOf(r8).filter((l) => l.name === SENTINEL)))

    /* ============================================================ *
     * 9. A NAME THAT BELONGS TO TWO MEN ON THE SHEET
     * ============================================================ *
     * lib/formerClub.ts already holds this rule on the same evidence: "A goal
     * needs a name that belongs to ONE man... Where two men of a name were on
     * the pitch, the goal is not attributed to either." No transfer is needed
     * to reach it -- the ambiguity is the whole of the case.
     */
    rule('9. a name-only event, and two men of that name on the sheet')
    await install(OLD)
    await reset(); await stage(); await rename(P_TWIN_ON, SENTINEL)
    await run()
    const amb086 = [await statOf(P_NAMED), await statOf(P_TWIN_ON)]
    ok('086 credits BOTH -- one goal, two scorers',
      num(amb086[0].goals) === 1 && num(amb086[1].goals) === 1,
      `${amb086[0].goals} and ${amb086[1].goals}`)
    await install(NEW)
    await reset(); await stage(); await rename(P_TWIN_ON, SENTINEL)
    const r9 = await run()
    const amb100 = [await statOf(P_NAMED), await statOf(P_TWIN_ON)]
    ok('100 credits NEITHER', num(amb100[0].goals) === 0
      && num(amb100[1].goals) === 0, `${amb100[0].goals} and ${amb100[1].goals}`)
    const ambLost = lostOf(r9).filter((l) => l.name === SENTINEL)
    ok('and the event is identifiable rather than silently dropped',
      ambLost.length === 1 && ambLost[0].why === 'name-shared-by-2-men-on-the-sheet'
      && ambLost[0].stat === 'goals' && ambLost[0].events === 1,
      j(ambLost))

    /* ============================================================ *
     * 10. THE KEEPER PROMOTED AFTER THE WHISTLE
     * ============================================================ */
    if (P_GK2) {
      rule('10. the keeper promoted into the XI after the whistle')
      await install(OLD)
      await reset(); await stage(); await promote(P_GK2); await moveOut()
      await run()
      const was = [await statOf(P_GK), await statOf(P_GK2)]
      ok('086 gives the clean sheet to the keeper who did NOT play',
        num(was[0].clean_sheets) === 0 && num(was[1].clean_sheets) === 1,
        `played ${was[0].clean_sheets}, did not play ${was[1].clean_sheets}`)
      await install(NEW)
      await reset(); await stage(); await promote(P_GK2); await moveOut()
      await run()
      const now = [await statOf(P_GK), await statOf(P_GK2)]
      ok('100 gives it to the man who played', num(now[0].clean_sheets) === 1,
        `clean sheets ${now[0].clean_sheets}`)
      ok('and the promoted keeper gets NOTHING -- the sheet is the authority',
        num(now[1].clean_sheets) === 0,
        `clean sheets ${now[1].clean_sheets}`)
      ok('so one clean sheet is credited exactly once',
        num(now[0].clean_sheets) + num(now[1].clean_sheets) === 1)
    } else {
      say('\n10. skipped: this home club has only one keeper, so a promotion')
      say('    after the whistle cannot be staged on this fixture.')
    }

    /* the fixture as the pass found it, to prove the pass changed none of it */
    await install(NEW)
    await reset(); await stage()
    const preRun = (await db.query(
      `select ${MATCH_FIELDS.join(',')} from matches where id = $1`, [M.id])).rows[0] as Row
    await run()

    /* ============================================================ *
     * 11. NOTHING ELSE MOVED
     * ============================================================ */
    rule('11. the match, and everybody not involved')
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
     * 12. WHAT IS INSTALLED WHEN THIS FINISHES
     * ============================================================ */
    rule('12. the definition this leaves on the bench')
    const newest = newestDefining()
    await install(newest)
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
    ok('and the helper 100 needs is installed beside it', num(helperLive.n) === 1)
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
      const back = (await db.query(
        `select column_name from information_schema.columns
          where table_schema = 'public' and table_name = 'players'
            and column_name = any($1::text[])`, [added])).rows
      ok('and the columns this run added are gone again', back.length === 0,
        `${added.join(', ')} -- the schema is as it was found`)
      say('\nSo apply_match_fatigue still cannot run against the bench\'s own')
      say('tables. Provisioning the bench properly is a separate decision, and')
      say('this harness does not make it: --keep-stats-columns leaves the three')
      say('columns for a later run, and nothing here applies the rest of 034.')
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
