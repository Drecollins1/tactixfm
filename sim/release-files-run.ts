/**
 * Tactix FM — do the release files actually run?
 *
 *   npx --yes tsx sim/release-files-run.ts
 *
 * THE BENCH ONLY.
 *
 *   110_PREFLIGHT.sql   read-only by construction, so it is run as it is and
 *                       its answers printed. Every statement is a select; if
 *                       one were not, this would be the wrong way to find
 *                       out, so the file is checked for write verbs first.
 *
 *   110_ROLLBACK.sql    run inside ONE transaction that always rolls back.
 *                       DDL is transactional in Postgres, so the drops and
 *                       the column removal happen, are proved to parse and
 *                       to run in the order given, and are then undone.
 *
 * A rollback nobody has executed is a wish. This is the cheapest honest way
 * to know the file is not going to fail on its third statement at the worst
 * possible moment -- on the bench, where it does not matter.
 *
 * What it does NOT prove: that the ten captured bodies are right. Those come
 * from production and are not in the repository; see 110_ROLLBACK.sql.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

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

let passed = 0
let failed = 0
const say = (s = '') => console.log(s)
const ok = (name: string, cond: boolean, got = '') => {
  if (cond) passed++; else failed++
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
}
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }

/**
 * Statements, split on the semicolons that actually END one.
 *
 * NOT `split(/;\s*\n/)`. A `do $$ … $$;` block is full of semicolons, so the
 * naive split tore the rollback's first DO block in half and the run died on
 * "unterminated dollar-quoted string". Dollar-quoted bodies are skipped
 * whole, by their tag, which is how Postgres reads them too.
 */
