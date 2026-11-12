/**
 * Tactix FM — what is on a project NOW, before a release replaces it
 *
 *   npx --yes tsx sim/capture-definitions.ts --expect <project-ref>
 *   npx --yes tsx sim/capture-definitions.ts --expect wsqkmdopnqsipteswngx
 *
 *   the connection comes from CAPTURE_PG, or from TEST_PG when the project
 *   asked for is the bench. Nothing is read from .env.local.
 *
 * WHAT IT IS FOR. Migrations 089 to 096 replace functions that already
 * exist and already have grants. Before any of that is applied to
 * production, the definitions and the permissions that are there NOW have
 * to be captured -- because that capture is the rollback. The repository's
 * own text is NOT the rollback: it is what the repository believes
 * production holds, which is exactly the thing the 11 November 2026 audit
 * found to be untrue of three functions.
 *
 * STRICTLY READ-ONLY, and not by intention alone: the session is put into
 * `default_transaction_read_only`, so a write would be refused by the
 * server. It runs SELECTs against the catalogue and writes files on this
 * machine.
 *
 * WHAT IT PRODUCES, in .release/
 *
 *   <ref>-before.sql    every current definition, verbatim from
 *                       pg_get_functiondef, each followed by the grants
 *                       that are on it now. Running this file puts the
 *                       project back exactly as it was found.
 *   <ref>-before.json   the same, structured, plus the columns and tables
 *                       the release adds and whether they already exist.
 *
 * AND WHAT IT REPORTS. For every function the release replaces, whether
 * the body on the project matches the repository's last definition of it
 * before 089. A difference is not necessarily wrong -- it is something
 * somebody has to look at before it is overwritten.
 */
import { Client } from 'pg'
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { refOfConnection, PRODUCTION_REF, BENCH_REF } from './benchOnly'

const ROOT = path.join(import.meta.dirname ?? __dirname, '..')
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations')
const OUT = path.join(ROOT, '.release')
/** the migrations this release is made of */
const RELEASE_FROM = 89
const RELEASE_TO = 96

const say = (s = '') => console.log(s)

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(name)
  return at > -1 ? process.argv[at + 1] : undefined
}

function readEnvFile(name: string): Record<string, string> {
  const out: Record<string, string> = {}
  let t = ''
  try { t = readFileSync(path.join(ROOT, name), 'utf8') } catch { return out }
  for (const line of t.split(/\r?\n/)) {
    const at = line.indexOf('=')
    if (at < 1 || line.trim().startsWith('#')) continue
    out[line.slice(0, at).trim()] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
  }
  return out
}

/** every migration file, in order, as text with LF endings */
function migrations(): { n: number; name: string; text: string }[] {
  return readdirSync(MIGRATIONS)
    .filter((f) => /^\d{3}_.*\.sql$/.test(f))
    .map((f) => ({
      n: Number(f.slice(0, 3)),
      name: f,
      text: readFileSync(path.join(MIGRATIONS, f), 'utf8').replace(/\r\n/g, '\n'),
    }))
    .sort((a, b) => a.n - b.n)
}

/** the body of a function definition: everything between its dollar quotes */
function bodyOf(text: string, from: number): string | null {
  const tag = /\bas (\$[a-z_]*\$)[ \t]*\n/.exec(text.slice(from))
  if (!tag) return null
  const open = from + tag.index + tag[0].length
  const close = text.indexOf('\n' + tag[1] + ';', open)
  if (close < 0) return null
  return text.slice(open, close)
}

