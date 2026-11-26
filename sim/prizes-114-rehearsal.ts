/**
 * Tactix FM — 114 installed and completely withdrawn, on the bench
 *
 *   npx --yes tsx sim/prizes-114-rehearsal.ts
 *
 * THE BENCH ONLY. The address is checked and the cluster is asked which one
 * it is before anything runs, through sim/benchOnly.ts.
 *
 * WHAT IT DOES TO THE DATABASE: nothing that lasts. The whole rehearsal --
 * the ALTER TABLE, both splices, both reverse splices and the column drop --
 * happens inside ONE transaction that always rolls back. DDL is transactional
 * in Postgres, which is what makes a rehearsal of a migration possible at all.
 * The bench is left exactly as it was found.
 *
 * THE SHAPE OF IT. The bench already has 114 on it, so a rehearsal of a FIRST
 * application has to undo it first:
 *
 *   P   withdraw completely -- 114_ROLLBACK.sql, then drop the column.
 *       This is the pre-114 baseline everything else is measured against.
 *   A   apply 114_...sql onto P. A first application, by the file, with its
 *       own baseline guard doing the deciding.
 *   R   withdraw completely again, by the same two steps as P.
 *
 * AND THEN R IS COMPARED TO P, FIELD BY FIELD, THROUGH THE CAPTURE FILE
 * ITSELF -- 114_CAPTURE_PRODUCTION.sql is run at each state, so the
 * instrument Ola is being asked to run on production is the instrument this
 * rehearsal is measured with. Owner, ACL, the explicit grants, security,
 * search_path, volatility, strictness, leakproofness, parallel safety, the
 * trigger definition and its enabled state, and the body itself.
 *
 * WHAT ELSE IT CHECKS AT EACH STATE
 *   - season_results rows written before any of this survive all three steps
 *   - with 114 withdrawn, a LEGACY rollover and its prize still work: a plan
 *     with no share in it writes a row, and the old eligible gate pays the
 *     full prize
 *   - splice_once handles LF and CRLF the same, submitted and stored, and
 *     still refuses an anchor that is genuinely wrong
 */
import { Client, type QueryResult } from 'pg'
import { readFileSync, writeFileSync, existsSync, mkdtempSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

const ROOT = path.join(import.meta.dirname ?? __dirname, '..')
const MIG = path.join(ROOT, 'supabase', 'migrations')

/** TEST_PG only. sim/env.ts is not imported: it loads .env.local, production. */
const envFile = path.join(ROOT, '.env.test.local')
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const at = line.indexOf('=')
    if (at < 0 || line.trimStart().startsWith('#')) continue
    const k = line.slice(0, at).trim()
    if (!process.env[k]) process.env[k] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
  }
}

const file = (n: string) => readFileSync(path.join(MIG, n), 'utf8')
const TMP = mkdtempSync(path.join(tmpdir(), 'tactix-114-'))

/**
 * A result grid as the Supabase SQL editor exports it: RFC4180, quotes
 * doubled, newlines kept inside the quoted cell. Written here rather than
 * assumed, because the point of section G is that the parser on the other
 * side reads what the editor actually produces.
 */
