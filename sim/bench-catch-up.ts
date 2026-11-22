/**
 * Tactix FM — bring the bench up to the repository
 *
 *   npx --yes tsx sim/bench-catch-up.ts            every migration, in order
 *   npx --yes tsx sim/bench-catch-up.ts --from 033  from one number onwards
 *   npx --yes tsx sim/bench-catch-up.ts --to 109
 *
 * THE BENCH ONLY. The address is checked before a client is built and the
 * cluster is asked which it is before the first statement.
 *
 * WHY. sim/bench-gap.ts found the bench about fifty functions behind: no
 * complete_offer, no make_offer, no respond_offer, no player_state, no
 * set_not_for_sale, no shortlists table at all. Nothing about loans can be
 * tested against a database that cannot sell a player, so the bench is
 * brought forward before 110 is applied to it.
 *
 * ONE TRANSACTION PER FILE, so a migration that fails changes nothing and the
 * run carries on to the next. Every failure is printed and listed again at
 * the end: a file that could not be applied is a fact about the test
 * environment, not something to paper over.
 *
 * This writes to the bench and only the bench. It does not touch production,
 * it is not a release, and it is not the way production is ever brought
 * forward -- production migrations are applied one at a time, by Ola, after
 * review.
 */
import { Client } from 'pg'
import { readFileSync, readdirSync } from 'node:fs'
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

function arg(name: string): string | null {
  const i = process.argv.indexOf(name)
  return i >= 0 ? (process.argv[i + 1] ?? null) : null
}

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)

    const from = Number(arg('--from') ?? '0')
    const to = Number(arg('--to') ?? '999')
    const files = readdirSync('supabase/migrations')
      .filter((f) => f.endsWith('.sql') && !f.includes('ROLLBACK'))
      .sort()
      .filter((f) => {
        const n = Number(f.slice(0, 3))
        return Number.isFinite(n) && n >= from && n <= to
      })

    const failed: { file: string; why: string }[] = []
    let ok = 0
    for (const f of files) {
      const sql = readFileSync(`supabase/migrations/${f}`, 'utf8')
      try {
        await c.query('begin')
        await c.query(sql)
        await c.query('commit')
        ok++
        console.log(`   ok    ${f}`)
      } catch (e) {
        await c.query('rollback').catch(() => {})
        const why = String((e as Error).message ?? e).split('\n')[0]
        failed.push({ file: f, why })
        console.log(`   FAIL  ${f}  -- ${why}`)
      }
    }

    console.log(`\n${ok} applied, ${failed.length} failed`)
    if (failed.length) {
      console.log('\nCOULD NOT BE APPLIED TO THE BENCH')
      for (const x of failed) console.log(`   ${x.file}\n      ${x.why}`)
    }
  } finally {
    await c.end()
  }
}

main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
