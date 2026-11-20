/**
 * Tactix FM — does the settled-window gate in 110_RELEASE_DAY.sql actually
 * refuse what it is supposed to refuse?
 *
 *   npx --yes tsx sim/window-gate-check.ts
 *
 * THE BENCH ONLY, and it changes nothing: every case is staged inside a
 * transaction that is rolled back, so the bench's fixtures are never really
 * moved.
 *
 * FOCUSED ON THE GATE. Not a loan test -- the loan paths are green and are
 * not touched here. This asks one question seven ways: given a particular
 * shape of the fixture list, does the verdict row read OPEN or HOLD?
 *
 * WHY IT MATTERS. The version of this file before today asked only whether
 * anything was live. That passes **in the six-minute gap between batches**:
 * a round plays five matches every six minutes, so "nothing live" is true
 * for a few seconds roughly ten times an hour, with the next five kickoffs
 * moments away. A gate that opens there is not a gate, and nothing had ever
 * checked it, because the bench happened to be quiet whenever it was run.
 *
 * The cases:
 *
 *   1. genuinely settled      nothing live, nothing overdue, an hour of air
 *   2. a live match
 *   3. an in_progress match   the moment between the claim and the save
 *   4. an overdue fixture     scheduled, kickoff in the past, never played
 *   5. THE GAP BETWEEN BATCHES  nothing live, next kickoff 4 minutes away
 *   6. just inside the limit  24 minutes -> HOLD
 *   7. just outside it        26 minutes -> OPEN
 *   8. no future fixture      reported as its own state, not a null
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'
import { statements } from './sqlStatements'

const DAY = 'supabase/migrations/110_RELEASE_DAY.sql'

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
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  if (cond) pass++; else fail++
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
}

type Row = Record<string, unknown>

async function main() {
  env()
  const sql = statements(readFileSync(DAY, 'utf8'))
  if (sql.length !== 1) throw new Error(`expected one statement, got ${sql.length}`)
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)
    await c.query(`set statement_timeout = '120s'`)

    /** run the file against a staged fixture list, then roll it back */
    const verdict = async (label: string, stage: string[]) => {
      await c.query('begin')
      try {
        /* a clean slate: every fixture far in the future and unplayed, so
           each case starts from "nothing live, nothing overdue, lots of
           air" and only the case's own staging differs */
        await c.query(
          `update matches set status='completed'
            where status in ('live','in_progress')`)
        await c.query(
          `update matches set match_date = now() + interval '60 minutes'
            where status = 'scheduled'`)
        for (const s of stage) await c.query(s)
        const rows = (await c.query(sql[0])).rows as Row[]
        const v = rows.find((r) => String(r.item).includes('WINDOW VERDICT'))
        const mins = rows.find((r) => String(r.item).includes('minutes to next'))
        const next = rows.find((r) => String(r.item).includes('next kickoff (UTC)'))
        return {
          label,
          verdict: String(v?.value ?? '(no verdict row)'),
          mins: String(mins?.value ?? ''),
          next: String(next?.value ?? ''),
          nextNote: String(next?.what_to_do ?? ''),
        }
      } finally {
        await c.query('rollback')
      }
    }

    rule('1. A GENUINELY SETTLED WINDOW')
    const settled = await verdict('settled', [])
    say(`   next kickoff ${settled.next}`)
    say(`   minutes      ${settled.mins}`)
    say(`   verdict      ${settled.verdict}`)
    ok('it reads OPEN', /^OPEN/.test(settled.verdict), settled.verdict)
    ok('and says how much clear air', /\d+ min of clear air/.test(settled.verdict),
      settled.verdict)

    rule('2. A LIVE MATCH')
    const live = await verdict('live', [
      `update matches set status='live'
        where id = (select id from matches where status='scheduled'
                    order by id limit 1)`,
    ])
    say(`   verdict      ${live.verdict}`)
    ok('it HOLDS, naming what is live', /^HOLD/.test(live.verdict)
      && /live or in progress/.test(live.verdict), live.verdict)

    rule('3. AN in_progress MATCH -- the moment between claim and save')
    const inProg = await verdict('in_progress', [
      `update matches set status='in_progress'
        where id = (select id from matches where status='scheduled'
                    order by id limit 1)`,
    ])
    say(`   verdict      ${inProg.verdict}`)
    ok('it HOLDS on in_progress too, not only live',
      /^HOLD/.test(inProg.verdict) && /live or in progress/.test(inProg.verdict),
      inProg.verdict)

    rule('4. AN OVERDUE, UNPLAYED FIXTURE')
    const overdue = await verdict('overdue', [
      `update matches set match_date = now() - interval '9 minutes'
        where id = (select id from matches where status='scheduled'
                    order by id limit 1)`,
    ])
    say(`   verdict      ${overdue.verdict}`)
    ok('it HOLDS, naming the overdue fixture',
      /^HOLD/.test(overdue.verdict) && /overdue unplayed/.test(overdue.verdict),
      overdue.verdict)

    rule('5. THE GAP BETWEEN BATCHES -- the case the old gate let through')
    /**
     * Nothing live, nothing overdue, and the next batch four minutes away.
     * This is the shape of the bench and of production roughly ten times an
     * hour during a round, and the previous version of this file read it as
     * clear to apply.
     */
    const gap = await verdict('between batches', [
      `update matches set match_date = now() + interval '4 minutes'
        where id in (select id from matches where status='scheduled'
                     order by id limit 5)`,
    ])
    say(`   next kickoff ${gap.next}`)
    say(`   minutes      ${gap.mins}`)
    say(`   verdict      ${gap.verdict}`)
    ok('IT HOLDS -- nothing live, but the next batch is four minutes away',
      /^HOLD/.test(gap.verdict) && /min to the next kickoff/.test(gap.verdict),
      gap.verdict)
    ok('and it says how few minutes there are', gap.mins === '4', gap.mins)

    rule('6 AND 7. THE BOUNDARY AT 25 MINUTES')
    const under = await verdict('24 minutes', [
      `update matches set match_date = now() + interval '24 minutes' + interval '30 seconds'
        where id in (select id from matches where status='scheduled'
                     order by id limit 5)`,
    ])
    say(`   24 min -> ${under.verdict}`)
    ok('24 minutes HOLDS', /^HOLD/.test(under.verdict), under.verdict)
    const over = await verdict('26 minutes', [
      `update matches set match_date = now() + interval '26 minutes'
        where id in (select id from matches where status='scheduled'
                     order by id limit 5)`,
    ])
    say(`   26 min -> ${over.verdict}`)
    ok('26 minutes is OPEN', /^OPEN/.test(over.verdict), over.verdict)

    rule('8. NO FUTURE FIXTURE -- a reported state, not a null')
    const none = await verdict('no future fixture', [
      `update matches set status='completed' where status='scheduled'`,
    ])
    say(`   next kickoff ${none.next}`)
    say(`   minutes      ${none.mins}`)
    say(`   verdict      ${none.verdict}`)
    ok('the next-kickoff row says so in words, not blank',
      none.next === 'NO FUTURE FIXTURE SCHEDULED', none.next)
    ok('the minutes row says n/a rather than reading as zero',
      /^n\/a/.test(none.mins), none.mins)
    ok('and the verdict does not pretend it is ordinary clear air',
      /NO FUTURE FIXTURE/.test(none.verdict), none.verdict)
    ok('the note says to check whether a rollover is due',
      /rollover is due/.test(none.nextNote), none.nextNote.slice(0, 80))

    rule('AND THE BENCH FIXTURES ARE UNTOUCHED')
    const after = (await c.query(
      `select status, count(*)::int as n from matches group by status
        order by status`)).rows as Row[]
    for (const r of after) say(`   ${String(r.status).padEnd(12)} ${r.n}`)
    ok('nothing is live on the bench', !after.some((r) =>
      String(r.status) === 'live' || String(r.status) === 'in_progress'))

    say()
    say(`${pass} passed, ${fail} failed`)
    process.exit(fail === 0 ? 0 : 1)
  } finally {
    try { await c.query('rollback') } catch { /* nothing open */ }
    await c.end()
  }
}
main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
