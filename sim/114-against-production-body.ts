/**
 * Tactix FM — 114 against the body production is actually running
 *
 *   npx --yes tsx sim/114-against-production-body.ts "<capture.csv>"
 *
 * THE BENCH ONLY, AND NOTHING LASTS. The captured bodies are installed on the
 * bench inside ONE transaction that always rolls back. Nothing is read from
 * production and nothing is written to it: the only thing that ever came from
 * there is a CSV of text, exported by hand.
 *
 * WHY THIS EXISTS, WHEN sim/prizes-114-rehearsal.ts ALREADY REHEARSES.
 *
 * That one rehearses against the BENCH's apply_rollover, which is migration
 * 004's text. Production's is not: it differs in two hand-applied places in
 * step 8, and it is stored with carriage returns because it was pasted into
 * the SQL editor out of a Windows checkout. A rehearsal that never sees that
 * body has not rehearsed the install that is actually going to happen.
 *
 * So this one installs the captured text verbatim -- carriage returns and
 * all -- proves the bench is now running production's exact bytes, and then
 * puts 114 through it:
 *
 *   1. the installed body matches the capture to the character, stored md5
 *      included, which is the proof that the CSV round-tripped intact
 *   2. 114 installs, its baseline guard accepting 6fdba05... on its own
 *   3. nothing around the body moved: owner, ACL, grants, security,
 *      search_path, volatility, strictness, leakproofness, parallel safety,
 *      the trigger and its enabled state
 *   4. 114_ROLLBACK.sql -- the reverse splice -- puts it back
 *   5. so does 114_ROLLBACK_PRODUCTION.sql, generated from this same capture,
 *      on its own, from a freshly installed 114
 *   6. and after either one, a legacy rollover and its prize still work
 */
import { Client, type QueryResult } from 'pg'
import { readFileSync, existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { requireBenchConnection, requireBenchServer } from './benchOnly'
import { FNS, lf, loadCapture, type CaptureRow } from './capture114'

const ROOT = path.join(import.meta.dirname ?? __dirname, '..')
const MIG = path.join(ROOT, 'supabase', 'migrations')
const file = (n: string) => readFileSync(path.join(MIG, n), 'utf8')

const envFile = path.join(ROOT, '.env.test.local')
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const at = line.indexOf('=')
    if (at < 0 || line.trimStart().startsWith('#')) continue
    const k = line.slice(0, at).trim()
    if (!process.env[k]) process.env[k] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
  }
}

const CSV = process.argv[2]
if (!CSV) {
  console.error('name the capture: npx --yes tsx sim/114-against-production-body.ts "<capture.csv>"')
  process.exit(2)
}

