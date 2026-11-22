/**
 * Tactix FM — 111's two release files, run against the bench and made to
 * fail on purpose.
 *
 *   npx --yes tsx sim/release-111-run.ts
 *
 * Bench only. Both files are read-only; this harness breaks things inside a
 * transaction that rolls back, to watch each verdict turn. A gate nobody has
 * seen refuse is a label, not a gate -- the lesson 110's own release-day file
 * taught when it had never once been seen to say HOLD.
 *
 * WHAT IS DIFFERENT ON THE BENCH. 111 is applied here, so 111_RELEASE_DAY's
 * `base:` rows read ALREADY 111 rather than `unchanged since 110`: that is
 * correct and is asserted as such. What the bench can prove is that the
 * comparison WORKS -- it is shown both answers, by putting 110's own bodies
 * back inside a transaction.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'
import { statements } from './sqlStatements'

const DAY = 'supabase/migrations/111_RELEASE_DAY.sql'
const VERIFY = 'supabase/migrations/111_VERIFY_APPLIED.sql'
const M110 = 'supabase/migrations/110_a_player_can_be_borrowed.sql'

function env() {
  for (const file of ['.env.test.local', '.env.local']) {
    let t = ''
    try { t = readFileSync(file, 'utf8') } catch { continue }
    for (const line of t.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

let pass = 0
let fail = 0
const say = (s: string) => console.log(s)
const rule = (s: string) => console.log(`\n-- ${s} ${'-'.repeat(Math.max(0, 54 - s.length))}`)
const ok = (n: string, c: boolean, got = '') => {
  if (c) pass++; else fail++
  say(`   ${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '   -- ' + got}`)
}
const eq = (n: string, got: unknown, want: unknown) =>
  ok(n, String(got) === String(want), `got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`)

type Row = Record<string, unknown>
const valueOf = (rows: Row[], item: string) =>
  String(rows.find((r) => String(r.item) === item)?.value ?? '')
const verdictOf = (rows: Row[], prefix: string) =>
  String(rows.find((r) => String(r.item).startsWith(prefix))?.value ?? '')

/** the whole `create or replace ...` for one function, out of 110 */
function from110(name: string): string {
  const src = readFileSync(M110, 'utf8')
  const start = src.indexOf(`create or replace function public.${name}(`)
  const end = src.indexOf('\n$function$;', start)
  return src.slice(start, end + '\n$function$;'.length)
}

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)
    await c.query(`set statement_timeout = '120s'`)

    const day = statements(readFileSync(DAY, 'utf8'))
    const ver = statements(readFileSync(VERIFY, 'utf8'))
    eq('111_RELEASE_DAY.sql is one statement', day.length, 1)
    eq('111_VERIFY_APPLIED.sql is one statement', ver.length, 1)
    ok('and both start with `with`',
      /^\s*with\b/i.test(day[0]) && /^\s*with\b/i.test(ver[0]))

    /* ===================================================== RELEASE DAY */
    rule('111_RELEASE_DAY, as the bench is (111 already on it)')
    const d1 = (await c.query(day[0])).rows as Row[]
    say(`   ${d1.length} rows`)
    for (const r of d1) {
      if (/^(>>>|base:|already_applied|110 is applied|loan requests)/.test(String(r.item))) {
        say(`   ${String(r.item).padEnd(36)} ${String(r.value).slice(0, 52)}`)
      }
    }
    eq('it sees 110 applied', valueOf(d1, '110 is applied: markers'), '10')
    eq('and 111 applied', valueOf(d1, 'already_applied: 111 functions'), '5')
    eq('and the column', valueOf(d1, 'already_applied: loans.decision_note'), '1')
    for (const n of ['propose_loan', 'answer_loan']) {
      ok(`base: ${n} is reported as ALREADY 111, which is the truth here`,
        /ALREADY 111/.test(valueOf(d1, `base: ${n}`)), valueOf(d1, `base: ${n}`))
    }
    ok('a window verdict', !!verdictOf(d1, '>>> WINDOW VERDICT'))
    say(`   window: ${verdictOf(d1, '>>> WINDOW VERDICT')}`)

    /* the baseline comparison, shown the answer it will give on production */
    rule('and with 110\'s own bodies back, rolled back after')
    await c.query('begin')
    try {
      await c.query(from110('propose_loan'))
      await c.query(from110('answer_loan'))
      const d2 = (await c.query(day[0])).rows as Row[]
      for (const n of ['propose_loan', 'answer_loan']) {
        eq(`base: ${n} reads unchanged since 110`,
          valueOf(d2, `base: ${n}`), 'unchanged since 110')
      }
      eq('and 111 is reported gone', valueOf(d2, 'already_applied: 111 functions'), '5')
      say('   (the five helpers survive: only the two were put back)')

      /* now break one, and watch it say so */
      await c.query(`create or replace function public.answer_loan(
          p_manager uuid, p_loan uuid, p_action text)
        returns jsonb language plpgsql set search_path to 'public' as $f$
        begin raise exception 'NOT_THE_REAL_ONE'; end $f$`)
      const d3 = (await c.query(day[0])).rows as Row[]
      ok('a hand-edited body is CHANGED SINCE 110',
        /CHANGED SINCE 110 -- STOP/.test(valueOf(d3, 'base: answer_loan')),
        valueOf(d3, 'base: answer_loan'))
    } finally {
      await c.query('rollback')
    }

    /* ======================================================== VERIFY */
    rule('111_VERIFY_APPLIED, as the bench is')
    const v1 = (await c.query(ver[0])).rows as Row[]
    for (const r of v1) {
      if (/^(>>>|bodies right|110 markers|line_need|loan_min_fee|loan_fee_cap|propose_loan keeps|answer_loan hands)/
        .test(String(r.item))) {
        say(`   ${String(r.item).padEnd(36)} ${String(r.value).slice(0, 44)}`)
      }
    }
    eq('all seven bodies are the tested ones', valueOf(v1, 'bodies right (of 7)'), '7')
    eq('line_need(4-4-2, DEF)', valueOf(v1, 'line_need(4-4-2, DEF)'), '4')
    eq('line_need(3-5-2, MID)', valueOf(v1, 'line_need(3-5-2, MID)'), '5')
    eq('line_need(null, FWD)', valueOf(v1, 'line_need(null, FWD)'), '2')
    eq('loan_min_fee at the ceiling', valueOf(v1, 'loan_min_fee at the ceiling'), '12500')
    eq('loan_fee_cap at the ceiling', valueOf(v1, 'loan_fee_cap at the ceiling'), '25000')
    eq('110 is intact', valueOf(v1, '110 markers still there'), '10')
    eq('the verdict', verdictOf(v1, '>>> VERIFICATION VERDICT'),
      'PASSED -- 111 is applied as this branch tested it')

    rule('and it has been seen to refuse')
    /**
     * A MISSING FUNCTION IS THE OTHER SHAPE OF FAILURE, and it is a louder
     * one: the file CALLS line_need, loan_min_fee and loan_fee_cap, Postgres
     * resolves every function when it parses the statement, and no CASE can
     * decide not to use one. So a drop makes the verification refuse to run
     * rather than print FAILED. Both stop a release; this asserts the shape
     * rather than pretending the verdict covers it.
     */
    await c.query('begin')
    try {
      await c.query('drop function if exists public.loan_min_fee(integer, integer)')
      let why = ''
      try { await c.query(ver[0]) } catch (e) { why = String((e as Error).message) }
      ok('a function DROPPED makes it refuse to run, not quietly pass',
        /loan_min_fee.*does not exist/.test(why), why.split('\n')[0] || '(it ran)')
    } finally {
      await c.query('rollback')
    }

    const breaks: [string, string, RegExp][] = [
      ['a body quietly rewritten',
       `create or replace function public.line_need(p_formation text, p_line text)
          returns integer language sql immutable set search_path to 'public'
          as $f$ select 1 $f$;`,
       /FAILED -- 1 of the seven bodies|FAILED -- the arithmetic/],
      ['the column dropped',
       `alter table public.loans drop column decision_note;`,
       /FAILED -- loans.decision_note is missing/],
      ['a function opened to the browser',
       `grant execute on function public.loan_min_fee(integer, integer) to authenticated;`,
       /FAILED -- 1 are reachable by more than service_role/],
      ['propose_loan without its locked-club check',
       `create or replace function public.propose_loan(
            p_manager uuid, p_player uuid, p_fee integer)
          returns jsonb language plpgsql set search_path to 'public' as $f$
          begin raise exception 'STUB'; end $f$`,
       /FAILED -- 1 of the seven bodies|does not keep the club it locked/],
    ]
    for (const [name, broke, want] of breaks) {
      await c.query('begin')
      try {
        await c.query(broke)
        const v = verdictOf((await c.query(ver[0])).rows as Row[],
          '>>> VERIFICATION VERDICT')
        ok(`it notices: ${name}`, want.test(v), v)
      } catch (e) {
        ok(`it notices: ${name}`, false, `staging failed: ${(e as Error).message}`)
      } finally {
        await c.query('rollback')
      }
    }

    rule('AND THE BENCH IS AS IT WAS')
    const after = (await c.query(ver[0])).rows as Row[]
    eq('the verdict is PASSED again', verdictOf(after, '>>> VERIFICATION VERDICT'),
      'PASSED -- 111 is applied as this branch tested it')
    eq('nobody was put on loan by any of it', await (async () => {
      const r = await c.query(
        'select count(*)::int as n from players where owner_club_id is not null')
      return (r.rows[0] as { n: number }).n
    })(), 0)
  } finally {
    await c.end()
  }
  say(`\n${pass} passed, ${fail} failed`)
  if (fail) process.exit(1)
}

main().catch((e) => { console.error(e); process.exit(1) })