export function statements(sql: string): string[] {
  const out: string[] = []
  let buf = ''
  let i = 0
  const src = sql
  while (i < src.length) {
    /* a dollar-quoted body -- `do $$ … $$` is full of semicolons. Copied
       across whole, tag to matching tag, which is how Postgres reads it. */
    const tag = /^\$[A-Za-z_]*\$/.exec(src.slice(i))
    if (tag) {
      const close = src.indexOf(tag[0], i + tag[0].length)
      const end = close === -1 ? src.length : close + tag[0].length
      buf += src.slice(i, end); i = end; continue
    }
    /* a single-quoted literal, '' escaping a quote. The preflight has a
       SEMICOLON inside one ('… RESTORE it; its'), which the first version of
       this splitter cut the statement at -- turning one select into six and
       then failing on an unterminated string. */
    if (src[i] === "'") {
      let j = i + 1
      while (j < src.length) {
        if (src[j] === "'" && src[j + 1] === "'") { j += 2; continue }
        if (src[j] === "'") { j++; break }
        j++
      }
      buf += src.slice(i, j); i = j; continue
    }
    /* a quoted identifier */
    if (src[i] === '"') {
      const close = src.indexOf('"', i + 1)
      const end = close === -1 ? src.length : close + 1
      buf += src.slice(i, end); i = end; continue
    }
    /* a line comment: dropped, to end of line */
    if (src[i] === '-' && src[i + 1] === '-') {
      const nl = src.indexOf('\n', i)
      i = nl === -1 ? src.length : nl
      continue
    }
    /* a block comment: dropped. They nest in Postgres. */
    if (src[i] === '/' && src[i + 1] === '*') {
      let depth = 1
      let j = i + 2
      while (j < src.length && depth > 0) {
        if (src[j] === '/' && src[j + 1] === '*') { depth++; j += 2; continue }
        if (src[j] === '*' && src[j + 1] === '/') { depth--; j += 2; continue }
        j++
      }
      i = j; buf += ' '; continue
    }
    if (src[i] === ';') {
      out.push(buf.trim()); buf = ''; i++; continue
    }
    buf += src[i]; i++
  }
  if (buf.trim()) out.push(buf.trim())
  return out.filter((s) => s.length > 0)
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
    const val = async (sql: string, p: unknown[] = []) => {
      const r = await c.query(sql, p)
      return Object.values((r.rows[0] ?? {}) as Record<string, unknown>)[0]
    }

    /* ---------------------------------------------------------- preflight */
    rule('110_PREFLIGHT.sql -- read-only, run as it is')
    const pre = readFileSync('supabase/migrations/110_PREFLIGHT.sql', 'utf8')
    const preStmts = statements(pre)
    const writes = preStmts.filter((s) =>
      /^\s*(insert|update|delete|alter|create|drop|truncate|grant|revoke)\b/i.test(s))
    if (writes.length > 0) {
      say(`   REFUSING: it is meant to be read-only and ${writes.length}`)
      say('   statement(s) are not selects:')
      for (const w of writes) say(`     ${w.slice(0, 90)}`)
      process.exit(2)
    }
    say(`   ${preStmts.length} statements, all selects`)
    for (const [i, s] of preStmts.entries()) {
      const r = await c.query(s)
      const head = s.replace(/\s+/g, ' ').slice(0, 64)
      say(`   [${String(i + 1).padStart(2)}] ${r.rows.length} row(s)  ${head}`)
      /* the answers that decide the rollback are worth printing in full */
      if (/verdict/.test(s) || /definitions/.test(s)) {
        for (const row of r.rows as Record<string, unknown>[]) {
          say('        ' + Object.entries(row)
            .map(([k, v]) => `${k}=${String(v)}`).join('  '))
        }
      }
      if (/must_be_zero|matches|offers_awaiting/.test(s)) {
        for (const row of r.rows as Record<string, unknown>[]) {
          say('        ' + JSON.stringify(row))
        }
      }
    }

    /* ------------------------------------------------- the refusals bite */
    rule('110_ROLLBACK.sql -- DO THE PRECONDITIONS ACTUALLY REFUSE?')
    /**
     * This is the question the first version of this script never asked. The
     * preconditions were SELECTs called `must_be_zero` and `should_be_zero`,
     * and a select stops nothing -- the drops that followed would have run
     * regardless. They are DO blocks that raise now, and a guard nobody has
     * seen raise is not a guard.
     *
     * Each case is staged inside a transaction that is rolled back, so the
     * bench never actually has a loan open or a match live because of this.
     */
    const refuses = async (name: string, setup: string[], check: string) => {
      await c.query('begin')
      try {
        for (const s of setup) await c.query(s)
        await c.query(check)
        say(`   FAIL  ${name} -- it did NOT refuse`)
        failed++
      } catch (e) {
        const m = String((e as Error).message).split('\n')[0]
        const good = /ROLLBACK REFUSED/.test(m)
        say(`   ${good ? 'PASS' : 'FAIL'}  ${name}${good ? '' : ' -- ' + m}`)
        if (good) passed++; else failed++
      } finally {
        await c.query('rollback')
      }
    }

    const rbText = readFileSync('supabase/migrations/110_ROLLBACK.sql', 'utf8')
    const doBlocks = rbText.match(/do \$\$[\s\S]*?\$\$;/g) ?? []
    say(`   ${doBlocks.length} DO blocks in the file`)
    const ownership = doBlocks.find((b) => /owned by another/.test(b)
      && /Step A did not hold/.test(b))
    const pasteCheck = doBlocks.find((b) => /still carry 110/.test(b))

    /* a loan deliberately left open: C0 must refuse */
    const club = String(await val(
      `select id from clubs order by (select count(*) from players p
        where p.club_id = clubs.id) desc, id limit 1`))
    const other = String(await val(
      `select id from clubs where id <> $1 order by id limit 1`, [club]))
    const man = String(await val(
      `select id from players where club_id=$1 and academy_club_id is null
        order by id limit 1`, [club]))
    if (ownership) {
      await refuses('an open loan stops the rollback', [
        `select set_config('tactix.loan_move','on',true)`,
        `update players set owner_club_id=$x$${other}$x$ where id=$y$${man}$y$`,
      ], ownership)
    } else { say('   FAIL  could not find the ownership DO block'); failed++ }

    /* a live match: C0 must refuse */
    if (ownership) {
      await refuses('a live match stops the rollback', [
        `update matches set status='live' where id = (select id from matches
           where status='scheduled' order by id limit 1)`,
      ], ownership)
    }

    /* the ten still carrying 110's markers: C2 must refuse */
    if (pasteCheck) {
      await refuses('skipping the C1 paste stops the rollback', [], pasteCheck)
    } else { say('   FAIL  could not find the paste-check DO block'); failed++ }

    /* and with nothing wrong, the same blocks must NOT refuse */
    if (ownership) {
      await c.query('begin')
      try {
        await c.query(ownership)
        say('   PASS  with no loan and no live match, C0 lets it through')
        passed++
      } catch (e) {
        say(`   FAIL  C0 refused a clean bench -- ${String((e as Error).message)
          .split('\n')[0]}`)
        failed++
      } finally { await c.query('rollback') }
    }

    /* ---------------------------------------------------------- rollback */
    rule('110_ROLLBACK.sql -- inside a transaction that always rolls back')
    const rb = readFileSync('supabase/migrations/110_ROLLBACK.sql', 'utf8')
    /**
     * THE FILE'S OWN begin/commit ARE STRIPPED, and that matters.
     *
     * 110_ROLLBACK.sql has three real transactions in it now -- step 0's
     * revoke, step A's return, and step C. Run statement by statement inside
     * an outer transaction, the file's own `commit` COMMITTED, and this
     * script left the bench with propose_loan and answer_loan revoked from
     * service_role. Found by doing it; sim/bench-regrant-loans.ts put them
     * back.
     *
     * So they come out, and everything runs inside ONE transaction this
     * script controls and always rolls back. That makes this a structural
     * rehearsal and nothing more -- which is all it ever was: step C1, the
     * ten captured definitions, is a comment, so no body is restored here.
     * The complete rehearsal is section 6 of RELEASE-110.md and needs the
     * production export.
     */
    const rbStmts = statements(rb)
      .filter((s) => !/^(begin|commit|rollback)$/i.test(s.trim()))
    say(`   ${rbStmts.length} statements (the file's own begin/commit removed:`)
    say('   this script owns the transaction, and always rolls it back)')

    /**
     * RUN FROM THE TOP, AND IT MUST STOP AT C2.
     *
     * Step C1 -- the ten captured definitions -- is a comment in this file,
     * because those bodies come from production. So the ten still carry
     * 110's markers, and C2 exists precisely to refuse that: without it the
     * drops below would leave complete_offer and the rest calling
     * loan_lock and squad_load, every sale and every takeover broken, from
     * a rollback that reported success.
     *
     * Reaching the drops here would therefore be the FAILURE. The refusal
     * is the result.
     */
    const runFrom = async (stmts: string[], label: string) => {
      await c.query('begin')
      let reached = 0
      let stopped: string | null = null
      try {
        for (const s of stmts) {
          await c.query(s)
          reached++
        }
      } catch (e) {
        stopped = String((e as Error).message).split('\n')[0]
      } finally {
        await c.query('rollback')
      }
      say(`   ${label}: ${reached} of ${stmts.length} statements ran`
        + (stopped ? `, then stopped` : ''))
      if (stopped) say(`      ${stopped}`)
      return { reached, stopped }
    }

    const full = await runFrom(rbStmts, 'from the top')
    const refusedAtPaste = /ROLLBACK REFUSED: these still carry 110/
      .test(full.stopped ?? '')
    ok('it REFUSES before any drop, because C1 was not pasted',
      refusedAtPaste)
    const destructive = rbStmts.findIndex((s) => /^drop |^alter table/i.test(s))
    ok('and it stopped before the first destructive statement',
      refusedAtPaste && full.reached < destructive,
      `reached ${full.reached}, first drop is statement ${destructive + 1}`)

    /**
     * AND NOW WITH THE PASTE-CHECK BYPASSED, to prove the drops themselves
     * parse and run in the order given. This is the only part of the file
     * this script can exercise, and it is why this is a STRUCTURAL rehearsal
     * and not a rollback test -- said in those words in RELEASE-110.md.
     */
    const withoutC2 = rbStmts.filter((s) => !/still carry 110|still reference loan/.test(s))
    const drops = await runFrom(withoutC2, 'with the C1 check bypassed')
    ok('every structural statement parses and runs, in order',
      drops.stopped === null && drops.reached === withoutC2.length,
      drops.stopped ?? `${drops.reached}/${withoutC2.length}`)
    say('   (C7 asserts nothing of 110 is left, and it passed -- so the drops,')
    say('   the rename and the column removal all did what they say)')

    /* and the bench is as it was */
    rule('AND THE BENCH IS UNTOUCHED')
    for (const [label, sql] of [
      ['loans table', `select to_regclass('public.loans') is not null as there`],
      ['owner_club_id', `select count(*)::int as there from pg_attribute
         where attrelid='public.players'::regclass and attname='owner_club_id'
           and attnum > 0 and not attisdropped`],
      ['the guard', `select count(*)::int as there from pg_trigger
         where tgname='players_on_loan_guard'`],
      ['answer_loan', `select count(*)::int as there from pg_proc
         where proname='answer_loan' and pronamespace='public'::regnamespace`],
    ] as [string, string][]) {
      const r = await c.query(sql)
      say(`   ${label.padEnd(16)} ${JSON.stringify(r.rows[0])}`)
    }
    say()
    say(`${passed} passed, ${failed} failed`)
    process.exit(failed === 0 ? 0 : 1)
  } finally { await c.end() }
}
main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