function toCsv(r: QueryResult): string {
  const cell = (v: unknown) => {
    if (v === null || v === undefined) return ''
    const s = v instanceof Date ? v.toISOString() : String(v)
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const head = r.fields.map((f) => f.name)
  return [head.map(cell).join(','),
    ...r.rows.map((row) => head.map((h) => cell(row[h])).join(','))].join('\n') + '\n'
}

/** sim/114-from-capture.ts, in a child process, exactly as it would be run */
function run(args: string[]) {
  const p = spawnSync('npx', ['--yes', 'tsx', path.join(ROOT, 'sim', '114-from-capture.ts'), ...args],
    { encoding: 'utf8', cwd: ROOT, shell: process.platform === 'win32' })
  return { status: p.status, out: `${p.stdout ?? ''}${p.stderr ?? ''}` }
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

/** the capture file's own grid, keyed by function name */
type Captured = Record<string, Record<string, unknown>>
async function capture(c: Client): Promise<Captured> {
  const r = await c.query(file('114_CAPTURE_PRODUCTION.sql'))
  const out: Captured = {}
  for (const row of r.rows) out[String(row.name)] = row
  return out
}

/**
 * Everything a restored function has to match. `captured_at` and `database`
 * are excluded because they are not properties of the function; `already_114`
 * is excluded because it is MEANT to differ; and the stored md5 is excluded
 * because a splice re-installs the body LF-normalised -- see the note printed
 * at the end, and 105 on why that difference is of no consequence.
 */
const AROUND = [
  'name', 'identity_args', 'signature', 'result_type', 'language',
  'owner', 'acl', 'acl_note', 'acl_statements', 'security', 'config',
  'volatility', 'is_strict', 'leakproof', 'parallel', 'trigger_def',
]
const BODY = ['md5_lf', 'definition_lf']
const SAME = [...AROUND, ...BODY]

function lf(s: unknown) { return String(s ?? '').replace(/\r/g, '') }

const FNS = ['apply_rollover', 'season_results_match_frozen_plan']

function diffs(x: Record<string, unknown>, y: Record<string, unknown>, fields: string[]) {
  const out: string[] = []
  for (const k of fields) {
    const av = k === 'definition_lf' ? lf(x.definition) : x[k]
    const bv = k === 'definition_lf' ? lf(y.definition) : y[k]
    if (JSON.stringify(av) !== JSON.stringify(bv)) out.push(k)
  }
  return out
}

/** every captured property must match, body included: a restoration */
function compare(label: string, a: Captured, b: Captured) {
  for (const fn of FNS) {
    const x = a[fn]
    const y = b[fn]
    if (!x || !y) { ok(`${label}: ${fn} exists in both`, false, 'missing'); continue }
    const d = diffs(x, y, SAME)
    ok(`${label}: ${fn} is identical on all ${SAME.length} captured properties`,
      d.length === 0, d.length ? `differs on ${d.join(', ')}` : '')
  }
}

/**
 * Everything EXCEPT the body must match, and the body must have changed. This
 * is what installing is: a new body in the same place, with the same owner,
 * the same ACL, the same security setting, the same search_path and the same
 * trigger hanging off it. A splice that quietly changed one of those would
 * pass a "did it install?" check and fail here.
 */
function compareAround(label: string, a: Captured, b: Captured) {
  for (const fn of FNS) {
    const x = a[fn]
    const y = b[fn]
    if (!x || !y) { ok(`${label}: ${fn} exists in both`, false, 'missing'); continue }
    const d = diffs(x, y, AROUND)
    ok(`${label}: ${fn} keeps all ${AROUND.length} properties around the body`,
      d.length === 0, d.length ? `differs on ${d.join(', ')}` : '')
    ok(`${label}: ${fn} body did change, which is the splice`,
      diffs(x, y, BODY).length === BODY.length, '')
  }
}

// --------------------------------------------------------------- staging

function world() {
  const seasonOld = randomUUID()
  const seasonNew = randomUUID()
  const leagueId = randomUUID()
  const managerId = randomUUID()
  const clubIds = Array.from({ length: 20 }, () => randomUUID())
  return { seasonOld, seasonNew, leagueId, managerId, clubIds, human: clubIds[0] }
}

async function stage(c: Client, w: ReturnType<typeof world>, tag: string) {
  await c.query(
    `insert into seasons (id, season_number, start_date, end_date, is_active)
     values ($1, 9114, now() - interval '7 days', now(), true)`, [w.seasonOld])
  await c.query(
    'insert into managers (id, email, username, coins) values ($1, $2, $3, 0)',
    [w.managerId, `r114-${w.managerId.slice(0, 8)}@example.invalid`, 'r114'])
  await c.query(
    `insert into leagues (id, name, tier, season_id)
     values ($1, $2, 'Bronze', $3)`, [w.leagueId, `Rehearsal League ${tag}`, w.seasonOld])
  for (const [i, id] of w.clubIds.entries()) {
    await c.query(
      `insert into clubs (id, name, league_tier, badge_color, home_kit_color, away_kit_color,
                          selected_formation, selected_tactic, claimed_by, squad_selected_at)
       values ($1, $2, 'Bronze', '#111111', '#111111', '#FFFFFF',
               '4-4-2', 'balanced', $3, $4)`,
      [id, `Rehearsal ${tag} Club ${i + 1}`, id === w.human ? w.managerId : null,
        id === w.human ? new Date(Date.now() - 6 * 86_400_000).toISOString() : null])
    await c.query(
      `insert into league_clubs (league_id, club_id, rotation_slot, played, won, drawn, lost,
                                 goals_for, goals_against, points)
       values ($1, $2, $3, 38, 10, 10, 18, 30, 40, 40)`, [w.leagueId, id, i + 1])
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
          league_id: leagueId,
          round: leg * (n - 1) + round + 1,
          home_club_id: leg === 0 ? a : b,
          away_club_id: leg === 0 ? b : a,
          match_date: new Date(start.getTime() + out.length * 60_000).toISOString(),
        })
      }
      rot.splice(1, 0, rot.pop()!)
    }
  }
  return out
}