/** names of every function the release creates or replaces */
function releaseFunctions(): Map<string, string[]> {
  const found = new Map<string, string[]>()
  for (const m of migrations()) {
    if (m.n < RELEASE_FROM || m.n > RELEASE_TO) continue
    const re = /create (?:or replace )?function public\.([a-z_]+)\s*\(/g
    let hit: RegExpExecArray | null
    while ((hit = re.exec(m.text)) !== null) {
      const list = found.get(hit[1]) ?? []
      if (!list.includes(m.name)) list.push(m.name)
      found.set(hit[1], list)
    }
  }
  return found
}

/** the repository's LAST definition of a function before the release */
function bodyBeforeRelease(name: string): { file: string; body: string } | null {
  let best: { file: string; body: string } | null = null
  for (const m of migrations()) {
    if (m.n >= RELEASE_FROM) continue
    const re = new RegExp(`create (?:or replace )?function public\\.${name}\\s*\\(`, 'g')
    let hit: RegExpExecArray | null
    while ((hit = re.exec(m.text)) !== null) {
      const body = bodyOf(m.text, hit.index)
      if (body !== null) best = { file: m.name, body }
    }
  }
  return best
}

const flat = (s: string) => s.replace(/\s+/g, ' ').trim()

interface Captured {
  name: string
  identity: string
  definition: string
  body: string
  owner: string
  security: string
  acl: string | null
  grants: { role: string; execute: boolean }[]
}

async function main() {
  const expect = arg('--expect')
  if (!expect) {
    console.error('name the project: --expect <ref>  (production is '
      + `${PRODUCTION_REF}, the bench is ${BENCH_REF})`)
    process.exit(2)
  }
  const env = { ...readEnvFile('.env.test.local'), ...process.env } as Record<string, string>
  const conn = env.CAPTURE_PG ?? (expect === BENCH_REF ? env.TEST_PG : undefined)
  if (!conn) {
    console.error('no connection string: set CAPTURE_PG to the project you named')
    process.exit(2)
  }
  const ref = refOfConnection(conn)
  if (ref !== expect) {
    console.error(`REFUSING: that connection is ${ref ?? 'unreadable'}, not ${expect}.`)
    process.exit(2)
  }

  say(`WHAT IS ON ${ref} NOW   ${new Date().toISOString()}`)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    /* READ-ONLY AT THE SERVER, not merely by intention */
    await c.query('set session characteristics as transaction read only')
    const ro = await c.query('show default_transaction_read_only')
    if (ro.rows[0].default_transaction_read_only !== 'on') {
      throw new Error('could not make this session read-only; stopping')
    }
    say('   the session is read-only at the server')

    const wanted = releaseFunctions()
    say(`   ${wanted.size} function name(s) in migrations `
      + `${String(RELEASE_FROM).padStart(3, '0')} to ${String(RELEASE_TO).padStart(3, '0')}`)

    const captured: Captured[] = []
    const missing: string[] = []
    for (const name of [...wanted.keys()].sort()) {
      const rows = (await c.query(
        `select p.oid::regprocedure::text              as identity,
                pg_get_functiondef(p.oid)              as definition,
                p.prosrc                               as body,
                pg_get_userbyid(p.proowner)            as owner,
                case when p.prosecdef then 'definer' else 'invoker' end as security,
                p.proacl::text                         as acl
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = $1
          order by p.oid`, [name])).rows as Captured[]
      if (rows.length === 0) { missing.push(name); continue }
      for (const r of rows) {
        const who = (await c.query(
          `select r.rolname,
                  has_function_privilege(r.rolname, $1::regprocedure, 'EXECUTE') as execute
             from pg_roles r
            where r.rolname in ('anon','authenticated','service_role','postgres',
                                'authenticator','supabase_admin')
            order by r.rolname`, [r.identity])).rows as { rolname: string; execute: boolean }[]
        const pub = (await c.query(
          `select has_function_privilege('public', $1::regprocedure, 'EXECUTE') as execute`,
          [r.identity])).rows[0] as { execute: boolean }
        captured.push({
          ...r, name,
          grants: [...who.map((g) => ({ role: g.rolname, execute: g.execute })),
            { role: 'PUBLIC', execute: pub.execute }],
        })
      }
    }

    /* the columns and tables the release adds: do any exist already? */
    const cols = (await c.query(
      `select table_name, column_name
         from information_schema.columns
        where table_schema = 'public'
          and (table_name, column_name) in (
            ('players','ban_matches'), ('players','ban_since'), ('players','ban_reason'),
            ('players','bans'), ('players','yellows_season'),
            ('matches','discipline_applied'), ('seasons','discipline_cleared_at'))
        order by 1, 2`)).rows as { table_name: string; column_name: string }[]
    const tables = (await c.query(
      `select to_regclass('public.discipline_activation')::text as t`)).rows[0] as { t: string | null }

    /* ---- the report ------------------------------------------------- */
    say()
    say('FUNCTION                              may execute             vs the repository before 089')
    say('-'.repeat(88))
    const drift: string[] = []
    for (const f of captured) {
      const before = bodyBeforeRelease(f.name)
      let verdict: string
      if (!before) verdict = 'new in this release (no earlier definition in the repo)'
      else if (flat(before.body) === flat(f.body)) verdict = `same as ${before.file}`
      else { verdict = `DIFFERS from ${before.file}`; drift.push(f.identity) }
      /* the roles that matter for a reachable function: postgres and
         supabase_admin can execute everything and say nothing. The full set
         is in the JSON. */
      const exec = f.grants
        .filter((g) => g.execute
          && ['anon', 'authenticated', 'service_role', 'PUBLIC'].includes(g.role))
        .map((g) => g.role).join(',') || 'nobody'
      say(`${f.identity.padEnd(38).slice(0, 38)}${exec.padEnd(24).slice(0, 24)}${verdict}`)
    }
    for (const m of missing) say(`${(m + '(...)').padEnd(38)}${'-'.padEnd(24)}not on this project yet`)

    say()
    say('COLUMNS THE RELEASE ADDS, already present:')
    say(cols.length === 0 ? '   none' : cols.map((r) => `   ${r.table_name}.${r.column_name}`).join('\n'))
    say(`TABLE discipline_activation: ${tables.t ?? 'not there yet'}`)

    /* ---- the rollback material -------------------------------------- */
    mkdirSync(OUT, { recursive: true })
    const head = `-- ${ref} as it was at ${new Date().toISOString()}\n`
      + '--\n'
      + '-- CAPTURED, NOT RECONSTRUCTED. Every definition below was read out of\n'
      + '-- pg_proc on that project, with the grants that were on it. Running\n'
      + '-- this file puts those functions back exactly as they were found.\n'
      + '--\n'
      + '-- It does NOT undo columns, tables or data: see the rollback section\n'
      + '-- of each migration for those.\n\n'
    const body = captured.map((f) => {
      const gr = f.grants.filter((g) => g.execute && g.role !== 'PUBLIC')
        .map((g) => `grant execute on function ${f.identity} to ${g.role};`)
      const pub = f.grants.find((g) => g.role === 'PUBLIC')?.execute
      return `-- ----------------------------------------------------------------\n`
        + `-- ${f.identity}\n`
        + `-- owner ${f.owner} · security ${f.security} · acl ${f.acl ?? '(default)'}\n`
        + `${f.definition};\n\n`
        + `revoke all on function ${f.identity} from public, anon, authenticated;\n`
        + (pub ? `grant execute on function ${f.identity} to public;\n` : '')
        + (gr.length ? gr.join('\n') + '\n' : '')
    }).join('\n')
    const sqlPath = path.join(OUT, `${ref}-before.sql`)
    writeFileSync(sqlPath, head + body)
    const jsonPath = path.join(OUT, `${ref}-before.json`)
    writeFileSync(jsonPath, JSON.stringify({
      ref, at: new Date().toISOString(),
      functions: captured, missing, columnsAlreadyPresent: cols,
      disciplineActivationTable: tables.t,
      driftFromRepositoryBefore089: drift,
    }, null, 1))

    say()
    say(`   [${sqlPath}]`)
    say(`   [${jsonPath}]`)
    say()
    say(drift.length === 0
      ? 'Nothing on this project differs from the repository for what the release replaces.'
      : `LOOK AT THESE BEFORE APPLYING: ${drift.join(', ')}`)
  } finally {
    await c.end()
  }
}

main().catch((e: unknown) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})
