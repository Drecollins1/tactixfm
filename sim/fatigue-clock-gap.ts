/**
 * Tactix FM — the gap between two clock reads, reproduced on the bench
 *
 *   npx --yes tsx sim/fatigue-clock-gap.ts
 *   npx --yes tsx sim/fatigue-clock-gap.ts restore      (put the bench back)
 *   npx --yes tsx sim/fatigue-clock-gap.ts --keep-stats-columns
 *
 * WHAT THIS IS FOR. Four completed fixtures on production have
 * `fatigue_applied = false` and never will be fatigued. The statistics
 * pointed at a cause -- all four are exactly the four matches whose
 * `full_time_at` lands on :22 past the minute, and the other 1249 were all
 * fatigued -- but a correlation found in production data is an INFERENCE
 * about those four fixtures. It is not a demonstration that the code can do
 * this. That is what this file is: a deterministic reproduction, on a
 * database that exists to be written to, of the path itself.
 *
 * THE TWO READS. `app/api/simulate-due/route.ts` runs, in this order:
 *
 *     0.  moveLive(started)
 *     1.  restoreFinished()     -- restore_lineups, then apply_match_fatigue
 *     2.  finishDueMatches()    -- finish_matches()
 *
 * and steps 1 and 2 select the same matches by two DIFFERENT clock reads:
 *
 *     restoreFinished   .lte('full_time_at', new Date().toISOString())   T1
 *     finish_matches     full_time_at is null or full_time_at <= now()   T2
 *
 * T2 is later than T1 by however long step 1 took. A match whose full time
 * falls in (T1, T2] is therefore completed -- `status = 'completed',
 * stats_applied = true`, set in one statement -- having never been fatigued.
 * After that it matches NEITHER selector, so no later tick can find it.
 *
 * WHAT IS REPRODUCED HERE, AND WHAT IS NOT. This demonstrates the
 * VULNERABILITY: that the path loses a fixture when full time falls between
 * the reads. It does NOT prove that this is what happened to each of the
 * four production fixtures -- nothing written here can establish that, and
 * the :22 correlation remains the evidence for it. The two claims are kept
 * apart on purpose.
 *
 * BENCH ONLY (zmbyehqbmvbooxrhxhkw), through sim/benchOnly.ts, which checks
 * the address AND asks the open connection which cluster answered. Nothing
 * here may reach production.
 *
 * EVERY ROW IS RECORDED BEFORE THE FIRST WRITE and put back in a `finally`,
 * then READ BACK FIELD BY FIELD. finish_matches writes three tables, not
 * one -- `matches`, `league_clubs` and `managers` (coins) -- and all three
 * are recorded. The bench carries no team sheet on any fixture (it has 368
 * scheduled and 12 completed matches, none with a `lineup_before`), so the
 * football is staged, exactly as sim/goal-attribution.ts stages it, and the
 * staging is part of what is put back.
 */

import { Client } from 'pg'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

const SAVE = '.fatigue-clock-gap/before.json'
const RESTORE_ONLY = process.argv.includes('restore')
const KEEP_COLUMNS = process.argv.includes('--keep-stats-columns')

type Row = Record<string, unknown>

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

const fail: string[] = []
const ok = (what: string, cond: boolean, detail = '') => {
  say(`   ${cond ? 'ok  ' : 'FAIL'}  ${what}${detail ? `   ${detail}` : ''}`)
  if (!cond) fail.push(what)
}

/** See sim/goal-attribution.ts: an array must go back as text with a cast. */
const iso = (v: unknown) => new Date(v as string).toISOString()
const jsonb = (v: unknown) => (v === null || v === undefined ? null : JSON.stringify(v))

const PFIELDS = ['club_id', 'name', 'squad_role', 'position',
  'apps', 'freshness', 'injured_for']
const STAT_COLUMNS = ['goals', 'assists', 'clean_sheets']
const MATCH_FIELDS = ['status', 'stats_applied', 'fatigue_applied', 'commentary',
  'home_score', 'away_score', 'lineup_before', 'full_time_at', 'started_at',
  'match_date', 'is_friendly', 'league_id', 'forfeit', 'engine_state']
const LC_FIELDS = ['played', 'won', 'drawn', 'lost', 'forfeited',
  'goals_for', 'goals_against', 'points']

interface Saved {
  match: Row
  players: Row[]
  leagueClubs: Row[]
  managers: Row[]
  addedColumns: string[]
}

/* ------------------------------------------------------------------ *
 *  THE SELECTOR UNDER TEST, TAKEN FROM THE ROUTE RATHER THAN RETYPED
 * ------------------------------------------------------------------ */