/** a plan with NO share key in it at all: what pre-114 code builds */
function legacyPlan(w: ReturnType<typeof world>, tag: string) {
  const day = 86_400_000
  return {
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
      club_id: w.human, manager_id: w.managerId,
      club_name: `Rehearsal ${tag} Club 1`, league_name: `Rehearsal League ${tag}`,
      tier: 'Bronze', position: 2, played: 38, won: 10, drawn: 10, lost: 18,
      goals_for: 30, goals_against: 40, points: 40, outcome: 'stayed',
      eligible: true,
    }],
    delete_club_ids: [], delete_league_ids: [], keep_league_ids: [w.leagueId],
    new_leagues: [], new_clubs: [], new_players: [], tier_changes: [],
    memberships: w.clubIds.map((cid, i) => ({ league_id: w.leagueId, club_id: cid, rotation_slot: i + 1 })),
    fixtures: fixtures(w.clubIds, w.leagueId, new Date(Date.now() + day)),
  }
}

/**
 * THE LEGACY PATH, END TO END, WITH 114 WITHDRAWN. A plan with no share in it
 * goes through apply_rollover, and the prize the OLD code would have computed
 * -- second place in Bronze, 25,000, gated on `eligible` -- is paid by
 * apply_ageing. If a withdrawal left anything behind, this is where it shows.
 */
async function legacyPathWorks(c: Client, label: string, tag: string) {
  await c.query('savepoint legacy')
  const w = world()
  await stage(c, w, tag)
  const err = await refusal(c, 'select public.apply_rollover($1::jsonb)',
    [JSON.stringify(legacyPlan(w, tag))])
  ok(`${label}: a legacy plan rolls over`, err === null, err ?? 'no error')
  const row = await c.query(
    'select position, eligible from season_results where club_id = $1', [w.human])
  eq(`${label}: it wrote the result row`, row.rows.length, 1)

  const ageing = {
    season_id: w.seasonOld, new_season_id: w.seasonNew,
    updates: [], retire: [], youth: [], roles: [],
    academy: [], academy_out: [], notices: [],
    prizes: [{ manager_id: w.managerId, amount: 25000 }],
  }
  const aerr = await refusal(c, 'select public.apply_ageing($1::jsonb)', [JSON.stringify(ageing)])
  ok(`${label}: and the prize is paid`, aerr === null, aerr ?? 'no error')
  eq(`${label}: second place in Bronze, in full`,
    await num(c, 'select coins from managers where id = $1', [w.managerId]), 25000)
  await c.query('rollback to savepoint legacy')
}

