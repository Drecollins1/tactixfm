/**
 * Tactix FM — a match is not over until its minutes have been counted (101)
 *
 *   npx --yes tsx sim/completion-waits.ts
 *   npx --yes tsx sim/completion-waits.ts restore
 *
 * REGRESSION COVER FOR THE REPAIR. sim/fatigue-clock-gap.ts reproduces the
 * DEFECT against the definitions as they stand. This file installs 101's
 * finish_matches and the route's new selection, and asserts the repair holds
 * -- including the two cases the defect harness could only describe: a
 * prerequisite that fails, and more than twenty fixtures due at once.
 *
 * WHAT 101 CHANGES. One line in finish_matches:
 *
 *     and fatigue_applied = true
 *
 * so a fixture cannot be completed until its played minutes have been
 * applied. Ordering stops depending on two clock reads taken on two
 * different machines.
 *
 * THE ROUTE'S HALF, replicated here and asserted against the route's own
 * text, is three things: reach fixtures with a NULL full_time_at as well
 * (`.lte()` does not match NULL); read both RPC results instead of dropping
 * them; and require restore_lineups to report that it put back EVERY side
 * that has an eleven recorded, because it skips a stale side and returns
 * normally.
 *
 * BENCH ONLY (zmbyehqbmvbooxrhxhkw), through sim/benchOnly.ts. Every row it
 * can touch is recorded before the first write -- all players, all
 * league_clubs, all managers' coins, every fixture it stages, and the
 * installed finish_matches itself -- put back in a `finally`, and read back.
 */

import { Client } from 'pg'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

const SAVE = '.completion-waits/before.json'
const RESTORE_ONLY = process.argv.includes('restore')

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
const iso = (v: unknown) => new Date(v as string).toISOString()
const jsonb = (v: unknown) => (v === null || v === undefined ? null : JSON.stringify(v))

const PFIELDS = ['club_id', 'name', 'squad_role', 'position', 'apps', 'freshness', 'injured_for']
const STAT_COLUMNS = ['goals', 'assists', 'clean_sheets']
const MFIELDS = ['status', 'stats_applied', 'fatigue_applied', 'commentary',
  'home_score', 'away_score', 'lineup_before', 'full_time_at', 'started_at', 'forfeit']
const LC_FIELDS = ['played', 'won', 'drawn', 'lost', 'forfeited',
  'goals_for', 'goals_against', 'points']

interface Saved {
  matches: Row[]
  players: Row[]
  leagueClubs: Row[]
  managers: Row[]
  finishMatches: string
  restoreLineups: string
  addedColumns: string[]
}

/* ------------------------------------------------------------------ *
 *  THE TWO DEFINITIONS, READ FROM THE FILES, NEVER RETYPED
 * ------------------------------------------------------------------ */

/** finish_matches as a migration file defines it, head through its grant. */
function finishMatchesIn(file: string): string | null {
  const t = readFileSync(`supabase/migrations/${file}`, 'utf8').replace(/\r\n/g, '\n')
  const head = 'create or replace function public.finish_matches()'
  const i = t.indexOf(head)
  if (i < 0) return null
  const end = '\ngrant execute on function public.finish_matches() to service_role;'
  const j = t.indexOf(end, i)
  if (j < 0) return null
  return t.slice(i, j + end.length)
}

/** restore_lineups as a migration file defines it, head through its grant. */
function restoreLineupsIn(file: string): string | null {
  const t = readFileSync(`supabase/migrations/${file}`, 'utf8').replace(/\r\n/g, '\n')
  const head = 'create or replace function public.restore_lineups(p_match uuid)'
  const i = t.indexOf(head)
  if (i < 0) return null
  const end = '\ngrant execute on function public.restore_lineups(uuid) to service_role;'
  const j = t.indexOf(end, i)
  if (j < 0) return null
  return t.slice(i, j + end.length)
}

/** Rebuild a CREATE from what pg_proc holds, so the bench's own body goes back. */
function rebuild(prosrc: string): string {
  return `create or replace function public.finish_matches()\n`
    + `returns integer\nlanguage plpgsql\nset search_path = public\nas $$${prosrc}$$;`
}
function rebuildRL(prosrc: string): string {
  return `create or replace function public.restore_lineups(p_match uuid)\n`
    + `returns integer\nlanguage plpgsql\nset search_path = public\nas $$${prosrc}$$;`
}