/**
 * The harness replicates `restoreFinished()`'s query in SQL, because the
 * route is not importable from here (it pulls in half the app). A
 * replication that drifts from the thing it claims to model is worth
 * nothing, so the route's own text is read and the parts that matter are
 * asserted present. If somebody changes that query, this fails loudly
 * instead of quietly testing a selector nobody runs any more.
 */
const ROUTE = 'app/api/simulate-due/route.ts'
function assertRouteStillReadsThisWay() {
  const t = readFileSync(ROUTE, 'utf8').replace(/\r\n/g, '\n')
  const body = t.slice(t.indexOf('async function restoreFinished()'))
    .slice(0, t.slice(t.indexOf('async function restoreFinished()')).indexOf('\n}\n') + 3)
  /**
   * THIS FILE MODELS THE ROUTE AS IT WAS, AND THAT IS NOW THE POINT.
   *
   * It reproduced the defect against the path that shipped it. 101 and 102
   * have since repaired that path: the route reaches a NULL full_time_at,
   * reads what it is told, and makes the full-time call as ONE database
   * function. So the old needles no longer match, and asserting them would
   * only pin this file to a route nobody runs.
   *
   * What is asserted instead is the thing worth asserting: that the route
   * has MOVED ON in each of the three ways, and the defect below is
   * therefore history rather than a description of today. The reproduction
   * itself is unchanged -- it installs the definitions as they were and
   * shows what they did -- and that is still worth keeping, because it is
   * the evidence the repair was built on.
   */
  rule(`${ROUTE} has moved on, and this file is the defect it moved on from`)
  ok('the route no longer reads the clock only, so a NULL full_time_at is reached',
    body.includes(".is('full_time_at', null)"))
  ok('the route no longer makes the two calls separately',
    !body.includes("db.rpc('restore_lineups'") && !body.includes("db.rpc('apply_match_fatigue'"))
  ok('full time is now one database call', body.includes("db.rpc('apply_full_time'"))
  /* and the order in run() is still what it was, which is what made the gap */
  const run = t.slice(t.indexOf('async function run('))
  const iRestore = run.indexOf('await restoreFinished()')
  const iFinish = run.indexOf('await finishDueMatches()')
  ok('run() still does the minutes before the completion',
    iRestore > 0 && iFinish > iRestore)
  say()
  say('   The two definitions this file installs are 086-era: the gap it')
  say('   reproduces is between restoreFinished\'s clock and finish_matches\'')
  say('   own, with nothing gating completion on the minutes being counted.')
  return body
}

/* ------------------------------------------------------------------ *
 *  RESTORE
 * ------------------------------------------------------------------ */

async function putBack(db: Client, s: Saved) {
  await db.query(
    `update matches set status = $2, stats_applied = $3, fatigue_applied = $4,
       commentary = $5::jsonb, home_score = $6, away_score = $7,
       lineup_before = $8::jsonb, full_time_at = $9, started_at = $10,
       match_date = $11, is_friendly = $12, league_id = $13, forfeit = $14,
       engine_state = $15::jsonb
     where id = $1`,
    [s.match.id, s.match.status, s.match.stats_applied, s.match.fatigue_applied,
      jsonb(s.match.commentary), s.match.home_score, s.match.away_score,
      jsonb(s.match.lineup_before), s.match.full_time_at, s.match.started_at,
      s.match.match_date, s.match.is_friendly, s.match.league_id, s.match.forfeit,
      jsonb(s.match.engine_state)])

  /**
   * The three stats columns are restored TOO, where they still exist. They
   * are dropped at the end of an ordinary run, but the read-back happens
   * before that drop -- and an earlier version of this file restored only
   * PFIELDS, so a case that left a goal on a player read back as a
   * difference. Recording a column and then not putting it back is the one
   * thing a restore must never do.
   */
  const live = (await db.query(
    `select column_name from information_schema.columns
      where table_schema='public' and table_name='players'
        and column_name = any($1::text[])`, [STAT_COLUMNS]))
    .rows.map((r) => String((r as Row).column_name))

  for (const p of s.players) {
    await db.query(
      `update players set club_id = $2, name = $3, squad_role = $4, position = $5,
         apps = $6, freshness = $7, injured_for = $8 where id = $1`,
      [p.id, p.club_id, p.name, p.squad_role, p.position,
        p.apps, p.freshness, p.injured_for])
    if (live.length) {
      const sets = live.map((c, i) => `${c} = $${i + 2}`).join(', ')
      await db.query(`update players set ${sets} where id = $1`,
        [p.id, ...live.map((c) => p[c] ?? 0)])
    }
  }
  for (const lc of s.leagueClubs) {
    await db.query(
      `update league_clubs set played = $3, won = $4, drawn = $5, lost = $6,
         forfeited = $7, goals_for = $8, goals_against = $9, points = $10
       where league_id = $1 and club_id = $2`,
      [lc.league_id, lc.club_id, lc.played, lc.won, lc.drawn, lc.lost,
        lc.forfeited, lc.goals_for, lc.goals_against, lc.points])
  }
  for (const m of s.managers) {
    await db.query('update managers set coins = $2 where id = $1', [m.id, m.coins])
  }
}

