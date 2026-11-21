/**
 * Tactix FM -- 110_WHEN_TO_RECHECK.sql, run against the bench and made to
 * answer about a round it has never seen.
 *
 *   npx --yes tsx sim/when-to-recheck-run.ts
 *
 * Bench only, and the file under test is read-only, so running it changes
 * nothing. The staging DOES write -- 12 matches to 'live', five batches six
 * minutes apart, a long gap, then the next round -- inside a transaction that
 * rolls back, which is how window-gate-check.ts stages its fixtures too. The
 * last assertion reads the bench back to prove nothing was left live.
 *
 * WHY THIS EXISTS. The file is an ESTIMATE handed to somebody deciding when to
 * paste a migration, which makes it worth the same suspicion as the gate
 * itself. It found one defect in its first run: every batch was labelled with
 * a time and no date, so a round tomorrow morning read as one this afternoon.
 * A test that only ever saw a quiet bench would not have found it -- the bench
 * had no round to label.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'
import { statements } from './sqlStatements'

const FILE = 'supabase/migrations/110_WHEN_TO_RECHECK.sql'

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
const ok = (n: string, c: boolean, got = '') => {
  if (c) pass++; else fail++
  console.log(`   ${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '   -- ' + got}`)
}
type Row = Record<string, unknown>
const show = (rows: Row[]) => {
  for (const r of rows) {
    console.log(`   ${String(r.item).padEnd(44)} ${String(r.value).slice(0, 78)}`)
  }
}
const val = (rows: Row[], startsWith: string) =>
  String(rows.find((r) => String(r.item).startsWith(startsWith))?.value ?? '')

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)
    const sql = statements(readFileSync(FILE, 'utf8'))
    ok('one statement', sql.length === 1, `${sql.length}`)

    console.log('\n-- AS THE BENCH IS --')
    const asIs = (await c.query(sql[0])).rows as Row[]
    show(asIs.slice(0, 8))
    ok('an estimated-window row', !!val(asIs, '>>> ESTIMATED WINDOW'))

    console.log('\n-- STAGED: a production-shaped round, rolled back --')
    await c.query('begin')
    try {
      // everything out of the way first
      await c.query(
        `update matches set match_date = now() + interval '30 days'
          where status = 'scheduled'`)
      const ids = (await c.query(
        `select id from matches where status = 'scheduled' order by id limit 42`)
      ).rows.map((r) => (r as { id: string }).id)
      ok('enough bench fixtures to stage with', ids.length === 42, `${ids.length}`)

      // 12 live, started three minutes ago
      await c.query(
        `update matches set status = 'live', started_at = now() - interval '3 minutes'
          where id = any($1::uuid[])`, [ids.slice(0, 12)])
      // five batches of five, six minutes apart, first in four minutes
      for (let b = 0; b < 5; b++) {
        await c.query(
          `update matches set match_date = now() + make_interval(mins => $2)
            where id = any($1::uuid[])`,
          [ids.slice(12 + b * 5, 17 + b * 5), 4 + b * 6])
      }
      // the next round, 90 minutes out
      await c.query(
        `update matches set match_date = now() + interval '90 minutes'
          where id = any($1::uuid[])`, [ids.slice(37, 42)])

      const st = (await c.query(sql[0])).rows as Row[]
      show(st)

      ok('12 live are seen', val(st, 'live or in_progress now') === '12',
        val(st, 'live or in_progress now'))
      ok('the round ends at the fifth batch (+28 min)',
        /ROUND ENDS BEFORE THIS/.test(
          st.map((r) => String(r.note)).join('|')),
        'no round-end marker')
      const w = val(st, '>>> ESTIMATED WINDOW')
      ok('a width is estimated, and it is about 30 min',
        /about 3[01] min wide/.test(w), w)
      ok('every batch label carries its DATE, not just a time',
        st.filter((r) => String(r.item).startsWith('batch '))
          .every((r) => /^batch \d\d at \d\d [A-Z][a-z]{2} \d\d:\d\dZ \(\d\d [A-Z][a-z]{2} \d\d:\d\d WAT\)$/
            .test(String(r.item))),
        st.filter((r) => String(r.item).startsWith('batch '))
          .map((r) => String(r.item))[0] ?? 'none')
      ok('and it points back at the release-day file',
        /RELEASE_DAY/.test(String(
          st.find((r) => String(r.item).startsWith('>>> ESTIMATED'))?.note)))

      // the one the date fix is for: the next round is TOMORROW
      await c.query(
        `update matches set match_date = now() + interval '20 hours'
          where id = any($1::uuid[])`, [ids.slice(37, 42)])
      const tomo = (await c.query(sql[0])).rows as Row[]
      const w3 = val(tomo, '>>> ESTIMATED WINDOW')
      console.log(`   next round tomorrow: ${w3}`)
      ok('a window that ends tomorrow says so with dates',
        /\d\d [A-Z][a-z]{2} \d\d:\d\d.*\d\d [A-Z][a-z]{2} \d\d:\d\d/.test(w3), w3)

      // the awkward shape: next round too soon after this one
      await c.query(
        `update matches set match_date = now() + interval '60 minutes'
          where id = any($1::uuid[])`, [ids.slice(37, 42)])
      const tight = (await c.query(sql[0])).rows as Row[]
      const w2 = val(tight, '>>> ESTIMATED WINDOW')
      console.log(`   tight: ${w2}`)
      ok('a gap too small to use is named, not guessed at',
        /NONE in this gap/.test(w2), w2)
    } finally {
      await c.query('rollback')
    }

    const after = (await c.query(
      `select count(*)::int as n from matches where status in ('live','in_progress')`)
    ).rows[0] as { n: number }
    ok('the bench has nothing live afterwards', after.n === 0, `${after.n}`)
  } finally {
    await c.end()
  }
  console.log(`\n${pass} passed, ${fail} failed`)
  if (fail) process.exit(1)
}

main().catch((e) => { console.error(e); process.exit(1) })
