/**
 * Tactix FM — the capital checks in 113_VERIFY_APPLIED.sql actually fail
 *
 *   npx --yes tsx sim/verify-capital-checks.ts
 *
 * THE BENCH ONLY, and it never commits. Everything runs inside one
 * transaction that is rolled back at the end, and every damaged state is
 * additionally wrapped in a savepoint and undone immediately.
 *
 * WHY IT EXISTS
 *
 * 113 was installed on production on 25 November 2026 and
 * 113_VERIFY_APPLIED.sql returned `>>> ALL CLEAR: yes` while its splice list
 * held thirteen markers out of fifteen: 113-12 and 113-13, the approved
 * capital rule spliced into upgrade_stadium and upgrade_training, were never
 * added to it. A verdict that cannot fail is not a check, so this file
 * damages each of the four things the new capital section claims and
 * confirms the verdict turns red each time.
 *
 * WHAT IT PROVES, per capital function:
 *
 *   1. the splice removed            -> MISSING <marker> -- STOP
 *   2. the wage_gate call replaced   -> DOES NOT CALL wage_gate -- STOP
 *   3. EXECUTE granted to authenticated -> REACHABLE -- STOP
 *   4. and in every case `>>> ALL CLEAR` stops reading `yes`
 *
 * It also asserts the undamaged bench reads `yes` first, so a red verdict
 * from some unrelated cause cannot be mistaken for the check working.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

function env() {
  for (const file of ['.env.test.local', '.env.local']) {
    let text = ''
    try { text = readFileSync(file, 'utf8') } catch { continue }
    for (const line of text.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

let fail = 0
let pass = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
function ok(name: string, cond: boolean, got = '') {
  if (cond) pass++; else fail++
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
}

const VERIFY = 'supabase/migrations/113_VERIFY_APPLIED.sql'
const CAPITAL: Array<{ fn: string; marker: string }> = [
  { fn: 'upgrade_stadium', marker: '113-12' },
  { fn: 'upgrade_training', marker: '113-13' },
]

async function main() {
  env()
  const conn = String(process.env.TEST_PG ?? '')
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  await requireBenchServer(c, ref)

  const verifySql = readFileSync(VERIFY, 'utf8').replace(/\r\n/g, '\n')

  /** Run the verifier and return its rows keyed by row_kind. */
  async function verdict(): Promise<Map<string, string>> {
    const r = await c.query(verifySql)
    const rows = (Array.isArray(r) ? r[r.length - 1].rows : r.rows) as Array<Record<string, string>>
    const m = new Map<string, string>()
    for (const row of rows) m.set(String(row.row_kind), String(row.item))
    return m
  }

  const defOf = async (fn: string): Promise<string> =>
    (await c.query(
      `select pg_get_functiondef(p.oid) as d from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = $1`, [fn])).rows[0].d

  say('the capital checks in 113_VERIFY_APPLIED.sql')
  say('============================================')

  await c.query('begin')
  try {
    await c.query('set local check_function_bodies = off')

    rule('control: the undamaged bench')
    const base = await verdict()
    ok('>>> ALL CLEAR reads yes before anything is damaged',
      base.get('>>> ALL CLEAR') === 'yes', String(base.get('>>> ALL CLEAR')))
    for (const { fn } of CAPITAL) {
      ok(`capital ${fn} reads clean`,
        base.get(`capital ${fn}`) === 'spliced, calls wage_gate, permissions unchanged',
        String(base.get(`capital ${fn}`)))
    }
    ok('the splice list now holds fifteen markers',
      [...base.keys()].filter(k => k.startsWith('splice 113-')).length === 15,
      String([...base.keys()].filter(k => k.startsWith('splice 113-')).length))

    /** Damage something, read the verdict, put it straight back. */
    async function damaged(what: string, sql: string) {
      await c.query('savepoint sp_dmg')
      try {
        await c.query(sql)
        return await verdict()
      } finally {
        await c.query('rollback to savepoint sp_dmg')
        await c.query('release savepoint sp_dmg')
      }
    }

    for (const { fn, marker } of CAPITAL) {
      rule(`${fn} (${marker})`)
      const def = await defOf(fn)

      /* 1. remove the spliced line entirely */
      const without = def.split('\n').filter(l => !l.includes(`/* ${marker} */`)).join('\n')
      ok(`the spliced line is there to remove`, without !== def)
      const v1 = await damaged('splice removed', without)
      ok(`splice removed -> capital row stops`,
        String(v1.get(`capital ${fn}`)).includes(`MISSING ${marker}`),
        String(v1.get(`capital ${fn}`)))
      ok(`splice removed -> >>> ALL CLEAR is no longer yes`,
        v1.get('>>> ALL CLEAR') !== 'yes', String(v1.get('>>> ALL CLEAR')))
      ok(`splice removed -> the marker row stops too`,
        String(v1.get(`splice ${marker}`)).includes('MISSING'),
        String(v1.get(`splice ${marker}`)))

      /* 2. keep the marker, take away the wage_gate call */
      const ungated = def.replace(/public\.wage_gate/g, 'public.wage_squad_count')
      ok(`the wage_gate call is there to replace`, ungated !== def)
      const v2 = await damaged('wage_gate removed', ungated)
      ok(`wage_gate removed -> capital row stops`,
        String(v2.get(`capital ${fn}`)).includes('DOES NOT CALL wage_gate'),
        String(v2.get(`capital ${fn}`)))
      ok(`wage_gate removed -> >>> ALL CLEAR is no longer yes`,
        v2.get('>>> ALL CLEAR') !== 'yes', String(v2.get('>>> ALL CLEAR')))
      ok(`wage_gate removed -> the MARKER row still says live, which is why`
        + ` the marker alone was not enough`,
        String(v2.get(`splice ${marker}`)) === 'live',
        String(v2.get(`splice ${marker}`)))

      /* 3. open the permissions */
      const v3 = await damaged('granted to authenticated',
        `grant execute on function public.${fn}(uuid) to authenticated`)
      ok(`granted to authenticated -> capital row stops`,
        String(v3.get(`capital ${fn}`)).includes('REACHABLE'),
        String(v3.get(`capital ${fn}`)))
      ok(`granted to authenticated -> >>> ALL CLEAR is no longer yes`,
        v3.get('>>> ALL CLEAR') !== 'yes', String(v3.get('>>> ALL CLEAR')))
    }

    rule('and the bench is unharmed')
    const after = await verdict()
    ok('>>> ALL CLEAR reads yes again', after.get('>>> ALL CLEAR') === 'yes',
      String(after.get('>>> ALL CLEAR')))

    await c.query('rollback')
    say()
    say('rolled back: the bench is as it was')
  } catch (e) {
    await c.query('rollback').catch(() => {})
    say()
    say('ABORTED: ' + (e as Error).message)
    fail++
  } finally {
    await c.end()
  }

  say()
  say(`${pass} pass, ${fail} fail`)
  process.exit(fail ? 1 : 0)
}

main().catch(e => { console.error(e); process.exit(1) })