/** the complete withdrawal: the reverse splices, then the column */
async function withdraw(c: Client) {
  await c.query(file('114_ROLLBACK.sql'))
  await c.query('alter table public.season_results drop column if exists played_under_manager')
}

// =========================================================================

async function main() {
  const ref = requireBenchConnection(process.env.TEST_PG)
  const c = new Client({ connectionString: process.env.TEST_PG })
  await c.connect()
  await requireBenchServer(c, ref)

  await c.query('begin')
  try {
    // ---- rows that must survive everything ------------------------------
    const survivors = randomUUID()
    await c.query(
      `insert into season_results (season_id, season_number, club_id, manager_id, club_name,
         league_name, tier, position, played, won, drawn, lost, goals_for, goals_against,
         points, outcome, eligible)
       values (null, 8999, null, $1, 'Survivor FC', 'Survivor League', 'Bronze',
               4, 38, 10, 10, 18, 30, 40, 40, 'stayed', true)`, [survivors])
    const before = await num(c,
      'select count(*) from season_results where manager_id = $1', [survivors])

    /**
     * THE GUARD THAT MATTERS MOST HAS TO BE SEEN TO FIRE. The bench has 114
     * on it right now, so a capture taken here is a POST-install capture.
     * Filed as a baseline it would produce a rollback that restores the
     * spliced bodies -- a rollback that rolls nothing back. `check` must
     * refuse it.
     */
    console.log('\nX. A CAPTURE TAKEN AFTER THE INSTALL IS REFUSED')
    console.log('-----------------------------------------------')
    {
      const after = path.join(TMP, '114-after-install.csv')
      writeFileSync(after, toCsv(await c.query(file('114_CAPTURE_PRODUCTION.sql'))))
      const r = run(['check', after])
      ok('114-from-capture check refuses a post-install capture', r.status !== 0,
        r.out.split('\n').filter((l) => l.includes('PRE-install')).join(' ').trim())
    }

    console.log('\nP. WITHDRAW COMPLETELY — the pre-114 baseline')
    console.log('---------------------------------------------')
    await withdraw(c)
    const P = await capture(c)
    eq('the column is gone', await num(c,
      `select count(*) from information_schema.columns where table_schema = 'public'
         and table_name = 'season_results' and column_name = 'played_under_manager'`), 0)
    eq('no 114 marker is left in either body',
      Object.values(P).filter((f) => f.already_114 === true).length, 0)
    eq('apply_rollover is back at the reviewed bench baseline',
      P.apply_rollover.md5_lf, '3f351d342390443ad49cc4a015bd8474')
    eq('the frozen-plan trigger is still attached', String(P.season_results_match_frozen_plan.trigger_def).includes('BEFORE INSERT ON public.season_results'), true)
    eq('the staged season_results rows survived', await num(c,
      'select count(*) from season_results where manager_id = $1', [survivors]), before)
    await legacyPathWorks(c, 'P', 'P')

    console.log('\nA. FIRST APPLICATION — 114, by the file')
    console.log('---------------------------------------')
    await c.query(file('114_every_place_pays_and_a_part_season_pays_in_part.sql'))
    const A = await capture(c)
    eq('the column is there', await num(c,
      `select count(*) from information_schema.columns where table_schema = 'public'
         and table_name = 'season_results' and column_name = 'played_under_manager'`), 1)
    eq('nullable, and with no default', await num(c,
      `select count(*) from information_schema.columns where table_schema = 'public'
         and table_name = 'season_results' and column_name = 'played_under_manager'
           and is_nullable = 'YES' and column_default is null`), 1)
    eq('both bodies now carry their marker',
      Object.values(A).filter((f) => f.already_114 === true).length, 2)
    eq('nothing was backfilled', await num(c,
      'select count(*) from season_results where played_under_manager is not null'), 0)
    eq('the staged rows are still there, now with a null share', await num(c,
      `select count(*) from season_results
        where manager_id = $1 and played_under_manager is null`, [survivors]), before)
    eq('the splice helpers were dropped again', await num(c,
      `select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname in ('one_def', 'splice_once')`), 0)

    console.log('\n   installing changed no permission and no security setting:')
    compareAround('P -> A', P, A)

    console.log('\nR. WITHDRAW COMPLETELY AGAIN')
    console.log('----------------------------')
    await withdraw(c)
    const R = await capture(c)
    eq('the column is gone again', await num(c,
      `select count(*) from information_schema.columns where table_schema = 'public'
         and table_name = 'season_results' and column_name = 'played_under_manager'`), 0)
    eq('no marker survives', Object.values(R).filter((f) => f.already_114 === true).length, 0)
    eq('the staged season_results rows survived the whole rehearsal', await num(c,
      'select count(*) from season_results where manager_id = $1', [survivors]), before)

    console.log('\n   and R is P again, body and all:')
    compare('P -> R', P, R)
    await legacyPathWorks(c, 'R', 'R')

    console.log('\n   a second withdrawal is harmless:')
    const twice = await refusal(c, file('114_ROLLBACK.sql'))
    ok('114_ROLLBACK.sql run twice reports nothing to undo and raises nothing',
      twice === null, twice ?? 'no error')

    // ------------------------------------------------------------------ LF
    console.log('\nL. LF AND CRLF, SUBMITTED AND STORED')
    console.log('------------------------------------')
    /**
     * THE ESTABLISHED CHECK, which is 111's: compare md5 over
     * replace(<text>, chr(13), '') at both ends, and nothing else. 113's dry
     * run aborted on production at a splice whose body's LF-normalised md5
     * matched the capture exactly, because the SQL editor submits CRLF and
     * only one side was being stripped. This puts all four combinations
     * through the real splice_once, on the real apply_rollover.
     */
    const anchorLF = `  insert into season_results (season_id, season_number, club_id, manager_id,
    club_name, league_name, tier, position, played, won, drawn, lost,
    goals_for, goals_against, points, outcome, eligible)`
    const anchorCRLF = anchorLF.replace(/\n/g, '\r\n')

    for (const stored of ['LF', 'CRLF'] as const) {
      for (const submitted of ['LF', 'CRLF'] as const) {
        await c.query('savepoint lfcase')
        // put the body back in the requested line endings
        const body = String(R.apply_rollover.definition).replace(/\r/g, '')
        await c.query(stored === 'CRLF' ? body.replace(/\n/g, '\r\n') : body)
        const storedCrs = await num(c,
          `select length(pg_get_functiondef(oid)) - length(replace(pg_get_functiondef(oid), chr(13), ''))
             from pg_proc where oid = 'public.apply_rollover(jsonb)'::regprocedure`)
        // the helpers, as 114 creates them
        await c.query(file('114_every_place_pays_and_a_part_season_pays_in_part.sql')
          .split('-- 3. THE BASELINE GUARD')[0])
        const err = await refusal(c,
          `select public.splice_once('apply_rollover', $1, $1 || '/* lf-probe */', 'lf-probe')`,
          [submitted === 'CRLF' ? anchorCRLF : anchorLF])
        const marked = await num(c,
          `select position('/* lf-probe */' in pg_get_functiondef(oid))
             from pg_proc where oid = 'public.apply_rollover(jsonb)'::regprocedure`)
        ok(`stored ${stored.padEnd(4)} + submitted ${submitted.padEnd(4)} -> spliced`,
          err === null && marked > 0,
          err ?? `${storedCrs} carriage returns stored, marker at ${marked}`)
        await c.query('rollback to savepoint lfcase')
      }
    }

    await c.query('savepoint wrong')
    await c.query(file('114_every_place_pays_and_a_part_season_pays_in_part.sql')
      .split('-- 3. THE BASELINE GUARD')[0])
    const wrong = await refusal(c,
      `select public.splice_once('apply_rollover', $1, 'x', 'wrong-probe')`,
      ['  insert into season_results (season_id, season_number, club_id, MANAGER_ID,'])
    ok('a one-character difference in the anchor still refuses',
      (wrong ?? '').includes('exactly once'), wrong ?? 'it was accepted')
    const space = await refusal(c,
      `select public.splice_once('apply_rollover', $1, 'x', 'space-probe')`,
      ['  insert  into season_results (season_id, season_number, club_id, manager_id,'])
    ok('and so does a difference of one space',
      (space ?? '').includes('exactly once'), space ?? 'it was accepted')
    await c.query('rollback to savepoint wrong')

    // ---------------------------------------------------------- stored md5
    // ------------------------------------------------------------------ G
    console.log('\nG. THE ROLLBACK BUILT FROM THE CAPTURE ITSELF')
    console.log('---------------------------------------------')
    /**
     * Ola runs 114_CAPTURE_PRODUCTION.sql on production and hands back a CSV.
     * sim/114-from-capture.ts reads that CSV, checks it, and writes
     * 114_ROLLBACK_PRODUCTION.sql out of it. THIS IS THAT PIPELINE, END TO
     * END, on a capture taken at P -- the export is written as the SQL editor
     * would write it, read back by the same parser, and the file it produces
     * is executed and compared with P field by field.
     */
    {
      const csv = path.join(TMP, '114-bench-capture.csv')
      const gen = path.join(TMP, '114_ROLLBACK_PRODUCTION.sql')
      writeFileSync(csv, toCsv(await c.query(file('114_CAPTURE_PRODUCTION.sql'))))
      ok('a capture taken at P was written as CSV', existsSync(csv))

      const checked = run(['check', csv])
      ok('114-from-capture check passes on it', checked.status === 0,
        checked.status === 0 ? '' : checked.out.split('\n').filter((l) => l.includes('FAIL')).join(' / '))

      const made = run(['rollback', csv, '--out', gen])
      ok('and it generates a rollback', made.status === 0 && existsSync(gen))

      // now put 114 back on, and undo it with the GENERATED file alone
      await c.query(file('114_every_place_pays_and_a_part_season_pays_in_part.sql'))
      eq('114 is on again', await num(c,
        `select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'apply_rollover'
            and position('/* 114-1 */' in pg_get_functiondef(p.oid)) > 0`), 1)

      const applied = await refusal(c, readFileSync(gen, 'utf8'))
      ok('the generated rollback runs', applied === null, applied ?? 'no error')
      const G = await capture(c)
      compare('P -> generated rollback', P, G)
      await legacyPathWorks(c, 'G', 'G')
      await c.query('alter table public.season_results drop column if exists played_under_manager')
    }

    console.log('\n   ONE DIFFERENCE THAT IS NOT A DIFFERENCE:')
    console.log(`   before the first splice the bench stored apply_rollover with carriage`)
    console.log(`   returns; afterwards it does not, because splice_once installs the`)
    console.log(`   LF-normalised text. md5_lf is the same at P and at R -- which is the`)
    console.log(`   comparison 111 established and 105 proved to be the whole story --`)
    console.log(`   while md5_as_stored can move. That is why SAME compares md5_lf.`)
  } catch (e) {
    failed++
    console.log(`\n   FAIL  the rehearsal itself threw: ${e instanceof Error ? e.message : String(e)}`)
  } finally {
    await c.query('rollback')
    console.log('\n   (the whole rehearsal rolled back; the bench is as it was found)')
    const back = await num(c,
      `select count(*) from information_schema.columns where table_schema = 'public'
         and table_name = 'season_results' and column_name = 'played_under_manager'`)
    ok('and 114 is still installed on the bench, untouched', back === 1, `column present: ${back}`)
    await c.end()
  }

  console.log(`\n${passed} passed, ${failed} failed\n`)
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