/* ------------------------------------------------------------------ *
 *  THE ROUTE'S SELECTION, REPLICATED -- AND CHECKED AGAINST THE ROUTE
 * ------------------------------------------------------------------ */

const ROUTE = 'app/api/simulate-due/route.ts'
function assertRouteMatchesThisModel() {
  const t = readFileSync(ROUTE, 'utf8').replace(/\r\n/g, '\n')
  const from = t.indexOf('async function restoreFinished()')
  const body = t.slice(from, t.indexOf('\n}\n', from) + 3)
  rule(`the route's half of 101, as ${ROUTE} writes it`)
  const needs: [string, string][] = [
    ['still selects live, un-counted fixtures', ".eq('status', 'live')"],
    ['reaches full time that has passed', ".lte('full_time_at', cutoff)"],
    ['AND reaches a NULL full_time_at', ".is('full_time_at', null)"],
    /* 102 moved the restoration, the side count and the fatigue into ONE
       database call, so the route makes one RPC and reads its result. The
       count is still required -- inside apply_full_time, where it belongs,
       because two RPCs were two transactions. */
    ['makes the full-time call as one act', "await db.rpc('apply_full_time'"],
    ['and reads its result', "if (error) {"],
    ['and reports what it had to hold back', 'blocked.push'],
  ]
  ok('the route no longer makes the two calls separately',
    !body.includes("db.rpc('restore_lineups'") && !body.includes("db.rpc('apply_match_fatigue'"))
  for (const [what, needle] of needs) ok(what, body.includes(needle))
  ok('run() alerts on a blocked fixture',
    t.includes("alertOwner(\n        'fatigue-blocked'"))
}

