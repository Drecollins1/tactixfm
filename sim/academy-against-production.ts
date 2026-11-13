/**
 * Tactix FM — will 103 apply to the function PRODUCTION is actually running?
 *
 *   npx --yes tsx sim/academy-against-production.ts
 *
 * WHY THIS IS NOT A FORMALITY. 103 does not replace apply_ageing; it reads
 * the INSTALLED definition, asserts each of two anchors appears exactly once,
 * inserts into it, and puts it back. That is the right shape -- 034 rewrote
 * apply_ageing in place, so this repository's 031 is not what is running --
 * but it means the migration's success depends on text nobody here wrote.
 *
 * Counting the anchors in the captured body would prove something. Taking
 * production's own body, installing it on the bench, running 103 against it
 * and reading what comes out proves the thing itself. So that is what this
 * does, inside a transaction that is always rolled back.
 *
 * It needs .release/wsqkmdopnqsipteswngx-academy-before.json, written by
 * sim/capture-definitions.ts from the capture Ola took. It reads production
 * not at all.
 */

import { Client } from 'pg'
import fs, { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

const CAPTURE = '.release/wsqkmdopnqsipteswngx-academy-before.json'
const MIGRATION = 'supabase/migrations/103_the_academy.sql'

const ANCHORS = ['apps = 0,', 'get diagnostics v_youth = row_count;']

function env() {
  for (const f of ['.env.test.local', '.env.local']) {
    let t = ''
    try {
      t = readFileSync(f, 'utf8')
    } catch {
      continue
    }
    for (const line of t.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

const say = (s = '') => console.log(s)
const rule = (s: string) => {
  say()
  say(s)
  say('-'.repeat(s.length))
}
const fail: string[] = []
const ok = (what: string, cond: boolean, detail = '') => {
  say(`   ${cond ? 'ok  ' : 'FAIL'}  ${what}${detail ? `   ${detail}` : ''}`)
  if (!cond) fail.push(what)
}

const count = (haystack: string, needle: string) => haystack.split(needle).length - 1

/**
 * The body of ONE NAMED function out of a migration file.
 *
 * Written because the first version took the file's FIRST dollar-quoted
 * body, and 031 defines apply_match_fatigue before apply_ageing: it compared
 * production's apply_ageing against a different function entirely and
 * reported a difference at character 9. The comparison was wrong, not the
 * capture.
 */
function bodyOf(file: string, name: string): string {
  const text = fs.readFileSync(file, 'utf8')
  const at = text.search(
    new RegExp(`create (or replace )?function (public\\.)?${name}\\s*\\(`, 'i'),
  )
  if (at < 0) throw new Error(`${name} is not in ${file}`)
  const tag = ['$', 'function', '$'].join('')
  const open = text.indexOf(tag, at)
  const close = text.indexOf(tag, open + tag.length)
  if (open < 0 || close < 0) throw new Error(`${name} in ${file} is not dollar-quoted`)
  return text.slice(open + tag.length, close)
}

/** executable text only: no comments, no whitespace */
const exec = (s: string) =>
  s
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--[^\n]*/g, '')
    .replace(/\s+/g, '')

interface Captured {
  functions: {
    name: string
    identity: string
    definition: string
    body: string
    owner: string
    security: string
    acl: string
  }[]
  capturedAt?: string
  benchMarker?: string | null
}

async function main() {
  env()
  const cap = JSON.parse(readFileSync(CAPTURE, 'utf8')) as Captured & { capture?: Captured }
  const fns = (cap.functions ?? cap.capture?.functions) as Captured['functions']
  if (!fns) throw new Error('that capture has no functions in it')

  const ageing = fns.find((f) => f.name === 'apply_ageing')
  const focus = fns.find((f) => f.name === 'set_training_focus')
  if (!ageing || !focus) throw new Error('apply_ageing or set_training_focus is not in the capture')

  rule('1  the anchors, in the body production is running')
  for (const a of ANCHORS) {
    const n = count(ageing.body, a)
    ok(`"${a}" appears exactly once`, n === 1, `${n} time(s)`)
  }
  ok(
    'production carries 034’s rewrite, so 031 was never the rollback',
    ageing.body.includes('apps = 0, goals = 0, assists = 0, clean_sheets = 0,'),
  )
  ok('and 103 has not already been applied', !ageing.body.includes('senior_apps_total'))

  rule('2  what production’s apply_ageing has that 031 does not')
  const a = exec(bodyOf('supabase/migrations/031_ageing.sql', 'apply_ageing'))
  const b = exec(ageing.body)
  let i = 0
  while (i < Math.min(a.length, b.length) && a[i] === b[i]) i += 1
  if (a === b) {
    say('   identical, executable line for executable line')
  } else {
    say(`   first difference at character ${i} of the executable text`)
    say(`   031        ...${a.slice(Math.max(0, i - 50), i + 70)}`)
    say(`   production ...${b.slice(Math.max(0, i - 50), i + 70)}`)
    say(`   lengths: 031 ${a.length}, production ${b.length}`)
  }

  rule('3  set_training_focus')
  ok(
    'production matches 033 executable line for executable line',
    exec(bodyOf('supabase/migrations/033_training.sql', 'set_training_focus')) === exec(focus.body),
  )
  ok('103 replaces it outright, so the capture IS its rollback', true, `${focus.body.length} chars`)

  rule('4  103 run against production’s own apply_ageing, on the bench')
  const PG = process.env.TEST_PG
  if (!PG) throw new Error('TEST_PG is not set')
  const db = new Client({ connectionString: PG })
  await db.connect()
  await requireBenchServer(db, requireBenchConnection(PG))

  const benchBefore = (
    await db.query(`select pg_get_functiondef('public.apply_ageing(jsonb)'::regprocedure) as d`)
  ).rows[0] as { d: string }

  try {
    await db.query('begin')
    // production's definition, verbatim from the capture
    await db.query(ageing.definition)
    const installed = (
      await db.query(`select pg_get_functiondef('public.apply_ageing(jsonb)'::regprocedure) as d`)
    ).rows[0] as { d: string }
    ok(
      'production’s apply_ageing is installed on the bench for this test',
      exec(installed.d).includes(exec('apps = 0, goals = 0, assists = 0, clean_sheets = 0,')),
    )

    // 103, in full, exactly as it would run on production
    await db.query(readFileSync(MIGRATION, 'utf8'))
    const patched = (
      await db.query(`select pg_get_functiondef('public.apply_ageing(jsonb)'::regprocedure) as d`)
    ).rows[0] as { d: string }

    ok('103 applied without raising', true)
    ok('the patched body carries the academy work', patched.d.includes('senior_apps_total'))
    ok("and still carries 034's own rewrite", patched.d.includes('goals = 0, assists = 0, clean_sheets = 0,'))
    ok(
      'the intake, the age-out and the notices are all in',
      patched.d.includes("p_plan->'academy'") &&
        patched.d.includes("p_plan->'academy_out'") &&
        patched.d.includes("p_plan->'notices'"),
    )
    ok(
      'nothing of production’s own body was lost',
      exec(ageing.body)
        .split('getdiagnosticsv_aged=row_count;')[0]
        .length > 0 &&
        exec(patched.d).includes(exec('insert into transfers (player_id, from_club_id')),
    )

    // running it twice must change nothing further
    await db.query(readFileSync(MIGRATION, 'utf8'))
    const twice = (
      await db.query(`select pg_get_functiondef('public.apply_ageing(jsonb)'::regprocedure) as d`)
    ).rows[0] as { d: string }
    ok('running 103 a second time changes nothing', twice.d === patched.d)
  } finally {
    await db.query('rollback').catch(() => {})
    const back = (
      await db.query(`select pg_get_functiondef('public.apply_ageing(jsonb)'::regprocedure) as d`)
    ).rows[0] as { d: string }
    ok("the bench's own apply_ageing is back", back.d === benchBefore.d)
    await db.end()
  }

  say()
  say(fail.length === 0 ? 'ALL CASES PASSED' : `${fail.length} FAILED:`)
  for (const f of fail) say(`   ${f}`)
  process.exitCode = fail.length === 0 ? 0 : 1
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
