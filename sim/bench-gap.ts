/**
 * Tactix FM — how far behind the bench is
 *
 *   npx --yes tsx sim/bench-gap.ts
 *
 * THE BENCH ONLY, and read-only: it asks for the migration ledger, then
 * fingerprints every function the repository defines against what is
 * installed, so the gap is a list of migrations rather than a feeling.
 */
import { Client } from 'pg'
import { readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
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

const md5 = (s: string) => createHash('md5').update(s).digest('hex')

/** every dollar-quoted function body in every migration, newest definition wins */
function repoBodies() {
  const dir = 'supabase/migrations'
  const out = new Map<string, { file: string; body: string }[]>()
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    const t = readFileSync(`${dir}/${f}`, 'utf8').replace(/\r/g, '')
    const head = /create\s+or\s+replace\s+function\s+(?:public\.)?([a-z_]+)\s*\(/gi
    let m: RegExpExecArray | null
    while ((m = head.exec(t)) !== null) {
      const dq = /\$([a-z_]*)\$/gi
      dq.lastIndex = m.index
      const q = dq.exec(t)
      if (!q) continue
      const a = q.index + q[0].length
      const b = t.indexOf(q[0], a)
      if (b < 0) continue
      const list = out.get(m[1].toLowerCase()) ?? []
      list.push({ file: f, body: t.slice(a, b) })
      out.set(m[1].toLowerCase(), list)
    }
  }
  return out
}

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)

    console.log('\nTHE LEDGER')
    try {
      const r = await c.query(
        `select version from supabase_migrations.schema_migrations order by version`)
      const v = (r.rows as { version: string }[]).map((x) => x.version)
      console.log(`   ${v.length} rows; last: ${v.slice(-5).join(', ')}`)
    } catch (e) {
      console.log(`   no readable ledger (${(e as Error).message.split('\n')[0]})`)
    }

    const repo = repoBodies()
    const r = await c.query(
      `select p.proname as name,
              length(replace(p.prosrc, chr(13), '')) as len,
              md5(replace(p.prosrc, chr(13), '')) as fp
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.prokind = 'f'`)
    const live = new Map<string, { len: number; fp: string }[]>()
    for (const row of r.rows as { name: string; len: number; fp: string }[]) {
      const l = live.get(row.name) ?? []
      l.push({ len: row.len, fp: row.fp })
      live.set(row.name, l)
    }

    const missing: string[] = []
    const stale: string[] = []
    const current: string[] = []
    for (const [name, defs] of repo) {
      const newest = defs[defs.length - 1]
      const got = live.get(name)
      if (!got) { missing.push(`${name} (newest in ${newest.file})`); continue }
      if (got.some((g) => g.fp === md5(newest.body))) { current.push(name); continue }
      const at = defs.find((d) => got.some((g) => g.fp === md5(d.body)))
      stale.push(`${name.padEnd(28)} bench matches ${at ? at.file : 'NOTHING in the repo'}, newest is ${newest.file}`)
    }

    console.log(`\nFUNCTIONS: ${current.length} current, ${stale.length} stale, ${missing.length} absent`)
    console.log('\nABSENT FROM THE BENCH')
    for (const x of missing.sort()) console.log(`   ${x}`)
    console.log('\nSTALE ON THE BENCH')
    for (const x of stale.sort()) console.log(`   ${x}`)

    console.log('\nTABLES THE REPO EXPECTS')
    for (const t of ['loans', 'offers', 'transfers', 'shortlists', 'notifications',
                     'free_signings', 'market_log', 'rollover_plan', 'seasons',
                     'league_clubs', 'managers', 'clubs', 'players', 'matches']) {
      const q = await c.query(
        `select count(*)::int n from information_schema.tables
          where table_schema='public' and table_name=$1`, [t])
      const has = (q.rows[0] as { n: number }).n > 0
      let rows = ''
      if (has) {
        const k = await c.query(`select count(*)::int n from public.${t}`)
        rows = `${(k.rows[0] as { n: number }).n} rows`
      }
      console.log(`   ${t.padEnd(16)} ${has ? 'yes  ' + rows : 'MISSING'}`)
    }

    console.log('\nCOLUMNS 110 NEEDS')
    for (const col of ['owner_club_id', 'loan_until', 'not_for_sale', 'from_academy',
                       'academy_club_id', 'senior_apps_total', 'academy_promoted_season_id']) {
      const q = await c.query(
        `select count(*)::int n from information_schema.columns
          where table_schema='public' and table_name='players' and column_name=$1`, [col])
      console.log(`   players.${col.padEnd(28)} ${(q.rows[0] as { n: number }).n > 0 ? 'yes' : 'MISSING'}`)
    }
  } finally {
    await c.end()
  }
}

main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
