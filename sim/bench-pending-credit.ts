/**
 * Tactix FM — the pending-name-credit guard, case by case. BENCH ONLY, writes.
 *
 *   npx --yes tsx sim/plan-renames.ts                      # build a plan first
 *   NAME_BATCH=<batch> npx --yes tsx sim/bench-pending-credit.ts
 *
 * WHY. The guard asks: is any credit still to be awarded BY NAME to a man
 * this rename is about to rename? The first version of it asked the wrong
 * question twice over --
 *
 *   it required BOTH playerId and assistId to be absent, so a named scorer
 *   with no playerId went unnoticed whenever the event happened to carry an
 *   assistId, and a named assister likewise;
 *
 *   and it called a match unsettled by its STATUS, when apply_match_fatigue
 *   claims matches with fatigue_applied. A completed match whose tick has
 *   not run is still pending, and the status filter could not see it.
 *
 * Neither mistake could be caught by the production snapshot, because there
 * the number was zero for an independent reason: no uncredited match carried
 * commentary at all. A zero from a broken predicate is not a pass.
 *
 * So each case is built here and put through THE REAL GENERATED PRECHECK --
 * the file Ola runs -- and the answer is read out of its own
 * _pending_credit table.
 */
import fs from 'node:fs'
import { Client } from 'pg'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

const BATCH = process.env.NAME_BATCH ?? 'bench-final'
const PRECHECK = `.name-cleanup/precheck-${BATCH}.sql`
const PLAN_CSV = `.name-cleanup/plan-${BATCH}.csv`

let fail = 0
const say = (s = '') => console.log(s)
function ok(name: string, cond: boolean, got = '') {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
  if (!cond) fail++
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

interface Ev { minute: number; type: string; team: string; player?: string
  playerId?: string | null; assist?: string; assistId?: string | null; commentary?: string }

async function main() {
  env()
  for (const f of [PRECHECK, PLAN_CSV]) {
    if (!fs.existsSync(f)) { console.error(`missing ${f}`); process.exit(1) }
  }

  /* a name the plan is actually going to change, and one it is not */
  const rows = fs.readFileSync(PLAN_CSV, 'utf8').split(/\r?\n/).slice(1).filter(Boolean)
  const cells = (l: string) => (l.match(/"((?:[^"]|"")*)"|[^,]+/g) ?? [])
    .map((c) => c.replace(/^"|"$/g, '').replace(/""/g, '"'))
  const RENAMED = cells(rows[0])[4]
  const SAFE = 'Nobody Of That Name At All'

  const precheck = fs.readFileSync(PRECHECK, 'utf8').split('\r\n').join('\n')

  const ref = requireBenchConnection(process.env.TEST_PG)
  const db = new Client({ connectionString: process.env.TEST_PG })
  await db.connect()
  await requireBenchServer(db, ref)

  say(`THE PENDING-CREDIT GUARD, CASE BY CASE   batch ${BATCH}`)
  say(`   a name the plan changes: "${RENAMED}"`)

  const spare = (await db.query(
    'select id, status, commentary, fatigue_applied from matches order by id limit 1')).rows[0]
  const was = { ...spare }
  say(`   using match ${String(spare.id).slice(0, 8)} (restored afterwards)`)
  say()

  /** run the real precheck and count what _pending_credit holds */
  const pending = async (): Promise<string[]> => {
    const res = await db.query(precheck)
    const sets = Array.isArray(res) ? res : [res]
    const hit = sets.filter((r) => r.fields?.some((f: { name: string }) => f.name === 'who'))
    const out: string[] = []
    for (const r of hit) for (const row of r.rows as { who: string }[]) out.push(row.who)
    return out
  }

  const run = async (
    label: string,
    events: Ev[],
    opts: { status?: string; credited?: boolean },
    expect: number,
  ) => {
    await db.query(
      'update matches set commentary = $2::jsonb, status = $3, fatigue_applied = $4 where id = $1',
      [spare.id, JSON.stringify(events), opts.status ?? 'live', opts.credited ?? false])
    const found = await pending()
    ok(`${label} -> ${expect === 0 ? 'NOT flagged' : `flagged (${expect})`}`,
      found.length === expect, `found ${found.length}: ${found.join(', ')}`)
  }

  const goal = (over: Partial<Ev>): Ev => ({
    minute: 10, type: 'goal', team: 'home', commentary: 'He scores.', ...over,
  })

  /* ---- the two the old predicate missed ------------------------------- */
  await run('a named scorer with NO playerId, but the event HAS an assistId',
    [goal({ player: RENAMED, playerId: null, assist: 'Someone Else', assistId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' })],
    {}, 1)

  await run('a named assister with NO assistId, but the event HAS a playerId',
    [goal({ player: 'Someone Else', playerId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', assist: RENAMED, assistId: null })],
    {}, 1)

  /* ---- the ones it did handle ----------------------------------------- */
  await run('both ids absent, and he is both scorer and assister',
    [goal({ player: RENAMED, playerId: null, assist: RENAMED, assistId: null })],
    {}, 2)

  await run('both ids present',
    [goal({ player: RENAMED, playerId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      assist: RENAMED, assistId: 'aaaaaaaa-bbbb-cccc-dddd-ffffffffffff' })],
    {}, 0)

  await run('a goal with no named assister at all',
    [goal({ player: 'Someone Else', playerId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' })],
    {}, 0)

  /* ---- the ones only the corrected definition gets right -------------- */
  await run('an event type that credits NOBODY (a foul), naming him with no id',
    [{ minute: 20, type: 'foul', team: 'home', player: RENAMED, playerId: null }],
    {}, 0)

  await run('a penalty he scored, no playerId',
    [goal({ type: 'penalty_goal', player: RENAMED, playerId: null })],
    {}, 1)

  await run('COMPLETED but not yet credited -- what a status filter missed',
    [goal({ player: RENAMED, playerId: null })],
    { status: 'completed', credited: false }, 1)

  await run('already credited (fatigue_applied), so it is history',
    [goal({ player: RENAMED, playerId: null })],
    { status: 'completed', credited: true }, 0)

  await run('a name-only goal for somebody this plan never touches',
    [goal({ player: SAFE, playerId: null })],
    {}, 0)

  /* ---- put the match back --------------------------------------------- */
  await db.query(
    'update matches set commentary = $2, status = $3, fatigue_applied = $4 where id = $1',
    [spare.id, was.commentary, was.status, was.fatigue_applied])
  const back = (await db.query(
    'select status, commentary, fatigue_applied from matches where id = $1', [spare.id])).rows[0]
  ok('the match is exactly as it was',
    back.status === was.status
      && JSON.stringify(back.commentary) === JSON.stringify(was.commentary)
      && back.fatigue_applied === was.fatigue_applied)

  await db.end()
  say()
  say(fail === 0 ? 'ALL CHECKS PASSED.' : `${fail} CHECK(S) FAILED.`)
  process.exit(fail === 0 ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
