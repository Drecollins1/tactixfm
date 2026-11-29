/**
 * Tactix FM — the whole rename operation, proved end to end on the BENCH.
 *
 *   npx --yes tsx sim/plan-renames.ts            # build the plan first
 *   NAME_BATCH=<batch> npx --yes tsx sim/bench-rename-proof.ts
 *
 * THE BENCH ONLY (zmbyehqbmvbooxrhxhkw), and it writes. requireBenchConnection
 * reads the project ref out of the connection string and requireBenchServer
 * then asks the server itself which project it is, before one statement runs.
 *
 * It runs THE FILES OLA WOULD RUN -- the generated rename SQL and
 * 115_ROLLBACK.sql -- rather than a reimplementation of them, and holds each
 * step to a comparison of every column of every player row.
 *
 * SIX THINGS, in order:
 *
 *   1  APPLY          only the planned names change, and the audit records
 *                     appear. Nothing else in players moves; history is
 *                     byte-for-byte what it was.
 *   2  RERUN          the same file again changes nothing at all.
 *   3  STALE          a player who has MOVED since the export stops the whole
 *                     run. Nothing is written -- not even the rows that were
 *                     still fine.
 *   4  LATER CHANGE   a name changed by something else after the rename is
 *                     NOT overwritten by the rollback.
 *   5  ROLLBACK       every other renamed player is put back to the exact
 *                     name he had, and nothing else moves.
 *   6  TIDY           the one left behind is restored by hand and the bench
 *                     ends as it began.
 */
import fs from 'node:fs'
import crypto from 'node:crypto'
import { Client } from 'pg'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

const BATCH = process.env.NAME_BATCH ?? 'bench-loans'
const PLAN_SQL = `.name-cleanup/renames-${BATCH}.sql`
const PLAN_CSV = `.name-cleanup/plan-${BATCH}.csv`
const ROLLBACK = 'supabase/migrations/115_ROLLBACK.sql'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('='.repeat(s.length)) }
function ok(name: string, cond: boolean, got = '') {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
  if (!cond) fail++
  return cond
}