let passed = 0
let failed = 0
function ok(label: string, good: boolean, detail = '') {
  if (good) passed++
  else failed++
  console.log(`   ${good ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`)
}
function eq(label: string, got: unknown, want: unknown) {
  const same = JSON.stringify(got) === JSON.stringify(want)
  ok(label, same, same ? String(got) : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`)
}
async function num(c: Client, sql: string, args: unknown[] = []) {
  const r = await c.query(sql, args)
  return Number(Object.values(r.rows[0] ?? {})[0] ?? 0)
}
async function refusal(c: Client, sql: string, args: unknown[] = []) {
  await c.query('savepoint expect')
  try {
    await c.query(sql, args)
    await c.query('release savepoint expect')
    return null
  } catch (e) {
    await c.query('rollback to savepoint expect')
    return e instanceof Error ? e.message : String(e)
  }
}

type Captured = Record<string, Record<string, unknown>>
async function capture(c: Client): Promise<Captured> {
  const r: QueryResult = await c.query(file('114_CAPTURE_PRODUCTION.sql'))
  const out: Captured = {}
  for (const row of r.rows) out[String(row.name)] = row
  return out
}

/**
 * The properties a restoration has to match. `md5_as_stored` is NOT among
 * them: splice_once installs LF-normalised text, so a body that arrived with
 * carriage returns has none after a splice and a reverse splice. md5 over
 * LF-normalised text is the comparison 111 established, and 105 proved that
 * difference to be the whole story for this very function.
 */
const AROUND = [
  'identity_args', 'signature', 'result_type', 'language', 'owner', 'acl',
  'acl_statements', 'security', 'config', 'volatility', 'is_strict',
  'leakproof', 'parallel', 'trigger_def',
]

function againstCapture(label: string, live: Captured, csv: Record<string, CaptureRow>,
  withBody: boolean) {
  for (const fn of FNS) {
    const a = live[fn]
    const b = csv[fn]
    if (!a || !b) { ok(`${label}: ${fn} on both sides`, false, 'missing'); continue }
    const diffs: string[] = []
    for (const k of AROUND) {
      if (String(a[k] ?? '') !== String(b[k] ?? '')) diffs.push(k)
    }
    if (withBody) {
      if (String(a.md5_lf) !== b.md5_lf) diffs.push('md5_lf')
      if (lf(String(a.definition)) !== lf(b.definition)) diffs.push('definition')
    }
    ok(`${label}: ${fn} matches the capture on ${AROUND.length + (withBody ? 2 : 0)} properties`,
      diffs.length === 0, diffs.length ? `differs on ${diffs.join(', ')}` : '')
  }
}

// --------------------------------------------------------------- staging

function world() {
  return {
    seasonOld: randomUUID(), seasonNew: randomUUID(), leagueId: randomUUID(),
    managerId: randomUUID(),
    clubIds: Array.from({ length: 20 }, () => randomUUID()),
  }
}
function fixtures(ids: string[], leagueId: string, start: Date) {
  const n = ids.length
  const out: Record<string, unknown>[] = []
  for (let leg = 0; leg < 2; leg++) {
    const rot = [...ids]
    for (let round = 0; round < n - 1; round++) {
      for (let i = 0; i < n / 2; i++) {
        const a = rot[i]
        const b = rot[n - 1 - i]
        out.push({
          league_id: leagueId, round: leg * (n - 1) + round + 1,
          home_club_id: leg === 0 ? a : b, away_club_id: leg === 0 ? b : a,
          match_date: new Date(start.getTime() + out.length * 60_000).toISOString(),
        })
      }
      rot.splice(1, 0, rot.pop()!)
    }
  }
  return out
}

/**
 * A legacy rollover and its prize, through whatever apply_rollover is
 * installed at the time. The plan carries NO share, as pre-114 code builds
 * it, and the prize is the old eligible-gated one.
 */
async function legacyPathWorks(c: Client, label: string) {
  await c.query('savepoint legacy')
  const w = world()
  const human = w.clubIds[0]
  await c.query(
    `insert into seasons (id, season_number, start_date, end_date, is_active)
     values ($1, 9114, now() - interval '7 days', now(), true)`, [w.seasonOld])
  await c.query('insert into managers (id, email, username, coins) values ($1, $2, $3, 0)',
    [w.managerId, `p114-${w.managerId.slice(0, 8)}@example.invalid`, 'p114'])
  await c.query(`insert into leagues (id, name, tier, season_id) values ($1, $2, 'Bronze', $3)`,
    [w.leagueId, `Prod Body League ${label}`, w.seasonOld])
  for (const [i, id] of w.clubIds.entries()) {
    await c.query(
      `insert into clubs (id, name, league_tier, badge_color, home_kit_color, away_kit_color,
                          selected_formation, selected_tactic, claimed_by, squad_selected_at)
       values ($1, $2, 'Bronze', '#111111', '#111111', '#FFFFFF', '4-4-2', 'balanced', $3, $4)`,
      [id, `Prod ${label} Club ${i + 1}`, id === human ? w.managerId : null,
        id === human ? new Date(Date.now() - 6 * 86_400_000).toISOString() : null])
    await c.query(
      `insert into league_clubs (league_id, club_id, rotation_slot, played, won, drawn, lost,
                                 goals_for, goals_against, points)
       values ($1, $2, $3, 38, 10, 10, 18, 30, 40, 40)`, [w.leagueId, id, i + 1])
  }
  const day = 86_400_000
  const plan = {
    old_season_id: w.seasonOld,
    new_season: {
      id: w.seasonNew, season_number: 9115,
      start_date: new Date(Date.now() + day).toISOString(),
      end_date: new Date(Date.now() + 8 * day).toISOString(),
      transfer_window_1_open: new Date(Date.now() + day).toISOString(),
      transfer_window_1_close: new Date(Date.now() + 2 * day).toISOString(),
      transfer_window_2_open: new Date(Date.now() + day).toISOString(),
      transfer_window_2_close: new Date(Date.now() + 2 * day).toISOString(),
    },
    results: [{
      club_id: human, manager_id: w.managerId, club_name: `Prod ${label} Club 1`,
      league_name: `Prod Body League ${label}`, tier: 'Bronze', position: 2,
      played: 38, won: 10, drawn: 10, lost: 18, goals_for: 30, goals_against: 40,
      points: 40, outcome: 'stayed', eligible: true,
    }],
    delete_club_ids: [], delete_league_ids: [], keep_league_ids: [w.leagueId],
    new_leagues: [], new_clubs: [], new_players: [], tier_changes: [],
    memberships: w.clubIds.map((cid, i) => ({ league_id: w.leagueId, club_id: cid, rotation_slot: i + 1 })),
    fixtures: fixtures(w.clubIds, w.leagueId, new Date(Date.now() + day)),
  }
  const err = await refusal(c, 'select public.apply_rollover($1::jsonb)', [JSON.stringify(plan)])
  ok(`${label}: a legacy plan rolls over on this body`, err === null, err ?? 'no error')
  eq(`${label}: the result row was written`,
    await num(c, 'select count(*) from season_results where club_id = $1', [human]), 1)
  const ageing = {
    season_id: w.seasonOld, new_season_id: w.seasonNew,
    updates: [], retire: [], youth: [], roles: [], academy: [], academy_out: [],
    notices: [], prizes: [{ manager_id: w.managerId, amount: 25000 }],
  }
  const aerr = await refusal(c, 'select public.apply_ageing($1::jsonb)', [JSON.stringify(ageing)])
  ok(`${label}: and the prize is paid`, aerr === null, aerr ?? 'no error')
  eq(`${label}: second in Bronze, in full`,
    await num(c, 'select coins from managers where id = $1', [w.managerId]), 25000)
  await c.query('rollback to savepoint legacy')
}

/**
 * 114_PREFLIGHT.sql's own verdict row, and what it is holding on.
 *
 * `crlf` submits the file with Windows line endings, which is what the
 * Supabase SQL editor does to anything pasted into it. It is not a detail:
 * the first production run of this preflight reported 0 hits for both
 * anchors while both md5s matched their baselines exactly, because the body
 * was being stripped of carriage returns and the submitted anchor was not.
 * Every bench run had passed, because node-postgres sends the file's own LF
 * bytes. A green bench proves nothing about the paste path.
 */
async function preflight(c: Client, crlf = false) {
  const text = file('114_PREFLIGHT.sql')
  const r = await c.query(crlf ? text.replace(/\r?\n/g, '\r\n') : text)
  const verdict = r.rows.find((x) => Number(x.ord) === 99)
  const stops = r.rows.filter((x) => x.verdict === 'STOP').map((x) => String(x.item))
  return { verdict: String(verdict?.value ?? '(no verdict row)'), stops }
}

/**
 * 114_RELEASE_DAY.sql, run inside the harness's own transaction.
 *
 * `begin;` becomes `savepoint w;` and `commit;` becomes `release savepoint w;`
 * -- TWO LINES, and the substitution is asserted to have hit exactly two --
 * because the file's real `commit;` would commit this harness's staging to
 * the bench, which is the one thing it must never do. What is lost by the
 * substitution is nothing: that `begin; ... commit;` is atomic is a property
 * of Postgres, not of this file, and that the file IS begin + the reviewed
 * migration + commit is proved by `make-114-release-day.ts check`. What is
 * kept is everything that matters here -- the exact text in between, running
 * as one unit, with its guards able to abort it.
 */
function releaseDayAsSavepoint() {
  const text = file('114_RELEASE_DAY.sql')
  const begun = text.replace(/^begin;$/m, 'savepoint w;')
  const closed = begun.replace(/^commit;$/m, 'release savepoint w;')
  if (begun === text || closed === begun) {
    throw new Error('114_RELEASE_DAY.sql no longer has a bare begin; / commit; to substitute')
  }
  return closed
}

/** install the captured bodies verbatim, carriage returns and all */
async function installCaptured(c: Client, csv: Record<string, CaptureRow>) {
  for (const fn of FNS) {
    const body = csv[fn].definition.replace(/;\s*$/, '')
    await c.query(body)
  }
}

// =========================================================================

async function main() {
  const { byName: csv } = loadCapture(CSV)
  console.log(`\nthe capture: ${path.basename(CSV)}`)
  for (const fn of FNS) {
    console.log(`   ${fn.padEnd(34)} md5(LF) ${csv[fn].md5_lf}  stored ${csv[fn].md5_as_stored}`
      + `  ${csv[fn].cr_count} carriage returns`)
  }

  const ref = requireBenchConnection(process.env.TEST_PG)
  const c = new Client({ connectionString: process.env.TEST_PG })
  await c.connect()
  await requireBenchServer(c, ref)

  await c.query('begin')
  try {
    console.log('\nA. THE PREFLIGHT HOLDS ON A BODY IT DOES NOT RECOGNISE')
    console.log('------------------------------------------------------')
    /**
     * Before anything is installed: the bench is running its OWN
     * apply_rollover, which is 004's text and not the captured one. The
     * preflight must refuse it -- a gate that has never been seen to fire is
     * not a gate.
     */
    {
      const p = await preflight(c)
      eq('the verdict on an unrecognised body', p.verdict, 'HOLD')
      ok('and it holds on the baseline md5',
        p.stops.some((s) => s.includes('apply_rollover md5')), p.stops.join('; '))
    }

    console.log('\nB. THE CAPTURED BODY, INSTALLED ON THE BENCH')
    console.log('--------------------------------------------')
    await c.query('alter table public.season_results drop column if exists played_under_manager')
    await installCaptured(c, csv)
    const P = await capture(c)
    for (const fn of FNS) {
      eq(`${fn}: md5 over LF-normalised text`, P[fn].md5_lf, csv[fn].md5_lf)
      eq(`${fn}: md5 of the bytes AS STORED, carriage returns included`,
        P[fn].md5_as_stored, csv[fn].md5_as_stored)
      eq(`${fn}: the same number of carriage returns`,
        String(P[fn].cr_count), csv[fn].cr_count)
    }
    againstCapture('installed', P, csv, true)
    await legacyPathWorks(c, 'before')

    console.log('\nP. THE PREFLIGHT, ON THE BODY IT WAS WRITTEN FOR')
    console.log('------------------------------------------------')
    {
      const p = await preflight(c)
      eq('>>> INSTALL VERDICT', p.verdict, 'OPEN')
      eq('nothing is holding it', p.stops, [])

      // AND SUBMITTED THE WAY OLA SUBMITS IT. Same file, Windows line
      // endings, which is what the SQL editor sends. This is the case the
      // first production run failed on, and the only way to see it from here.
      const w = await preflight(c, true)
      eq('the same verdict when the file is submitted as CRLF', w.verdict, 'OPEN')
      eq('and nothing is holding that one either', w.stops, [])
    }

    console.log('\nN. NO FUTURE FIXTURE IS NOT OPEN')
    console.log('--------------------------------')
    /**
     * The one place this preflight departs from 113's, and it has to be seen
     * to fire. With every scheduled fixture gone there is nothing live,
     * nothing overdue and no kickoff to be too close to -- all three of the
     * old conditions pass, and 113_WHEN_TO_RECHECK would read ok. An empty
     * fixture list is unexplained, not quiet.
     */
    {
      await c.query('savepoint nofixtures')
      await c.query(`delete from matches where status = 'scheduled'`)
      eq('no scheduled fixture is left', await num(c,
        `select count(*) from matches where status = 'scheduled'`), 0)
      const p = await preflight(c)
      eq('the verdict', p.verdict, 'HOLD')
      ok('held by the missing-kickoff gate, not by anything else',
        p.stops.length === 2
        && p.stops.some((s) => s.includes('a next kickoff exists at all'))
        && p.stops.some((s) => s.includes('minutes to the next kickoff')),
        p.stops.join('; '))
      await c.query('rollback to savepoint nofixtures')
      const p2 = await preflight(c)
      eq('and OPEN again once the fixtures are back', p2.verdict, 'OPEN')
    }

    console.log('\nC. 114 ONTO IT, THROUGH 114_RELEASE_DAY.sql')
    console.log('-------------------------------------------')
    const err = await refusal(c, releaseDayAsSavepoint())
    ok('the release-day file installs it, baseline guard and all',
      err === null, err ?? 'no error')
    const A = await capture(c)
    eq('both bodies carry their marker',
      Object.values(A).filter((f) => f.already_114 === true).length, 2)
    eq('the column is there, nullable, no default', await num(c,
      `select count(*) from information_schema.columns where table_schema = 'public'
         and table_name = 'season_results' and column_name = 'played_under_manager'
           and is_nullable = 'YES' and column_default is null`), 1)
    againstCapture('after installing', A, csv, false)
    console.log('   (the bodies changed -- that is the splice. Nothing around them did.)')

    console.log('\nD. 114_ROLLBACK.sql — the reverse splice')
    console.log('----------------------------------------')
    await c.query('savepoint reverse')
    const rb = await refusal(c, file('114_ROLLBACK.sql'))
    ok('it runs', rb === null, rb ?? 'no error')
    const R = await capture(c)
    eq('no marker is left', Object.values(R).filter((f) => f.already_114 === true).length, 0)
    againstCapture('reverse-spliced back', R, csv, true)
    await legacyPathWorks(c, 'after reverse splice')
    await c.query('rollback to savepoint reverse')

    console.log('\nE. 114_ROLLBACK_PRODUCTION.sql — generated from this capture')
    console.log('------------------------------------------------------------')
    const gen = path.join(MIG, '114_ROLLBACK_PRODUCTION.sql')
    if (!existsSync(gen)) {
      ok('the generated rollback exists', false,
        'run: npx tsx sim/114-from-capture.ts rollback "<csv>" --out supabase/migrations/114_ROLLBACK_PRODUCTION.sql')
    } else {
      const gb = await refusal(c, readFileSync(gen, 'utf8'))
      ok('it runs', gb === null, gb ?? 'no error')
      const G = await capture(c)
      eq('no marker is left', Object.values(G).filter((f) => f.already_114 === true).length, 0)
      againstCapture('restored verbatim', G, csv, true)
      await legacyPathWorks(c, 'after verbatim restore')
    }

    console.log('\nF. A GUARD REFUSING LEAVES NOTHING BEHIND')
    console.log('-----------------------------------------')
    /**
     * The reason the apply file is one transaction. The column is added
     * BEFORE the baseline guard runs, so a file that was not atomic would
     * leave the column behind on a refusal -- a half-installed 114, which is
     * the state nothing else in this release is written to handle.
     *
     * Here the body is made unreviewed first (one comment added to it, which
     * is enough: the md5 is over the whole definition), so the guard must
     * refuse.
     */
    {
      await c.query('savepoint abort')
      await c.query('alter table public.season_results drop column if exists played_under_manager')
      const body = csv.apply_rollover.definition.replace(/;\s*$/, '')
      // one comment at the top of the body, inside the dollar-quoted text, so
      // the md5 over the whole definition moves
      const tampered = body.replace(/(AS\s+\$[A-Za-z_]*\$)/i, '$1\n/* somebody was here */')
      if (tampered === body) throw new Error('could not find the body delimiter to tamper with')
      await c.query(tampered)
      const nowMd5 = (await c.query(
        `select md5(replace(pg_get_functiondef(oid), chr(13), '')) as m
           from pg_proc where oid = 'public.apply_rollover(jsonb)'::regprocedure`)).rows[0].m
      ok('the body is no longer a reviewed baseline',
        nowMd5 !== csv.apply_rollover.md5_lf, `${nowMd5} instead of ${csv.apply_rollover.md5_lf}`)
      eq('the column is not there yet', await num(c, `select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'season_results'
           and column_name = 'played_under_manager'`), 0)

      const refused = await refusal(c, releaseDayAsSavepoint())
      ok('the release-day file refuses',
        (refused ?? '').includes('not a reviewed baseline'), refused ?? 'it was accepted')
      eq('and the column was NOT left behind', await num(c,
        `select count(*) from information_schema.columns
          where table_schema = 'public' and table_name = 'season_results'
            and column_name = 'played_under_manager'`), 0)
      eq('nor a marker in either body', await num(c,
        `select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public'
            and p.proname in ('apply_rollover', 'season_results_match_frozen_plan')
            and (position('/* 114-1 */' in pg_get_functiondef(p.oid)) > 0
              or position('/* 114-2 */' in pg_get_functiondef(p.oid)) > 0)`), 0)
      eq('nor either splice helper', await num(c,
        `select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname in ('one_def', 'splice_once')`), 0)
      await c.query('rollback to savepoint abort')
    }
  } catch (e) {
    failed++
    console.log(`\n   FAIL  the harness itself threw: ${e instanceof Error ? e.message : String(e)}`)
  } finally {
    await c.query('rollback')
    console.log('\n   (rolled back; the bench keeps its own apply_rollover and its 114)')
    const still = await num(c,
      `select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'apply_rollover'
          and position('/* 114-1 */' in pg_get_functiondef(p.oid)) > 0`)
    ok('the bench is as it was found', still === 1, `114 on the bench: ${still}`)
    await c.end()
  }

  console.log(`\n${passed} passed, ${failed} failed\n`)
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