async function main() {
  env()
  const PG = process.env.TEST_PG
  const ref = requireBenchConnection(PG)
  const db = new Client({ connectionString: PG })
  await db.connect()
  await requireBenchServer(db, ref)

  let saved: Saved | null = null
  let added: string[] = []
  let aftExisted = false
  const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows as Row[]

  const putBack = async (s: Saved) => {
    for (const m of s.matches) {
      await db.query(
        `update matches set status = $2, stats_applied = $3, fatigue_applied = $4,
           commentary = $5::jsonb, home_score = $6, away_score = $7,
           lineup_before = $8::jsonb, full_time_at = $9, started_at = $10, forfeit = $11
         where id = $1`,
        [m.id, m.status, m.stats_applied, m.fatigue_applied, jsonb(m.commentary),
          m.home_score, m.away_score, jsonb(m.lineup_before), m.full_time_at,
          m.started_at, m.forfeit])
    }
    const live = (await q(
      `select column_name from information_schema.columns
        where table_schema='public' and table_name='players' and column_name = any($1::text[])`,
      [STAT_COLUMNS])).map((r) => String(r.column_name))
    for (const p of s.players) {
      await db.query(
        `update players set club_id=$2, name=$3, squad_role=$4, position=$5,
           apps=$6, freshness=$7, injured_for=$8 where id=$1`,
        [p.id, p.club_id, p.name, p.squad_role, p.position, p.apps, p.freshness, p.injured_for])
      if (live.length) {
        await db.query(
          `update players set ${live.map((c, i) => `${c} = $${i + 2}`).join(', ')} where id = $1`,
          [p.id, ...live.map((c) => p[c] ?? 0)])
      }
    }
    for (const lc of s.leagueClubs) {
      await db.query(
        `update league_clubs set played=$3, won=$4, drawn=$5, lost=$6, forfeited=$7,
           goals_for=$8, goals_against=$9, points=$10 where league_id=$1 and club_id=$2`,
        [lc.league_id, lc.club_id, lc.played, lc.won, lc.drawn, lc.lost,
          lc.forfeited, lc.goals_for, lc.goals_against, lc.points])
    }
    for (const mg of s.managers) {
      await db.query('update managers set coins=$2 where id=$1', [mg.id, mg.coins])
    }
    await db.query(rebuild(s.finishMatches))
    await db.query(rebuildRL(s.restoreLineups))
  }

  /** Last of all: the read-back needs these columns, so they go after it. */
  const dropAdded = async (cols: string[]) => {
    for (const c of cols) {
      if (!STAT_COLUMNS.includes(c)) throw new Error(`refusing to drop ${c}`)
      await db.query(`alter table players drop column if exists ${c}`)
    }
  }

  try {
    if (RESTORE_ONLY) {
      if (!existsSync(SAVE)) throw new Error(`nothing recorded at ${SAVE}`)
      const sv = JSON.parse(readFileSync(SAVE, 'utf8')) as Saved
      await putBack(sv)
      await dropAdded(sv.addedColumns)
      say('bench put back from the recording.')
      return
    }

    assertRouteMatchesThisModel()
    if (fail.length) throw new Error('the route does not match what this models')

    /* ---------------- schema ---------------- */
    rule('the bench schema')
    const have = (await q(
      `select column_name from information_schema.columns
        where table_schema='public' and table_name='players' and column_name = any($1::text[])`,
      [STAT_COLUMNS])).map((r) => String(r.column_name))
    added = STAT_COLUMNS.filter((c) => !have.includes(c))
    for (const c of added) {
      await db.query(`alter table players add column if not exists ${c} integer not null default 0`)
    }
    say(`   provisioned: ${added.join(', ') || '(already present)'}`)

    /* ---------------- choose 22 fixtures ---------------- */
    rule('the fixtures')
    const pool = await q(
      `select m.* from matches m
        where m.league_id is not null and coalesce(m.is_friendly,false) = false
        order by m.match_date desc, m.id limit 22`)
    if (pool.length < 22) throw new Error(`only ${pool.length} usable fixtures on the bench`)
    const M = pool[0]
    const H = M.home_club_id as string
    const A = M.away_club_id as string
    say(`   one fixture for the ordinary cases: ${String(M.id)}`)
    say(`   and ${pool.length - 1} more, to put more than twenty in front of one tick`)

    /* ---------------- record EVERYTHING reachable ---------------- */
    const playersBefore = await q(
      `select id, ${PFIELDS.join(',')}, ${STAT_COLUMNS.join(',')} from players order by id`)
    const lcBefore = await q(
      `select league_id, club_id, ${LC_FIELDS.join(',')} from league_clubs order by club_id`)
    const mgBefore = await q('select id, coins from managers order by id')
    const fmBefore = String((await q(
      `select prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='public' and proname='finish_matches'`))[0].prosrc)
    const rlBefore = String((await q(
      `select prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='public' and proname='restore_lineups'`))[0].prosrc)
    const matchesBefore = await q(
      `select id, ${MFIELDS.join(',')} from matches where id = any($1::uuid[]) order by id`,
      [pool.map((m) => m.id)])

    saved = { matches: matchesBefore, players: playersBefore, leagueClubs: lcBefore,
      managers: mgBefore, finishMatches: fmBefore, restoreLineups: rlBefore,
      addedColumns: added }
    mkdirSync('.completion-waits', { recursive: true })
    writeFileSync(SAVE, JSON.stringify(saved, null, 1))
    say(`\n   recorded ${playersBefore.length} players, ${lcBefore.length} league_clubs,`)
    say(`   ${mgBefore.length} managers, ${matchesBefore.length} fixtures and the installed`)
    say(`   finish_matches (${fmBefore.length} chars) to ${SAVE}`)

    /* ---------------- install 101 ---------------- */
    rule('installing 101')
    const NEW = finishMatchesIn('101_a_match_is_not_over_until_its_minutes_are_counted.sql')
    const OLD = finishMatchesIn('086_a_match_that_stopped.sql')
    if (!NEW || !OLD) throw new Error('could not read a definition from its migration')
    ok('101 is 086 plus exactly one line',
      NEW.split('\n').length === OLD.split('\n').length + 1)
    ok('and the line is the gate', NEW.includes('and fatigue_applied = true'))
    ok("production's coin rates are carried over untouched",
      NEW.includes('3000 * t.cw + 1000 * t.cd') && NEW.includes("when 'Elite' then 22.5"))
    ok('the forfeit semantics are carried over untouched',
      NEW.includes("forfeit is distinct from 'both'")
      && NEW.includes("count(*) filter (where forfeit = 'both')"))
    ok('the awarded-score coalesce is carried over untouched',
      NEW.includes('coalesce(awarded_home, home_score)'))
    await db.query(NEW)

    /**
     * AND 082's restore_lineups, because the bench is not running it.
     *
     * The bench's installed copy is 1335 characters and has neither the
     * "all eleven are still at this club" check nor the distinct-eleven
     * check; 082's is 3303 and has both. That matters here because the
     * whole point of reading restore_lineups' COUNT is that it skips a
     * side whose snapshot has gone stale -- a pre-082 copy skips nothing,
     * so R3 would pass vacuously against it.
     *
     * This is a fact about this bench's state and nothing more. It is NOT
     * a claim about production, where the capture is what will say.
     */
    const RL = restoreLineupsIn('082_restore_lineups_checks_the_squad.sql')
    if (!RL) throw new Error('could not read restore_lineups from 082')
    /* and 102's apply_full_time, which is what the route now calls. It is
       not on this bench, so it is dropped again in the `finally`. */
    aftExisted = (await q(
      `select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='public' and proname='apply_full_time'`)).length > 0
    const AFT = (() => {
      const t = readFileSync(
        'supabase/migrations/102_the_squad_page_waits_for_the_whistle.sql', 'utf8')
        .replace(/\r\n/g, '\n')
      const h = 'create or replace function public.apply_full_time(p_match uuid)'
      const i = t.indexOf(h)
      if (i < 0) throw new Error('apply_full_time not found in 102')
      const j = t.indexOf('\n$$;', i)
      return t.slice(i, j + 4)
    })()
    await db.query(AFT)
    const rlStale = !/club_id = v_club and id = any\(v_xi\)/.test(rlBefore)
    say(`   the bench's restore_lineups is ${rlBefore.length} chars`
      + `${rlStale ? ' and PRE-082 (no squad checks)' : ''}`)
    say(`   installing 082's, and putting the bench's own back at the end`)
    await db.query(RL)
    ok('082\'s restore_lineups is installed', /club_id = v_club and id = any\(v_xi\)/.test(
      String((await q(`select prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='public' and proname='restore_lineups'`))[0].prosrc)))

    /* ---------------- the staging helpers ---------------- */
    const squadOf = async (club: string, gk: boolean) => (await q(
      `select id from players where club_id=$1 and position ${gk ? '=' : '<>'} 'GK' order by id`,
      [club])).map((r) => String(r.id))
    const hGK = await squadOf(H, true); const hOut = await squadOf(H, false)
    const aGK = await squadOf(A, true); const aOut = await squadOf(A, false)
    if (!hGK.length || !aGK.length || hOut.length < 12 || aOut.length < 12) {
      throw new Error('squads too small on the chosen fixture')
    }
    const SHEET = {
      home: { xi: [hGK[0], ...hOut.slice(0, 10)], bench: hOut.slice(10, 12) },
      away: { xi: [aGK[0], ...aOut.slice(0, 10)], bench: aOut.slice(10, 12) },
    }
    const STARTER = hOut[0]
    const SUB = hOut[10]
    const COMMENTARY = [{ type: 'kickoff', minute: 0 },
      { type: 'goal', team: 'home', minute: 25, player: 'staged', playerId: STARTER },
      { type: 'full_time', minute: 90 }]

    const stage = async (id: string, fullTimeAt: string | null, sheet: unknown) => {
      await db.query(
        `update matches set status='live', stats_applied=false, fatigue_applied=false,
           commentary=$2::jsonb, home_score=1, away_score=0, lineup_before=$3::jsonb,
           full_time_at=$4, started_at=now() - interval '10 minutes', forfeit=null
         where id=$1`, [id, jsonb(COMMENTARY), jsonb(sheet), fullTimeAt])
    }
    const resetSquads = async () => {
      await db.query(`update players set squad_role='Starting XI' where id = any($1::uuid[])`,
        [[...SHEET.home.xi, ...SHEET.away.xi]])
      await db.query(`update players set squad_role='Bench' where id = any($1::uuid[])`,
        [[...SHEET.home.bench, ...SHEET.away.bench]])
      await db.query(
        `update players set apps=0, freshness=60, injured_for=0, goals=0, assists=0,
           clean_sheets=0 where club_id = any($1::uuid[])`, [[H, A]])
    }

    /** The route's restoreFinished under 101, replicated. Returns blocked ids. */
    const tick = async () => {
      const cutoff = iso(((await q('select now() as t'))[0]).t)
      const due = await q(
        `select id, lineup_before from matches
          where status='live' and stats_applied=false and full_time_at <= $1 limit 20`, [cutoff])
      const never = await q(
        `select id, lineup_before from matches
          where status='live' and stats_applied=false and full_time_at is null limit 20`)
      const seen = new Set<string>()
      const rows = [...due, ...never].filter((r) =>
        (seen.has(String(r.id)) ? false : (seen.add(String(r.id)), true)))
      const blocked: string[] = []
      let done = 0
      for (const r of rows) {
        /* 102: one call, one transaction. The side count is checked inside
           apply_full_time, and a shortfall raises rather than returning. */
        try { await db.query('select apply_full_time($1)', [r.id]) }
        catch { blocked.push(String(r.id)); continue }
        done++
      }
      const n = Number(((await q('select finish_matches() as n'))[0]).n)
      return { blocked, done, completed: n }
    }

    const matchNow = async (id: string) => (await q(
      `select status, stats_applied, fatigue_applied from matches where id=$1`, [id]))[0]
    const appsOf = async (id: string) =>
      Number(((await q('select apps from players where id=$1', [id]))[0]).apps)

    /* ================================================================== *
     *  R1 -- THE GAP IS CLOSED
     * ================================================================== */
    rule('R1 -- full time between the two reads is no longer lost')
    const two = (await q(`select now() as t1, (now() + interval '1.5 seconds') as ft`))[0]
    await stage(String(M.id), iso(two.ft), SHEET)
    await resetSquads()
    /* the first tick: full time has not passed, so nothing is done for it */
    const cutoff1 = iso(two.t1)
    const seen1 = await q(
      `select id from matches where status='live' and stats_applied=false
        and full_time_at <= $1 limit 20`, [cutoff1])
    ok('the fatigue pass still does not see it at T1', !seen1.some((r) => r.id === M.id))
    for (let i = 0; i < 40; i++) {
      if (((await q('select (now() > $1) as p', [iso(two.ft)]))[0]).p === true) break
      await new Promise((r) => setTimeout(r, 250))
    }
    const n1 = Number(((await q('select finish_matches() as n'))[0]).n)
    const afterGap = await matchNow(String(M.id))
    ok('and finish_matches now REFUSES to complete it', Number(n1) === 0)
    ok('it is still live, waiting for its minutes', afterGap.status === 'live')
    ok('and still un-counted', afterGap.fatigue_applied === false)

    rule('R1b -- the next tick picks it up and completes it properly')
    const t1 = await tick()
    ok('nothing was blocked', t1.blocked.length === 0, JSON.stringify(t1.blocked))
    ok('the fixture was fatigued', (await matchNow(String(M.id))).fatigue_applied === true)
    ok('and completed in the same tick', (await matchNow(String(M.id))).status === 'completed')
    ok('the man on the sheet got the appearance', (await appsOf(STARTER)) === 1)

    /* ================================================================== *
     *  R2 -- A NULL full_time_at IS REACHED NOW
     * ================================================================== */
    rule('R2 -- a NULL full_time_at is no longer invisible')
    await stage(String(M.id), null, SHEET)
    await resetSquads()
    const t2 = await tick()
    ok('the pass reached it despite the NULL', t2.done >= 1)
    const after2 = await matchNow(String(M.id))
    ok('it was fatigued', after2.fatigue_applied === true)
    ok('and completed', after2.status === 'completed')

    /* ================================================================== *
     *  R3 -- A PREREQUISITE THAT FAILS HOLDS THE FIXTURE
     * ================================================================== */
    rule('R3 -- restore_lineups cannot put a side back: the fixture waits')
    await stage(String(M.id), iso(((await q(
      `select (now() - interval '10 seconds') as t`))[0]).t), SHEET)
    await resetSquads()
    /* make the home sheet stale the way a transfer would: one of the eleven
       is no longer at this club, so restore_lineups skips that side */
    const third = (await q(
      `select id from clubs where id <> $1 and id <> $2 order by id limit 1`, [H, A]))[0]
    await db.query('update players set club_id=$2 where id=$1', [STARTER, third.id])
    const before3 = await appsOf(SUB)
    const probe3 = await q('select lineup_before from matches where id=$1', [M.id])
    const lb3 = probe3[0].lineup_before as Record<string, { xi?: unknown[] }> | null
    say(`   one of the home eleven has been sold on, so the sheet is stale:`)
    say(`   men of the home xi still at that club: ${Number(((await q(
      'select count(*)::int n from players where club_id=$1 and id = any($2::uuid[])',
      [H, SHEET.home.xi]))[0]).n)} of 11`)
    say(`   both sides have an eleven recorded: ${Object.keys(lb3 ?? {}).sort().join(', ')}`)
    const t3 = await tick()
    ok('the fixture is reported blocked', t3.blocked.includes(String(M.id)),
      JSON.stringify(t3.blocked))
    const after3 = await matchNow(String(M.id))
    ok('it was NOT fatigued', after3.fatigue_applied === false)
    ok('it was NOT completed', after3.status === 'live')
    ok('and nobody was credited in its place', (await appsOf(SUB)) === before3)
    await db.query('update players set club_id=$2 where id=$1', [STARTER, H])

    /* ================================================================== *
     *  R4 -- A DELAYED RETRY, NOT ONLY THE NEXT TICK
     * ================================================================== */
    rule('R4 -- a DELAYED retry, after a manager has re-picked')
    await stage(String(M.id), iso(((await q(
      `select (now() - interval '10 seconds') as t`))[0]).t), SHEET)
    await resetSquads()
    say('   the fixture waits. Meanwhile the manager re-picks: set_lineup has')
    say('   no live-match guard, so this is allowed today and must be survived.')
    await db.query(`update players set squad_role='Bench' where id=$1`, [STARTER])
    await db.query(`update players set squad_role='Starting XI' where id=$1`, [SUB])
    const t4 = await tick()
    ok('nothing was blocked', t4.blocked.length === 0, JSON.stringify(t4.blocked))
    ok('the man who PLAYED is credited', (await appsOf(STARTER)) === 1)
    ok('the man who did not is not', (await appsOf(SUB)) === 0)
    say('   restore_lineups put the sheet back first, so the delay did not')
    say('   move the credit. This is the case a late replay gets wrong.')

    /* ================================================================== *
     *  R5 -- MORE THAN TWENTY DUE AT ONCE
     * ================================================================== */
    rule('R5 -- twenty-two fixtures due in one tick')
    const past = iso(((await q(`select (now() - interval '10 seconds') as t`))[0]).t)
    for (const m of pool) await stage(String(m.id), past, null)
    await resetSquads()
    const dueNow = Number(((await q(
      `select count(*)::int n from matches where status='live' and stats_applied=false
        and full_time_at <= now()`))[0]).n)
    ok('twenty-two are due, more than the page of twenty', dueNow === 22, `${dueNow}`)
    const t5 = await tick()
    say(`   one tick: fatigued ${t5.done}, completed ${t5.completed}, blocked ${t5.blocked.length}`)
    ok('the page is twenty, so twenty were fatigued', t5.done === 20, `${t5.done}`)
    ok('and exactly those twenty were completed', t5.completed === 20, `${t5.completed}`)
    const strandedUnfatigued = Number(((await q(
      `select count(*)::int n from matches
        where id = any($1::uuid[]) and status='completed' and fatigue_applied=false`,
      [pool.map((m) => m.id)]))[0]).n)
    ok('NOT ONE was completed without its minutes', strandedUnfatigued === 0,
      `${strandedUnfatigued} such fixture(s)`)
    const t5b = await tick()
    say(`   next tick: fatigued ${t5b.done}, completed ${t5b.completed}`)
    ok('the remaining two are picked up next tick', t5b.done === 2, `${t5b.done}`)
    const leftOver = Number(((await q(
      `select count(*)::int n from matches
        where id = any($1::uuid[]) and fatigue_applied=false`, [pool.map((m) => m.id)]))[0]).n)
    ok('all twenty-two ended up counted', leftOver === 0, `${leftOver} left`)

    /* ================================================================== *
     *  WHY THE TWO CALLS HAD TO BECOME ONE -- both closed by 102
     * ================================================================== *
     *
     * These two were open gaps when 101 went on the branch, and they are
     * why 102 exists. They are kept because they are the EVIDENCE for that
     * decision, and because a reader asking "why is full time a single
     * database function, and why does the Squad page refuse mid-match?"
     * should find the answer demonstrated rather than asserted.
     *
     * Both reach past the doors 102 closed, on purpose: the re-pick below
     * is a raw UPDATE rather than set_lineup, and the full-time pass below
     * is the old two-call shape rather than apply_full_time. That is the
     * only way to show the behaviour they describe -- and that it takes
     * going round the front door to show it at all is the point.
     *
     * The closures themselves are covered where they belong, with 102
     * installed, in sim/squad-waits-for-the-whistle.ts: the permanent XI is
     * refused while a match is live (case 2), and a save arriving while the
     * whistle is processed cannot get between the restoration and the
     * fatigue (case 3).
     */
    const gaps: string[] = []
    const xiAt = async (club: string) => (await q(
      `select id from players where club_id=$1 and squad_role='Starting XI' order by id`,
      [club])).map((r) => String(r.id))
    const benchAt = async (club: string) => (await q(
      `select id from players where club_id=$1 and squad_role='Bench' order by id`,
      [club])).map((r) => String(r.id))
    const sameSet = (a: string[], b: string[]) =>
      a.length === b.length && a.every((x, i) => x === b[i])

    rule('why 1 -- a re-pick during the wait would be written over (102 refuses it)')
    await stage(String(M.id), iso(((await q(
      `select (now() - interval '10 seconds') as t`))[0]).t), SHEET)
    await resetSquads()
    /* the manager re-picks while the fixture waits: this is what set_lineup
       writes, and set_lineup has no live-match guard */
    await db.query(`update players set squad_role='Bench' where id=$1`, [STARTER])
    await db.query(`update players set squad_role='Starting XI' where id=$1`, [SUB])
    const pickedXi = await xiAt(H)
    const pickedBench = await benchAt(H)
    const g1 = await tick()
    ok('the fixture went through', g1.blocked.length === 0)
    const xiAfter = await xiAt(H)
    const benchAfter = await benchAt(H)
    const xiKept = sameSet(pickedXi, xiAfter)
    const benchKept = sameSet(pickedBench, benchAfter)
    say(`   the manager's saved XI survived the retry: ${xiKept}`)
    say(`   the manager's saved bench survived the retry: ${benchKept}`)
    ok('the saved XI does NOT survive -- restore_lineups writes the kickoff'
      + ' sheet back over it', !xiKept)
    ok('nor does the saved bench', !benchKept)
    ok('attribution is still correct, which is the trade being made',
      (await appsOf(STARTER)) === 1 && (await appsOf(SUB)) === 0)
    if (!xiKept || !benchKept) {
      gaps.push('a re-pick made while a fixture waits would be overwritten'
        + ' at full time -- which is why 102 refuses the re-pick')
    }
    say()
    say('   This is restore_lineups doing its job -- undoing substitutions --')
    say('   and it is true TODAY in the one tick between full time and')
    say('   completion. 101 does not introduce it, but it WIDENS the window:')
    say('   a fixture held back waits ticks, not one tick. It is the cost of')
    say('   holding, and it belongs in the decision rather than in a footnote.')

    rule('why 2 -- the OLD two-call shape let a save land between them')
    await stage(String(M.id), iso(((await q(
      `select (now() - interval '10 seconds') as t`))[0]).t), SHEET)
    await resetSquads()
    /* step 1 of the pass, on its own transaction */
    const restoredG2 = Number(((await q(
      'select restore_lineups($1) as n', [M.id]))[0]).n)
    ok('restore_lineups succeeds and reports BOTH sides', restoredG2 === 2,
      `returned ${restoredG2}`)
    /* ...and here, before step 2, the manager saves a side */
    await db.query(`update players set squad_role='Bench' where id=$1`, [STARTER])
    await db.query(`update players set squad_role='Starting XI' where id=$1`, [SUB])
    /* step 2, its own transaction, reading squad_role as it now stands */
    await db.query('select apply_match_fatigue($1)', [M.id])
    const g2Starter = await appsOf(STARTER)
    const g2Sub = await appsOf(SUB)
    say(`   the man who played   apps = ${g2Starter}`)
    say(`   the man who did not  apps = ${g2Sub}`)
    ok('the man who played is NOT credited', g2Starter === 0)
    ok('the man who did not play IS credited, tired and injury-rolled',
      g2Sub === 1)
    if (g2Starter === 0 && g2Sub === 1) {
      gaps.push('a save between restore_lineups and apply_match_fatigue moved'
        + ' the credit, and the restoration count could not see it -- which is'
        + ' why 102 makes full time one transaction')
    }
    say()
    say('   The count returned by restore_lineups was 2 -- a complete, honest')
    say('   success -- and the attribution is still wrong. Two RPCs are two')
    say('   transactions, and nothing holds the squad between them. Reading')
    say('   the count protects against a STALE SHEET, which is a different')
    say('   thing, and it was never going to protect against this.')
    say()
    say('   Narrow today: the window is the round trip between two calls, and')
    say('   it needs a manager saving a side in exactly that interval. But it')
    say('   is a real race, it is silent, and 101 makes the fixture it affects')
    say('   wait longer rather than less.')

    rule('what these two showed, and what was done about it')
    for (const g of gaps) say(`   -> ${g}`)

  } finally {
    if (saved) {
      rule('putting the bench back, and reading it back')
      await putBack(saved)

      const ms = await q(`select id, ${MFIELDS.join(',')} from matches
        where id = any($1::uuid[]) order by id`, [saved.matches.map((m) => m.id)])
      let mbad = 0
      for (let i = 0; i < saved.matches.length; i++) {
        for (const f of MFIELDS) {
          const a = saved.matches[i][f]; const b = ms[i]?.[f]
          const same = JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
            || String(a ?? '') === String(b ?? '')
          if (!same) { mbad++; if (mbad <= 5) say(`   match ${String(saved.matches[i].id).slice(0, 8)}.${f}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`) }
        }
      }
      ok('every staged fixture is back', mbad === 0, `${saved.matches.length} fixtures`)

      const ps = await q(
        `select id, ${PFIELDS.join(',')}, ${STAT_COLUMNS.join(',')} from players order by id`)
      let pbad = 0
      for (let i = 0; i < saved.players.length; i++) {
        for (const f of [...PFIELDS, ...STAT_COLUMNS]) {
          if (String(saved.players[i][f] ?? '') !== String(ps[i]?.[f] ?? '')) {
            pbad++
            if (pbad <= 5) say(`   player ${String(saved.players[i].id).slice(0, 8)}.${f}: ${JSON.stringify(saved.players[i][f])} -> ${JSON.stringify(ps[i]?.[f])}`)
          }
        }
      }
      ok('every player row is back', pbad === 0,
        `${saved.players.length} rows x ${PFIELDS.length + STAT_COLUMNS.length} fields`)

      const lcs = await q(
        `select league_id, club_id, ${LC_FIELDS.join(',')} from league_clubs order by club_id`)
      let lbad = 0
      for (let i = 0; i < saved.leagueClubs.length; i++) {
        for (const f of LC_FIELDS) {
          if (String(saved.leagueClubs[i][f] ?? '') !== String(lcs[i]?.[f] ?? '')) lbad++
        }
      }
      ok('the whole league table is back', lbad === 0, `${saved.leagueClubs.length} rows`)

      const mgs = await q('select id, coins from managers order by id')
      let gbad = 0
      for (let i = 0; i < saved.managers.length; i++) {
        if (String(saved.managers[i].coins ?? '') !== String(mgs[i]?.coins ?? '')) gbad++
      }
      ok('every manager\'s coins are back', gbad === 0, `${saved.managers.length} managers`)

      const fmNow = String((await q(
        `select prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and proname='finish_matches'`))[0].prosrc)
      ok('the bench\'s own finish_matches is back, character for character',
        fmNow === saved.finishMatches,
        `${fmNow.length} chars vs ${saved.finishMatches.length}`)
      const rlNow = String((await q(
        `select prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and proname='restore_lineups'`))[0].prosrc)
      ok('and the bench\'s own restore_lineups is back, character for character',
        rlNow === saved.restoreLineups,
        `${rlNow.length} chars vs ${saved.restoreLineups.length}`)

      if (!aftExisted) {
        await db.query('drop function if exists public.apply_full_time(uuid)')
        ok('apply_full_time is taken away again -- it was not on this bench', true)
      }
      await dropAdded(added)
      ok('the provisioned columns are gone again', true, added.join(', ') || '(none)')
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
  say('101 holds: the gap, the NULL full_time_at and the page of twenty all')
  say('stop losing fixtures; a failed prerequisite holds its fixture instead')
  say('of crediting the wrong men; a DELAYED retry still credits the sheet.')
  say('')
  say('The last two cases are not failures and not open gaps: they are the')
  say('evidence for 102, which closes both. Their own cover, with 102')
  say('installed, is sim/squad-waits-for-the-whistle.ts.')
}

main().catch((e) => { console.error(e); process.exit(1) })