function env() {
  for (const file of ['.env.test.local', '.env.local']) {
    let text = ''
    try { text = fs.readFileSync(file, 'utf8') } catch { continue }
    for (const line of text.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

type Row = Record<string, unknown>
const digest = (v: unknown) =>
  crypto.createHash('sha256').update(JSON.stringify(v ?? null)).digest('hex').slice(0, 16)

async function snapshot(db: Client): Promise<Map<string, Row>> {
  const res = await db.query('select * from players order by id')
  return new Map((res.rows as Row[]).map((r) => [String(r.id), r]))
}

const HISTORY: Record<string, string> = {
  loans: 'select id, player_id, player_name, owner_club_name, borrow_club_name, status from loans order by id',
  market_log: 'select id, player_id, player_name, rating, action, coins from market_log order by id',
  transfers: 'select id, player_id, swap_with_name, from_club_name, to_club_name from transfers order by id',
  notifications: 'select id, club_id, kind, title, body from notifications order by id',
  commentary: 'select id, commentary from matches where commentary is not null order by id',
  clubs: 'select id, name, claimed_by, league_tier from clubs order by id',
  shortlists: 'select * from shortlists order by id',
  offers: 'select id, player_id, from_club_id, to_club_id, status from offers order by id',
}
async function history(db: Client): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const [k, sql] of Object.entries(HISTORY)) out[k] = digest((await db.query(sql)).rows)
  return out
}

/** which columns differ between two snapshots, and for which players */
function diff(a: Map<string, Row>, b: Map<string, Row>) {
  const cols = new Set<string>()
  const byCol = new Map<string, Set<string>>()
  for (const [id, before] of a) {
    const after = b.get(id)
    if (!after) continue
    for (const c of Object.keys(before)) {
      if (digest(before[c]) === digest(after[c])) continue
      cols.add(c)
      if (!byCol.has(c)) byCol.set(c, new Set())
      byCol.get(c)!.add(id)
    }
  }
  return { cols: [...cols], byCol }
}

async function runFile(db: Client, sql: string): Promise<{ ok: boolean; error?: string }> {
  try {
    await db.query(sql)
    return { ok: true }
  } catch (e) {
    try { await db.query('rollback') } catch { /* already rolled back */ }
    return { ok: false, error: (e as Error).message }
  }
}

async function main() {
  env()
  for (const f of [PLAN_SQL, PLAN_CSV, ROLLBACK]) {
    if (!fs.existsSync(f)) { console.error(`missing ${f}`); process.exit(1) }
  }

  /* the plan, as the planner wrote it */
  const planned = new Map<string, { oldName: string; newName: string }>()
  for (const line of fs.readFileSync(PLAN_CSV, 'utf8').split(/\r?\n/).slice(1)) {
    if (!line.trim()) continue
    const cells = (line.match(/"((?:[^"]|"")*)"|[^,]+/g) ?? [])
      .map((c) => c.replace(/^"|"$/g, '').replace(/""/g, '"'))
    planned.set(cells[0], { oldName: cells[4], newName: cells[5] })
  }

  const renameSql = fs.readFileSync(PLAN_SQL, 'utf8').split('\r\n').join('\n')
  /* the shipped rollback names one batch on one line; this is the only thing
     changed about it, and the rest of the file is run exactly as it ships */
  const rollbackRaw = fs.readFileSync(ROLLBACK, 'utf8').split('\r\n').join('\n')
  const rollbackSql = rollbackRaw.replace(
    /'repetition-cleanup-2026-11-29'/, `'${BATCH}'`)
  if (!rollbackSql.includes(`'${BATCH}'`)) {
    console.error('could not point 115_ROLLBACK.sql at this batch'); process.exit(1)
  }

  const ref = requireBenchConnection(process.env.TEST_PG)
  const db = new Client({ connectionString: process.env.TEST_PG })
  await db.connect()
  await requireBenchServer(db, ref)

  say(`THE RENAME, PROVED ON THE BENCH   batch ${BATCH}`)
  say(`   plan        ${PLAN_SQL}`)
  say(`   players in it ${planned.size}`)

  /* make sure we start from nothing applied */
  await db.query('delete from player_name_changes where batch = $1', [BATCH])
  for (const [id, p] of planned) {
    await db.query('update players set name = $2 where id = $1 and name = $3',
      [id, p.oldName, p.newName])
  }

  const start = await snapshot(db)
  const histStart = await history(db)
  say(`   players ${start.size}, columns ${Object.keys([...start.values()][0]).length}`)

  // ------------------------------------------------------------------ 1
  rule('1. APPLY -- the generated file, as Ola would run it')
  {
    const r = await runFile(db, renameSql)
    ok('it ran', r.ok, r.error ?? '')
    const after = await snapshot(db)
    const d = diff(start, after)
    ok('ONLY the name column changed in the whole players table',
      d.cols.length === 1 && d.cols[0] === 'name', d.cols.join(', '))
    ok('and only for the players the plan named',
      [...(d.byCol.get('name') ?? [])].every((id) => planned.has(id))
        && (d.byCol.get('name')?.size ?? 0) === planned.size,
      `${d.byCol.get('name')?.size ?? 0} changed, ${planned.size} planned`)
    let wrong = 0
    for (const [id, p] of planned) if (after.get(id)?.name !== p.newName) wrong++
    ok('each carries exactly the name the plan gave him', wrong === 0, `${wrong}`)
    const rec = await db.query(
      'select count(*)::int as n from player_name_changes where batch = $1', [BATCH])
    ok('every change has an audit record', rec.rows[0].n === planned.size,
      `${rec.rows[0].n} of ${planned.size}`)
    const h = await history(db)
    for (const k of Object.keys(histStart)) {
      ok(`${k} byte-for-byte unchanged`, histStart[k] === h[k])
    }
  }

  // ------------------------------------------------------------------ 2
  rule('2. RERUN -- the same file again')
  {
    const was = await snapshot(db)
    const recWas = (await db.query(
      'select count(*)::int as n from player_name_changes where batch = $1', [BATCH])).rows[0].n
    const r = await runFile(db, renameSql)
    ok('it ran again without complaint', r.ok, r.error ?? '')
    const now = await snapshot(db)
    ok('not one column of one player changed', diff(was, now).cols.length === 0,
      diff(was, now).cols.join(', '))
    const recNow = (await db.query(
      'select count(*)::int as n from player_name_changes where batch = $1', [BATCH])).rows[0].n
    ok('and no second audit record was written', recNow === recWas, `${recWas} -> ${recNow}`)
  }

  // ------------------------------------------------------------------ 3
  rule('3. STALE -- a player who has moved since the export')
  {
    /* put everyone back to the old name so every row is "ready" again */
    await db.query(
      `update players p set name = c.old_name
         from player_name_changes c
        where c.player_id = p.id and c.batch = $1 and p.name = c.new_name`, [BATCH])
    await db.query('delete from player_name_changes where batch = $1', [BATCH])

    const victimId = [...planned.keys()].sort()[0]
    const victim = (await db.query('select * from players where id = $1', [victimId])).rows[0]
    const other = (await db.query(
      'select id from clubs where id is distinct from $1 order by id limit 1',
      [victim.club_id])).rows[0]
    say(`   moving ${victim.name} to another club after the plan was made`)
    await db.query('update players set club_id = $2 where id = $1', [victimId, other.id])

    const was = await snapshot(db)
    const r = await runFile(db, renameSql)
    ok('the run is REFUSED', !r.ok, 'it ran anyway')
    if (!r.ok) say(`   ${r.error?.split('\n')[0].slice(0, 150)}`)
    const now = await snapshot(db)
    ok('and NOTHING was written -- not even the rows that were still fine',
      diff(was, now).cols.length === 0, diff(was, now).cols.join(', '))
    const rec = (await db.query(
      'select count(*)::int as n from player_name_changes where batch = $1', [BATCH])).rows[0].n
    ok('no audit record was written either', rec === 0, `${rec}`)

    /* put him back and apply properly */
    await db.query('update players set club_id = $2 where id = $1', [victimId, victim.club_id])
    const r2 = await runFile(db, renameSql)
    ok('with him back where he was, the same file runs', r2.ok, r2.error ?? '')
  }

  // ------------------------------------------------------------------ 4 & 5
  rule('4. A LATER, UNRELATED CHANGE -- and 5. THE ROLLBACK')
  {
    const ids = [...planned.keys()].sort()
    const untouchableId = ids[Math.floor(ids.length / 2)]
    const LATER = 'Somebody Else Entirely'
    await db.query('update players set name = $2 where id = $1', [untouchableId, LATER])
    say(`   after the rename, one player is renamed again by something else:`)
    say(`      ${planned.get(untouchableId)!.newName} -> "${LATER}"`)

    const was = await snapshot(db)
    const r = await runFile(db, rollbackSql)
    ok('115_ROLLBACK.sql ran', r.ok, r.error ?? '')

    const after = await snapshot(db)
    const d = diff(was, after)
    ok('the rollback touched only the name column', d.cols.length <= 1 && (d.cols[0] ?? 'name') === 'name',
      d.cols.join(', '))

    ok('the later change was NOT overwritten', after.get(untouchableId)?.name === LATER,
      String(after.get(untouchableId)?.name))

    let wrong = 0
    for (const [id, p] of planned) {
      if (id === untouchableId) continue
      if (after.get(id)?.name !== p.oldName) wrong++
    }
    ok('every other renamed player is back to the exact name he had',
      wrong === 0, `${wrong} not restored`)

    const h = await history(db)
    for (const k of Object.keys(histStart)) {
      ok(`${k} still byte-for-byte unchanged`, histStart[k] === h[k])
    }

    // -------------------------------------------------------------- 6
    await db.query('update players set name = $2 where id = $1',
      [untouchableId, planned.get(untouchableId)!.oldName])
    await db.query('delete from player_name_changes where batch = $1', [BATCH])
    const end = await snapshot(db)
    const back = diff(start, end)
    ok('and with that one put back by hand, the bench is exactly as it began',
      back.cols.length === 0, back.cols.join(', '))
  }

  await db.end()
  say()
  say(fail === 0 ? 'ALL CHECKS PASSED.' : `${fail} CHECK(S) FAILED.`)
  process.exit(fail === 0 ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