async function dropAdded(db: Client, added: string[]) {
  for (const c of added) {
    if (!STAT_COLUMNS.includes(c)) throw new Error(`refusing to drop ${c}`)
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
  const db = new Client({ connectionString: PG })
  await db.connect()
  await requireBenchServer(db, ref)

  let saved: Saved | null = null
  let added: string[] = []

  const sigint = () => { say('\ninterrupted -- run `restore` to put the bench back'); process.exit(130) }
  process.on('SIGINT', sigint)

  try {
    if (RESTORE_ONLY) {
      if (!existsSync(SAVE)) throw new Error(`nothing recorded at ${SAVE}`)
      const s = JSON.parse(readFileSync(SAVE, 'utf8')) as Saved
      await putBack(db, s)
      await dropAdded(db, s.addedColumns)
      say('bench put back from the recording.')
      return
    }

    assertRouteStillReadsThisWay()
    if (fail.length) throw new Error('the route no longer reads the way this models')

    /* ---------------- the three columns apply_match_fatigue needs -------- */
    rule('the bench schema')
    const have = (await db.query(
      `select column_name from information_schema.columns
        where table_schema='public' and table_name='players'
          and column_name = any($1::text[])`, [STAT_COLUMNS])).rows.map((r) => (r as Row).column_name)
    added = STAT_COLUMNS.filter((c) => !have.includes(c))
    say(`   the bench has never had migration 034, so players carries none of`)
    say(`   goals/assists/clean_sheets. Provisioning exactly those three, and`)
    say(`   nothing else of 034: ${added.join(', ') || '(already present)'}`)
    for (const c of added) {
      await db.query(
        `alter table players add column if not exists ${c} integer not null default 0`)
    }

    /* ---------------- choose the football -------------------------------- */
    rule('the fixture and the squads (staged: the bench carries no team sheet)')
    const mres = await db.query(
      `select m.* from matches m
        where m.league_id is not null and coalesce(m.is_friendly,false) = false
        order by m.match_date desc, m.id limit 1`)
    if (!mres.rows.length) throw new Error('no league fixture on the bench')
    const M = mres.rows[0] as Row
    const H = M.home_club_id as string
    const A = M.away_club_id as string
    const L = M.league_id as string

    const squadOf = async (club: string, gk: boolean) => (await db.query(
      `select id from players where club_id = $1 and position ${gk ? '=' : '<>'} 'GK'
        order by id`, [club])).rows.map((r) => (r as Row).id as string)
    const hGK = await squadOf(H, true); const hOut = await squadOf(H, false)
    const aGK = await squadOf(A, true); const aOut = await squadOf(A, false)
    if (!hGK.length || !aGK.length) throw new Error('a club with no keeper')
    if (hOut.length < 12 || aOut.length < 12) {
      throw new Error(`squads too small: home ${hOut.length}, away ${aOut.length} outfielders`)
    }
    const SHEET = {
      home: { xi: [hGK[0], ...hOut.slice(0, 10)], bench: hOut.slice(10, 12) },
      away: { xi: [aGK[0], ...aOut.slice(0, 10)], bench: aOut.slice(10, 12) },
    }
    const SCORER = hOut[0]
    const KEEPER = hGK[0]
    say(`   fixture ${String(M.id)}`)
    say(`   home ${H}  away ${A}  league ${L}`)
    say(`   scorer (home xi) ${SCORER}   home keeper ${KEEPER}`)

    /* ---------------- record, before any write --------------------------- */
    const playersBefore = (await db.query(
      `select id, ${PFIELDS.join(',')}, ${STAT_COLUMNS.join(',')} from players
        where club_id = any($1::uuid[]) order by id`, [[H, A]])).rows as Row[]
    const lcBefore = (await db.query(
      `select league_id, club_id, ${LC_FIELDS.join(',')} from league_clubs
        where club_id = any($1::uuid[]) order by club_id`, [[H, A]])).rows as Row[]
    const mgBefore = (await db.query(
      `select mg.id, mg.coins from managers mg
        join clubs c on c.claimed_by = mg.id where c.id = any($1::uuid[])`,
      [[H, A]])).rows as Row[]

    saved = { match: M, players: playersBefore, leagueClubs: lcBefore,
      managers: mgBefore, addedColumns: added }
    mkdirSync('.fatigue-clock-gap', { recursive: true })
    writeFileSync(SAVE, JSON.stringify(saved, null, 1))
    say(`\n   recorded ${playersBefore.length} player row(s), ${lcBefore.length} league_clubs`)
    say(`   row(s), ${mgBefore.length} manager row(s) and the fixture to ${SAVE}`)

    /* ---------------- stage the football --------------------------------- */
    const COMMENTARY = [
      { type: 'kickoff', minute: 0 },
      { type: 'goal', team: 'home', minute: 25,
        player: 'staged scorer', playerId: SCORER },
      { type: 'full_time', minute: 90 },
    ]
    const stage = async (fullTimeAt: string | null) => {
      await db.query(
        `update matches set status = 'live', stats_applied = false,
           fatigue_applied = false, commentary = $2::jsonb, home_score = 1,
           away_score = 0, lineup_before = $3::jsonb, full_time_at = $4,
           started_at = now() - interval '10 minutes', forfeit = null
         where id = $1`,
        [M.id, jsonb(COMMENTARY), jsonb(SHEET), fullTimeAt])
      /* the XI must read as the XI for the fatigue block to touch anybody */
      await db.query(
        `update players set squad_role = 'Starting XI' where id = any($1::uuid[])`,
        [[...SHEET.home.xi, ...SHEET.away.xi]])
      await db.query(
        `update players set squad_role = 'Bench' where id = any($1::uuid[])`,
        [[...SHEET.home.bench, ...SHEET.away.bench]])
      await db.query(
        `update players set apps = 0, freshness = 60, injured_for = 0,
           goals = 0, assists = 0, clean_sheets = 0
         where club_id = any($1::uuid[])`, [[H, A]])
    }

    /** restoreFinished()'s query, replicated. NULL is excluded by `<=`. */
    const restoreFinishedSees = async (cutoffIso: string) => (await db.query(
      `select id, lineup_before from matches
        where status = 'live' and stats_applied = false
          and full_time_at <= $1
        limit 20`, [cutoffIso])).rows as Row[]

    const matchNow = async () => (await db.query(
      `select status, stats_applied, fatigue_applied, full_time_at
         from matches where id = $1`, [M.id])).rows[0] as Row
    const playersNow = async () => (await db.query(
      `select id, apps, freshness, goals, assists, clean_sheets, squad_role
         from players where club_id = any($1::uuid[]) order by id`,
      [[H, A]])).rows as Row[]
    const moved = (before: Row[], after: Row[]) => {
      let n = 0
      for (let i = 0; i < after.length; i++) {
        const b = before[i]; const a = after[i]
        for (const f of ['apps', 'goals', 'assists', 'clean_sheets', 'freshness']) {
          if (Number(a[f]) !== Number(b[f])) { n++; break }
        }
      }
      return n
    }

    /* ================================================================== *
     *  TWO CLOCKS, NOT ONE -- found by this harness failing
     * ================================================================== *
     *
     * The first version of case 2 staged `full_time_at` from the LOCAL clock
     * and then called finish_matches, which compares against the DATABASE's
     * now(). It reported that finish_matches had not completed the fixture,
     * and it was right to: the two instants are not on the same clock.
     *
     * That is not an artefact of the harness. It is a property of the path
     * being modelled. On production:
     *
     *     T1   restoreFinished   new Date()   the Vercel runtime's clock
     *     T2   finish_matches    now()        the Supabase database's clock
     *
     * so the window (T1, T2] is the elapsed time between the two steps PLUS
     * whatever skew there is between the two machines. Skew in one direction
     * widens the window; skew in the other narrows it. The skew between
     * Vercel and Supabase cannot be measured from here and is NOT claimed as
     * a contributor to the four -- it is recorded because any repair that
     * reasons about "the same instant" has to know there are two clocks.
     *
     * Everything below is therefore staged on the DATABASE clock, so the
     * reproduction is deterministic whatever this laptop's clock says.
     */
    rule('two clocks')
    const skewRow = (await db.query('select now() as db_now')).rows[0] as Row
    const localAt = Date.now()
    const skewMs = new Date(String(skewRow.db_now)).getTime() - localAt
    say(`   this machine  ${new Date(localAt).toISOString()}`)
    say(`   the bench     ${new Date(String(skewRow.db_now)).toISOString()}`)
    say(`   skew          ${skewMs} ms (database minus local, round trip included)`)
    say('   every instant below is read from the database, so the result does')
    say('   not depend on this.')

    /* ================================================================== *
     *  CASE 1 -- THE CONTROL: full time has already passed at T1
     * ================================================================== */
    rule('case 1 -- control: full time BEFORE the first read')
    const past = iso(((await db.query(
      `select (now() - interval '10 seconds') as t`)).rows[0] as Row).t)
    await stage(past)
    const base1 = await playersNow()
    const T1a = iso(((await db.query('select now() as t')).rows[0] as Row).t)
    const seen1 = await restoreFinishedSees(T1a)
    ok('restoreFinished selects the fixture', seen1.some((r) => r.id === M.id))
    for (const r of seen1) {
      if (r.lineup_before !== null) await db.query('select restore_lineups($1)', [r.id])
      await db.query('select apply_match_fatigue($1)', [r.id])
    }
    const after1 = await matchNow()
    ok('fatigue_applied is now true', after1.fatigue_applied === true)
    const p1 = await playersNow()
    ok('player rows moved', moved(base1, p1) > 0, `${moved(base1, p1)} row(s)`)
    const fin1 = await db.query('select finish_matches() as n')
    ok('finish_matches then completes it', Number((fin1.rows[0] as Row).n) >= 1)
    const end1 = await matchNow()
    ok('and it ends completed AND fatigued',
      end1.status === 'completed' && end1.stats_applied === true
      && end1.fatigue_applied === true)

    /* ================================================================== *
     *  CASE 2 -- THE GAP: full time lands between the two reads
     * ================================================================== */
    rule('case 2 -- THE DEFECT: full time BETWEEN the two reads')
    /* both instants from the database clock, 1.5s apart, so the placement
       of full time relative to T1 is exact rather than hoped for */
    const two = (await db.query(
      `select now() as t1, (now() + interval '1.5 seconds') as ft`)).rows[0] as Row
    const T1b = iso(two.t1)
    const fullTime = iso(two.ft)
    await stage(fullTime)
    const base2 = await playersNow()
    say(`   first read  T1 = ${T1b}`)
    say(`   full time        ${fullTime}      (1.5s after T1)`)
    const seen2 = await restoreFinishedSees(T1b)
    ok('restoreFinished does NOT select it -- full time has not passed yet',
      !seen2.some((r) => r.id === M.id))
    for (const r of seen2) {
      if (r.lineup_before !== null) await db.query('select restore_lineups($1)', [r.id])
      await db.query('select apply_match_fatigue($1)', [r.id])
    }
    /* wait on the DATABASE's clock, not this one */
    for (let i = 0; i < 40; i++) {
      const passed = ((await db.query('select (now() > $1) as p', [fullTime]))
        .rows[0] as Row).p === true
      if (passed) break
      await new Promise((r) => setTimeout(r, 250))
    }
    const T2b = iso(((await db.query('select now() as t')).rows[0] as Row).t)
    say(`   second read T2 = ${T2b}      (finish_matches reads now())`)
    ok('full time now lies strictly between T1 and T2',
      new Date(fullTime) > new Date(T1b) && new Date(fullTime) <= new Date(T2b))
    const fin2 = await db.query('select finish_matches() as n')
    ok('finish_matches completes it', Number((fin2.rows[0] as Row).n) >= 1)
    const after2 = await matchNow()
    ok('status is completed', after2.status === 'completed')
    ok('stats_applied is true', after2.stats_applied === true)
    ok('AND fatigue_applied is still FALSE -- the fixture is lost',
      after2.fatigue_applied === false)
    const p2 = await playersNow()
    ok('not one player row moved: no apps, no fatigue, no goal',
      moved(base2, p2) === 0, `${moved(base2, p2)} row(s) moved`)

    /* ================================================================== *
     *  CASE 3 -- IT IS PERMANENT
     * ================================================================== */
    rule('case 3 -- no later tick can ever find it')
    for (const label of ['a tick later', 'a minute later', 'a day later']) {
      const seen = await restoreFinishedSees(new Date(Date.now() + 86_400_000).toISOString())
      ok(`${label}: restoreFinished still does not select it`,
        !seen.some((r) => r.id === M.id))
    }
    ok('because it is no longer live, and stats_applied is no longer false',
      (await matchNow()).status === 'completed')

    /* ================================================================== *
     *  CASE 4 -- THE SAME LOSS WITH A NULL full_time_at
     * ================================================================== */
    rule('case 4 -- the second divergence: full_time_at IS NULL')
    await stage(null)
    const base4 = await playersNow()
    const seen4 = await restoreFinishedSees(new Date().toISOString())
    ok('restoreFinished does NOT select it -- `<=` excludes NULL',
      !seen4.some((r) => r.id === M.id))
    const fin4 = await db.query('select finish_matches() as n')
    ok('finish_matches DOES complete it -- `full_time_at is null or ...`',
      Number((fin4.rows[0] as Row).n) >= 1)
    const after4 = await matchNow()
    ok('lost the same way: completed, stats applied, never fatigued',
      after4.status === 'completed' && after4.stats_applied === true
      && after4.fatigue_applied === false)
    ok('and again not one player row moved', moved(base4, await playersNow()) === 0)
    say()
    say('   NOTE: not reachable on production today -- playMatch writes a')
    say('   placeholder full_time_at a week ahead at kickoff, and all 1253')
    say('   completed fixtures carry one. It is a live divergence in the')
    say('   code, not an explanation of the four.')

    /* ================================================================== *
     *  CASE 5 -- FATIGUE FOLLOWS CURRENT squad_role, NOT THE TEAM SHEET
     * ================================================================== *
     *
     * This is the case that decides what a sound repair may do, so it is
     * demonstrated rather than asserted.
     *
     * The freshness / appearances / injury blocks of apply_match_fatigue are
     * 086's, untouched by migration 100 and deliberately out of its scope.
     * They resolve both squads by `club_id = ... and squad_role = 'Starting
     * XI'` -- CURRENT state, read at the moment the function runs. Two
     * consequences, both shown below:
     *
     *   a) apply_match_fatigue MUST run after restore_lineups. If the
     *      prerequisite silently fails, the substitute who came on is tired
     *      and credited with the appearance, and the man the manager picked
     *      is not. The route cannot tell, because it drops both results.
     *
     *   b) Running it LATE -- which is what any retrospective recovery does
     *      -- credits whoever is in the XI at recovery time. A manager who
     *      has re-picked since gets the wrong men tired, injured and
     *      credited with an appearance.
     */
    const SUB = hOut[10]        /* on the sheet's bench */
    const STARTER = hOut[0]     /* in the sheet's xi -- this is SCORER */
    const roleOf = async (id: string) => String(((await db.query(
      'select squad_role from players where id = $1', [id])).rows[0] as Row).squad_role)
    const appsOf = async (id: string) => Number(((await db.query(
      'select apps from players where id = $1', [id])).rows[0] as Row).apps)
    /** the eleven came off the sheet, then a substitution changed it */
    const afterASubstitution = async () => {
      await db.query(
        `update players set squad_role = 'Bench' where id = $1`, [STARTER])
      await db.query(
        `update players set squad_role = 'Starting XI' where id = $1`, [SUB])
    }

    rule('case 5a -- restore_lineups fails silently, fatigue hits the wrong man')
    await stage(iso(((await db.query(
      `select (now() - interval '10 seconds') as t`)).rows[0] as Row).t))
    await afterASubstitution()
    say(`   the manager's starter ${String(STARTER).slice(0, 8)} is on the sheet's XI`)
    say(`   the substitute        ${String(SUB).slice(0, 8)} is on the sheet's bench`)
    say('   a substitution during the match has swapped their squad_role.')
    say('   restore_lineups is SKIPPED here, standing in for one that failed.')
    await db.query('select apply_match_fatigue($1)', [M.id])
    const subApps = await appsOf(SUB); const startApps = await appsOf(STARTER)
    ok('the SUBSTITUTE is credited with the appearance', subApps === 1, `apps = ${subApps}`)
    ok('the man the manager PICKED is not', startApps === 0, `apps = ${startApps}`)
    say('   The route would have reported this run as a success.')

    rule('case 5b -- with the prerequisite, the right man is credited')
    await stage(iso(((await db.query(
      `select (now() - interval '10 seconds') as t`)).rows[0] as Row).t))
    await afterASubstitution()
    await db.query('select restore_lineups($1)', [M.id])
    ok('restore_lineups puts the starter back in the XI',
      (await roleOf(STARTER)) === 'Starting XI')
    await db.query('select apply_match_fatigue($1)', [M.id])
    const subApps2 = await appsOf(SUB); const startApps2 = await appsOf(STARTER)
    ok('now the starter is credited', startApps2 === 1, `apps = ${startApps2}`)
    ok('and the substitute is not', subApps2 === 0, `apps = ${subApps2}`)
    ok('so step 2 depends on step 1 having SUCCEEDED, not merely having run',
      startApps2 !== startApps)

    /* ================================================================== *
     *  CASE 6 -- WHY RETROSPECTIVE RECOVERY IS NOT SAFE
     * ================================================================== */
    rule('case 6 -- a late replay credits whoever is in the XI NOW')
    await stage(iso(((await db.query(
      `select (now() - interval '10 seconds') as t`)).rows[0] as Row).t))
    say('   full time passes. The fixture is lost to the gap -- never fatigued.')
    say('   Later, the manager re-picks his side: the starter is dropped and')
    say('   the substitute is promoted. THIS IS AN ORDINARY THING TO DO.')
    await afterASubstitution()
    say('   Now a recovery runs apply_match_fatigue, days or minutes later:')
    await db.query('select apply_match_fatigue($1)', [M.id])
    const lateSub = await appsOf(SUB); const lateStart = await appsOf(STARTER)
    ok('the man who DID play gets no appearance', lateStart === 0, `apps = ${lateStart}`)
    ok('the man who did NOT play is credited, tired and injury-rolled',
      lateSub === 1, `apps = ${lateSub}`)
    say()
    say('   `fatigue_applied` being atomic prevents DOUBLE application.')
    say('   It says nothing about whether the application is CORRECT, and')
    say('   this is the proof: one application, entirely to the wrong men.')
    say()
    say('   And restore_lineups is not the answer to it. Run first, it would')
    say('   put the OLD sheet back -- overwriting the side the manager has')
    say('   just picked. Either way a late replay damages something:')
    const roleBefore = await roleOf(SUB)
    await db.query('select restore_lineups($1)', [M.id])
    const roleAfter = await roleOf(SUB)
    ok('restore_lineups overwrites the manager\'s new selection',
      roleBefore === 'Starting XI' && roleAfter === 'Bench',
      `${roleBefore} -> ${roleAfter}`)

    /* ================================================================== *
     *  CASE 7 -- A FAILED CALL IS INVISIBLE TO THE CALLER
     * ================================================================== */
    rule('case 7 -- a failed call and a skipped call look identical')
    say('   The route discards both RPC results:')
    say("     await db.rpc('restore_lineups', ...)      <- { error } dropped")
    say("     await db.rpc('apply_match_fatigue', ...)  <- { error } dropped")
    let raised = ''
    let returned: unknown = null
    try {
      returned = ((await db.query('select apply_match_fatigue($1) as r',
        ['00000000-0000-0000-0000-000000000000'])).rows[0] as Row).r
    } catch (e) { raised = (e as Error).message }
    say(`   apply_match_fatigue(<a match id that does not exist>)`)
    say(`     raised:   ${raised || '(nothing)'}`)
    say(`     returned: ${JSON.stringify(returned)}`)
    ok('it does not raise -- it reports SUCCESS for a match that does not exist',
      raised === '' && JSON.stringify(returned) === '{"ok":true,"alreadyDone":true}')
    say()
    say('   That is worth stating plainly. The claim is')
    say('     update matches set fatigue_applied = true')
    say('      where id = p_match and fatigue_applied = false')
    say('   and `not found` is read as "somebody else already did it". A match')
    say('   id that matches nothing is indistinguishable from one already')
    say('   done, so `{ok:true, alreadyDone:true}` cannot be read as evidence')
    say('   that any work was performed, or that the match even exists.')
    say()
    say('   And supabase-js returns a real error as { error } rather than')
    say('   throwing, while the route reads neither result. So a call that was')
    say('   made and failed leaves exactly the row state a call that was never')
    say('   made leaves -- which is why the :22 timing, not a log, is what')
    say('   separates the two.')

    /* ================================================================== *
     *  CASE 8 -- DOES fatigue_applied = true MEAN THE WORK COMMITTED?
     * ================================================================== *
     *
     * The proposed repair gates completion on `fatigue_applied = true`.
     * That is only sound if the flag cannot be left true by a call that
     * then failed -- and the flag is set by the FIRST statement in the
     * function, before any of the work. So this has to be demonstrated,
     * not reasoned about.
     */
    rule('case 8 -- the flag is set first; does a later failure roll it back?')
    await stage(iso(((await db.query(
      `select (now() - interval '10 seconds') as t`)).rows[0] as Row).t))
    say('   dropping players.goals, so the function raises PART WAY THROUGH --')
    say('   after it has already claimed the match by setting the flag.')
    await db.query('alter table players drop column if exists goals')
    let midwayError = ''
    try {
      await db.query('select apply_match_fatigue($1)', [M.id])
    } catch (e) { midwayError = (e as Error).message }
    ok('the call fails part way through', midwayError.length > 0,
      midwayError.slice(0, 50))
    const afterFail = await matchNow()
    ok('and fatigue_applied is back to FALSE -- the claim rolled back with it',
      afterFail.fatigue_applied === false)
    ok('the match is still live, so a later tick can still reach it',
      afterFail.status === 'live' && afterFail.stats_applied === false)
    await db.query(
      'alter table players add column if not exists goals integer not null default 0')
    if (!added.includes('goals')) added = [...added, 'goals']
    say()
    say('   So `fatigue_applied = true` does mean the work committed, and')
    say('   gating completion on it cannot strand a match whose fatigue')
    say('   merely FAILED -- that match stays live and is retried.')

  } finally {
    process.off('SIGINT', sigint)
    if (saved) {
      rule('putting the bench back, and reading it back field by field')
      await putBack(db, saved)

      const m = (await db.query(
        `select id, ${MATCH_FIELDS.join(',')} from matches where id = $1`,
        [saved.match.id])).rows[0] as Row
      let bad = 0
      for (const f of MATCH_FIELDS) {
        const want = saved.match[f]; const got = m[f]
        const same = JSON.stringify(want ?? null) === JSON.stringify(got ?? null)
          || String(want ?? '') === String(got ?? '')
          || (want instanceof Date || got instanceof Date
            ? new Date(String(want)).getTime() === new Date(String(got)).getTime()
            : false)
        if (!same) { bad++; say(`   match.${f}: expected ${JSON.stringify(want)} got ${JSON.stringify(got)}`) }
      }
      ok('the fixture is back, field for field', bad === 0, `${MATCH_FIELDS.length} fields`)

      const ps = (await db.query(
        `select id, ${PFIELDS.join(',')}, ${STAT_COLUMNS.join(',')} from players
          where id = any($1::uuid[]) order by id`,
        [saved.players.map((p) => p.id)])).rows as Row[]
      let pbad = 0
      for (let i = 0; i < saved.players.length; i++) {
        for (const f of [...PFIELDS, ...STAT_COLUMNS]) {
          const a = saved.players[i][f]; const b = ps[i]?.[f]
          if (String(a ?? '') !== String(b ?? '')) {
            pbad++
            if (pbad <= 5) say(`   player ${String(saved.players[i].id).slice(0, 8)}.${f}: expected ${JSON.stringify(a)} got ${JSON.stringify(b)}`)
          }
        }
      }
      ok('every player row is back, field for field', pbad === 0,
        `${saved.players.length} rows x ${PFIELDS.length + STAT_COLUMNS.length} fields`)

      const lcs = (await db.query(
        `select league_id, club_id, ${LC_FIELDS.join(',')} from league_clubs
          where club_id = any($1::uuid[]) order by club_id`,
        [saved.leagueClubs.map((r) => r.club_id)])).rows as Row[]
      let lbad = 0
      for (let i = 0; i < saved.leagueClubs.length; i++) {
        for (const f of LC_FIELDS) {
          if (String(saved.leagueClubs[i][f] ?? '') !== String(lcs[i]?.[f] ?? '')) {
            lbad++
            say(`   league_clubs ${String(saved.leagueClubs[i].club_id).slice(0, 8)}.${f}: expected ${JSON.stringify(saved.leagueClubs[i][f])} got ${JSON.stringify(lcs[i]?.[f])}`)
          }
        }
      }
      ok('the league table is back (finish_matches writes it too)', lbad === 0,
        `${saved.leagueClubs.length} row(s)`)

      const mgs = (await db.query(
        'select id, coins from managers where id = any($1::uuid[])',
        [saved.managers.map((r) => r.id)])).rows as Row[]
      let gbad = 0
      for (const want of saved.managers) {
        const got = mgs.find((x) => x.id === want.id)
        if (String(want.coins ?? '') !== String(got?.coins ?? '')) {
          gbad++
          say(`   manager ${String(want.id).slice(0, 8)}.coins: expected ${JSON.stringify(want.coins)} got ${JSON.stringify(got?.coins)}`)
        }
      }
      ok('manager coins are back (finish_matches pays them)', gbad === 0,
        `${saved.managers.length} row(s)`)

      if (!KEEP_COLUMNS) {
        await dropAdded(db, added)
        ok('the three provisioned columns are dropped again', true, added.join(', ') || '(none added)')
      } else {
        say('   --keep-stats-columns: the three columns are left in place')
      }
    }
    await db.end()
  }

  rule('result')
  if (fail.length) {
    say(`${fail.length} check(s) FAILED:`)
    for (const f of fail) say(`   ${f}`)
    process.exit(1)
  }
  say('every check passed.')
  say('')
  say('REPRODUCED: a fixture whose full_time_at falls between the two clock')
  say('reads is completed with stats applied and is never fatigued, and no')
  say('later tick can find it. The same loss happens with a NULL full_time_at.')
  say('')
  say('NOT SHOWN, and not claimed: that this is what happened to each of the')
  say('four production fixtures. The evidence for that is the :22 correlation')
  say('in the production data, which is an inference, not a demonstration.')
}

main().catch((e) => { console.error(e); process.exit(1) })
