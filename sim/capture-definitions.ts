/**
 * Tactix FM — what is on a project NOW, before a release replaces it
 *
 * THREE WAYS IN, because the capture matters more than how it is taken:
 *
 *   npx --yes tsx sim/capture-definitions.ts --print-sql
 *       writes .release/capture.sql -- one read-only query, one cell of
 *       JSON -- for the Supabase SQL editor. No connection needed.
 *
 *   npx --yes tsx sim/capture-definitions.ts --from .release/production.json --expect <ref>
 *       reads that query's answer, saved to a file, and does the rest.
 *
 *   CAPTURE_PG='<connection string>' npx --yes tsx sim/capture-definitions.ts --expect <ref>
 *       straight at the database, in a session the SERVER holds read-only.
 *
 * WHAT IT IS FOR. Migrations 089 to 098 replace functions that already
 * exist and already have grants. Before any of that is applied to
 * production, the definitions and permissions that are there NOW have to
 * be captured -- because that capture is the rollback. The repository's own
 * text is NOT the rollback: it is what the repository believes production
 * holds, which is exactly the thing the 11 November 2026 audit found to be
 * untrue of three functions.
 *
 * WHAT IT PRODUCES, in .release/
 *
 *   <ref>-before.sql    every current definition, verbatim, each followed
 *                       by the grants that are on it now. Running that file
 *                       puts those functions back exactly as they were.
 *   <ref>-before.json   the same, structured.
 *
 * AND WHAT IT REPORTS. For every function the release replaces, whether
 * the body on the project matches the repository's last definition of it
 * before 089. A difference is not necessarily wrong -- it is something
 * somebody has to look at before it is overwritten.
 *
 * It never writes to the database. On the direct path the session is put
 * into `default_transaction_read_only` and the run stops if the server
 * will not agree to it.
 */
import { Client } from 'pg'
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs'
import path from 'node:path'
import { refOfConnection, PRODUCTION_REF, BENCH_REF, MARKER } from './benchOnly'

const ROOT = path.join(import.meta.dirname ?? __dirname, '..')
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations')
const OUT = path.join(ROOT, '.release')
const say = (s = '') => console.log(s)

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(name)
  return at > -1 ? process.argv[at + 1] : undefined
}

/**
 * WHICH RELEASE THIS CAPTURE IS FOR.
 *
 * The defaults are the cards-and-suspensions release (089 to 098), so every
 * invocation written before these flags existed behaves exactly as it did.
 * A later release names its own range, the functions it depends on but does
 * not create, the columns it cares about, and a LABEL -- which is what keeps
 * it from writing over another release's capture. A capture is the only exact
 * record of what a project held before it was replaced, so overwriting one is
 * not a thing to leave to a default.
 *
 *   --release-from 100 --release-to 100
 *   --also-functions took_part
 *   --columns players.goals,players.assists,players.clean_sheets
 *   --label apply-match-fatigue
 */
const RELEASE_FROM = Number(arg('--release-from') ?? 89)
const RELEASE_TO = Number(arg('--release-to') ?? 98)
if (!Number.isInteger(RELEASE_FROM) || !Number.isInteger(RELEASE_TO)
  || RELEASE_FROM > RELEASE_TO) {
  console.error('--release-from and --release-to want whole migration numbers'
    + ` with from <= to; got ${arg('--release-from')} and ${arg('--release-to')}`)
  process.exit(2)
}
/** functions the release reads but does not create: captured, or their absence is */
const ALSO_FUNCTIONS = (arg('--also-functions') ?? '')
  .split(',').map((s) => s.trim()).filter(Boolean)
/** `table.column` pairs to report on; the cards release's list by default */
const COLUMNS: [string, string][] = (arg('--columns')
  ?? 'players.ban_matches,players.ban_since,players.ban_reason,players.bans,'
   + 'players.yellows_season,matches.discipline_applied,'
   + 'seasons.discipline_cleared_at')
  .split(',').map((s) => s.trim()).filter(Boolean)
  .map((pair) => {
    const [t, c] = pair.split('.')
    if (!t || !c || !/^[a-z_]+$/.test(t) || !/^[a-z_]+$/.test(c)) {
      console.error(`--columns wants table.column pairs; "${pair}" is not one`)
      process.exit(2)
    }
    return [t, c] as [string, string]
  })
/** goes into the output filenames, so two releases cannot overwrite each other */
const LABEL = (() => {
  const l = arg('--label')
  if (l === undefined) return ''
  if (!/^[a-z0-9][a-z0-9-]*$/.test(l)) {
    console.error(`--label wants lower-case letters, digits and dashes; got "${l}"`)
    process.exit(2)
  }
  return l
})()
const outName = (ref: string, ext: string) =>
  path.join(OUT, `${ref}${LABEL ? `-${LABEL}` : ''}-before.${ext}`)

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

/**
 * Names of every function the release creates or replaces, plus any named
 * with --also-functions: ones it depends on but does not write, where the
 * answer "it is not on this project" is as much a part of the capture as a
 * definition would be.
 */
function releaseFunctions(): string[] {
  const found = new Set<string>(ALSO_FUNCTIONS)
  for (const m of migrations()) {
    if (m.n < RELEASE_FROM || m.n > RELEASE_TO) continue
    const re = /create (?:or replace )?function public\.([a-z_]+)\s*\(/g
    let hit: RegExpExecArray | null
    while ((hit = re.exec(m.text)) !== null) found.add(hit[1])
  }
  return [...found].sort()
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

interface Grants {
  anon: boolean | null
  authenticated: boolean | null
  service_role: boolean | null
  public: boolean | null
}
interface Fn {
  name: string
  identity: string
  definition: string
  body: string
  owner: string
  security: string
  config: string[] | null
  acl: string | null
  grants: Grants
}
interface Capture {
  capturedAt: string
  database: string
  benchMarker: string | null
  functions: Fn[]
  columns?: { table_name: string; column_name: string }[]
  disciplineActivationTable?: string | null
  /** later captures ask about their own columns, under their own name */
  academyColumns?: { column_name: string; data_type: string }[]
  playersTable?: { rlsEnabled: boolean; rlsForced: boolean; owner: string }
  playersPolicies?: {
    name: string
    command: string
    kind: string
    roles: string
    using: string | null
    withCheck: string | null
  }[]
  playersGrants?: { grantee: string; privilege: string }[]
}

/* ===================================================================== *
 *  THE QUERY, generated from the migrations so it cannot go stale
 * =================================================================== */
function captureSql(): string {
  const names = releaseFunctions().map((n) => `'${n}'`).join(', ')
  const pairs = COLUMNS.map(([t, c]) => `('${t}','${c}')`).join(', ')
  return `-- Tactix FM: what is on this project now, for the release made of
-- migrations ${String(RELEASE_FROM).padStart(3, '0')} to ${String(RELEASE_TO).padStart(3, '0')}${LABEL ? ` (${LABEL})` : ''}.
--
-- READ-ONLY. It reads the catalogue and nothing else: no game row is
-- touched, and nothing is written.
--
-- WHY IT COMES OUT AS BASE64 IN NUMBERED PIECES. The answer is a JSON
-- document of a few hundred kilobytes, and the SQL editor will not hand
-- that over intact: copying the cell gives its abbreviated preview, and
-- Download CSV splits the value on its own commas, drops the JSON's
-- line-ending commas and cuts long values in half at about 32,767
-- characters. Base64 has no commas, no quotes and no newlines in it, so
-- there is nothing in it for a CSV exporter to break, and the pieces are
-- numbered so they can be put back in order and checked.
--
-- Run it, download the result as CSV, and give the file to
-- sim/capture-definitions.ts --from <file>.

with doc as (
  select jsonb_pretty(jsonb_build_object(
  'capturedAt', now(),
  'database',   current_database(),
  -- the bench carries this marker and production does not: it is how the
  -- comparison knows which project it is looking at
  'benchMarker', to_regclass('public.${MARKER}')::text,
  'functions', coalesce((
    select jsonb_agg(jsonb_build_object(
             'name',       p.proname,
             'identity',   p.oid::regprocedure::text,
             'definition', pg_get_functiondef(p.oid),
             'body',       p.prosrc,
             'owner',      pg_get_userbyid(p.proowner),
             'security',   case when p.prosecdef then 'definer' else 'invoker' end,
             'config',     to_jsonb(p.proconfig),
             'acl',        p.proacl::text,
             'grants', jsonb_build_object(
               'anon',          case when to_regrole('anon') is null then null
                                     else has_function_privilege('anon', p.oid, 'EXECUTE') end,
               'authenticated', case when to_regrole('authenticated') is null then null
                                     else has_function_privilege('authenticated', p.oid, 'EXECUTE') end,
               'service_role',  case when to_regrole('service_role') is null then null
                                     else has_function_privilege('service_role', p.oid, 'EXECUTE') end,
               'public',        has_function_privilege('public', p.oid, 'EXECUTE')))
           order by p.proname, p.oid)
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in (${names})), '[]'::jsonb),
  'columns', coalesce((
    select jsonb_agg(jsonb_build_object(
             'table_name', table_name, 'column_name', column_name)
           order by table_name, column_name)
      from information_schema.columns
     where table_schema = 'public'
       and (table_name, column_name) in (${pairs})), '[]'::jsonb),
  'disciplineActivationTable', to_regclass('public.discipline_activation')::text
))::text as t),
b64 as (
  -- encode() breaks its output into 76-character lines; they go here
  select replace(encode(convert_to(t, 'UTF8'), 'base64'), chr(10), '') as e from doc)
select n                              as part,
       substr(e, 1 + (n - 1) * 4000, 4000) as chunk
  from b64,
       generate_series(1, ceil(length(e)::numeric / 4000)::int) as n
 order by n;
`
}

/* ===================================================================== *
 *  READING THE ANSWER BACK, however the editor handed it over
 * =================================================================== */

/**
 * The capture, from whatever the SQL editor produced.
 *
 *   {...}                      the cell's own text, copied
 *   [{"capture": "{...}"}]     the row, exported as JSON
 *   capture\n"{...}"           the row, downloaded as CSV
 *
 * All three are the same document with different wrapping, and guessing
 * which one it is costs nothing next to asking somebody to do the export
 * again a different way.
 */
/**
 * The numbered base64 pieces, put back together.
 *
 * Accepts them as rows of `part,chunk` (a CSV download), as a JSON array
 * of {part, chunk}, or as nothing but the base64 itself spread over
 * lines. Base64 contains no comma, quote or newline, so whatever the
 * exporter did to the layout, the payload is recoverable: everything
 * outside the alphabet is dropped, and the result either decodes to the
 * document or it does not.
 */
function fromPieces(text: string): Capture | null {
  let pieces: { part: number; chunk: string }[] = []

  if (text.startsWith('[')) {
    const rows = JSON.parse(text) as { part?: number; chunk?: string }[]
    if (!rows.every((r) => typeof r.chunk === 'string')) return null
    pieces = rows.map((r, i) => ({ part: Number(r.part ?? i + 1), chunk: r.chunk! }))
  } else {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    if (lines.length === 0) return null
    const body = /^"?part"?\s*,\s*"?chunk"?/i.test(lines[0]) ? lines.slice(1) : lines
    for (const line of body) {
      const m = /^"?(\d+)"?\s*,\s*"?([A-Za-z0-9+/=]+)"?\s*,*$/.exec(line)
      if (!m) return null
      pieces.push({ part: Number(m[1]), chunk: m[2] })
    }
  }
  if (pieces.length === 0) return null

  pieces.sort((a, b) => a.part - b.part)
  for (let i = 0; i < pieces.length; i++) {
    if (pieces[i].part !== i + 1) {
      throw new Error(`the pieces are not 1..${pieces.length}: piece ${i + 1}`
        + ` is numbered ${pieces[i].part}. One of them is missing.`)
    }
  }
  const json = Buffer.from(pieces.map((p) => p.chunk).join(''), 'base64').toString('utf8')
  const doc = JSON.parse(json) as Capture
  say(`   ${pieces.length} piece(s), ${json.length} characters of JSON`)
  return doc
}

/**
 * `pieced` travels with the document because it is what says whether its
 * completeness was PROVEN (the numbered base64 pieces: 1..n with none
 * missing, decoded, parsed) or merely looks plausible (a copy of the grid,
 * which can be abbreviated and still be valid JSON).
 */
function parseCapture(raw: string): { cap: Capture; pieced: boolean } {
  const text = raw.replace(/^﻿/, '').trim()

  /* the numbered base64 pieces the capture query returns */
  if (/^"?part"?\s*,/i.test(text) || /^"?\d+"?\s*,\s*"?[A-Za-z0-9+/=]{40}/.test(text)) {
    const doc = fromPieces(text)
    if (doc) return { cap: doc, pieced: true }
  }

  if (text.startsWith('{')) return { cap: JSON.parse(text) as Capture, pieced: false }

  if (text.startsWith('[')) {
    const doc = fromPieces(text)
    if (doc) return { cap: doc, pieced: true }
    const rows = JSON.parse(text) as { capture?: string }[]
    const one = rows[0]?.capture
    if (typeof one !== 'string') {
      throw new Error('that looks like an exported row, but there is no'
        + ' "capture" or "chunk" column in it')
    }
    return { cap: JSON.parse(one) as Capture, pieced: false }
  }

  /* CSV: a header line, then one quoted field, with "" for a quote */
  const nl = text.indexOf('\n')
  const header = (nl < 0 ? text : text.slice(0, nl)).trim()
  if (!/^"?capture"?$/i.test(header)) {
    throw new Error(`cannot tell what that file is: it begins "${text.slice(0, 40)}"`)
  }
  let body = text.slice(nl + 1).trim()
  if (body.startsWith('"')) body = body.slice(1, body.replace(/\s+$/, '').length - 1)
  return { cap: JSON.parse(body.replace(/""/g, '"')) as Capture, pieced: false }
}

/**
 * A GRID'S PREVIEW IS NOT A CAPTURE, and this is the check that says so.
 *
 * The Supabase editor shows a long cell abbreviated: an ellipsis in the
 * middle of a function body, whole functions missing, whole keys missing
 * -- and still valid JSON, which is what makes it dangerous. Compared
 * against the repository, a shortened body reads as DIFFERS, and a
 * missing function reads as "not on this project yet". Both are wrong,
 * and both are the kind of wrong that gets acted on.
 *
 * `pieced` says the document arrived as the numbered base64 pieces this
 * tool's own query returns. That path already PROVES completeness: the
 * pieces must be 1..n with none missing, base64 either decodes or it does
 * not, and the result either parses as JSON or it does not. So the one
 * heuristic below that guesses at truncation from how MANY functions came
 * back is skipped for it -- it is there for the copy-the-grid path, and on
 * a release with few functions it fires on a complete answer. It did: the
 * 100 capture names three functions and production legitimately holds two
 * of them, which that rule read as a truncated answer.
 */
function complainIfIncomplete(cap: Capture, pieced: boolean): void {
  const problems: string[] = []
  const fns = cap.functions ?? []
  if (fns.length === 0) problems.push('it lists no functions at all')

  const keys: (keyof Fn)[] = ['name', 'identity', 'definition', 'body', 'owner',
    'security', 'grants']
  for (const f of fns) {
    const missing = keys.filter((k) => f[k] === undefined || f[k] === null)
    if (missing.length > 0) {
      problems.push(`a function entry is missing ${missing.join(', ')}`)
      break
    }
  }
  const elided = fns.find((f) =>
    (f.body ?? '').includes('…') || (f.definition ?? '').includes('…'))
  if (elided) {
    problems.push(`${elided.name ?? 'a function'}'s text contains an ellipsis,`
      + ' so it was abbreviated for display')
  }
  /**
   * The count heuristic, for the copy-the-grid path only. Every one of them
   * missing is a project before the release; most of them missing, with some
   * there, is a truncated answer.
   *
   * Functions named with --also-functions are left out of it: the release does
   * not create them and "it is not there" is a legitimate answer about them,
   * not a sign of a short read.
   */
  if (!pieced) {
    const wanted = releaseFunctions().filter((n) => !ALSO_FUNCTIONS.includes(n))
    const present = new Set(fns.map((f) => f.name))
    const absent = wanted.filter((n) => !present.has(n))
    if (absent.length > 0 && absent.length < wanted.length - 1 && fns.length < 4) {
      problems.push(`only ${fns.length} of the ${wanted.length} function names`
        + ' came back, which is too few to be the whole answer')
    }
  }

  if (problems.length === 0) return
  console.error('REFUSING: that file is the editor\'s PREVIEW of the cell, not'
    + ' the cell.')
  for (const p of problems) console.error(`   - ${p}`)
  console.error('\nTake it again with the editor\'s own export rather than a'
    + ' copy of the grid:')
  console.error('   Results pane -> Export (or the download arrow) -> Download CSV')
  console.error('   or              Export -> Copy as JSON, pasted into a file')
  console.error('\nEither is accepted here; a CSV of one row and one column is'
    + ' read as it comes.')
  process.exit(2)
}

/* ===================================================================== *
 *  THE REPORT AND THE ROLLBACK FILE, the same whichever way it was taken
 * =================================================================== */
function emit(cap: Capture, ref: string): number {
  const wanted = releaseFunctions()
  const present = new Set(cap.functions.map((f) => f.name))
  const missing = wanted.filter((n) => !present.has(n))

  const since = String(RELEASE_FROM).padStart(3, '0')
  say()
  say('FUNCTION                              may execute             '
    + `vs the repository before ${since}`)
  say('-'.repeat(88))
  const drift: string[] = []
  for (const f of cap.functions) {
    const before = bodyBeforeRelease(f.name)
    let verdict: string
    if (!before) verdict = 'new in this release (no earlier definition in the repo)'
    else if (flat(before.body) === flat(f.body)) verdict = `same as ${before.file}`
    else { verdict = `DIFFERS from ${before.file}`; drift.push(f.identity) }
    const roles = (['anon', 'authenticated', 'service_role'] as const).filter((r) => f.grants[r])
    const exec = [...roles, ...(f.grants.public ? ['PUBLIC'] : [])].join(',') || 'nobody'
    say(`${f.identity.padEnd(38).slice(0, 38)}${exec.padEnd(24).slice(0, 24)}${verdict}`)
  }
  for (const m of missing) {
    say(`${(m + '(...)').padEnd(38)}${'-'.padEnd(24)}not on this project yet`)
  }

  say()
  say('COLUMNS THIS RELEASE ASKED ABOUT, already present:')
  const cols = cap.columns ?? []
  const academy = cap.academyColumns ?? []
  if (cap.columns === undefined && cap.academyColumns === undefined) {
    say('   (this capture asked about none)')
  } else if (cols.length === 0 && academy.length === 0) {
    say('   none of them')
  } else {
    for (const r of cols) say(`   ${r.table_name}.${r.column_name}`)
    for (const r of academy) say(`   players.${r.column_name}  ${r.data_type}`)
  }
  if (cap.disciplineActivationTable !== undefined) {
    say('TABLE discipline_activation (the cards release\'s, always reported):'
      + ` ${cap.disciplineActivationTable ?? 'not there'}`)
  }

  /**
   * ROW LEVEL SECURITY, when the capture asked about it. A release that adds
   * a POLICY needs the same thing a release that replaces a function needs:
   * what was there before, so the rollback is "put that back" and not "guess".
   */
  if (cap.playersTable) {
    say()
    say(`TABLE players: rls ${cap.playersTable.rlsEnabled ? 'ENABLED' : 'disabled'}`
      + `, ${cap.playersTable.rlsForced ? 'FORCED' : 'not forced'}`
      + `, owner ${cap.playersTable.owner}`)
    for (const pol of cap.playersPolicies ?? []) {
      say(`   policy "${pol.name}"  ${pol.kind.toUpperCase()} ${pol.command} to ${pol.roles}`
        + `  using (${pol.using})${pol.withCheck ? `  with check (${pol.withCheck})` : ''}`)
    }
    if ((cap.playersPolicies ?? []).length === 0) say('   no policies')
    const byRole = new Map<string, string[]>()
    for (const g of cap.playersGrants ?? []) {
      byRole.set(g.grantee, [...(byRole.get(g.grantee) ?? []), g.privilege])
    }
    for (const [role, privs] of [...byRole].sort()) {
      say(`   grant  ${role.padEnd(14)} ${privs.sort().join(' ')}`)
    }
  }

  mkdirSync(OUT, { recursive: true })
  const head = `-- ${ref} as it was at ${cap.capturedAt}\n`
    + '--\n'
    + '-- CAPTURED, NOT RECONSTRUCTED. Every definition below was read out of\n'
    + '-- pg_proc on that project, with the grants that were on it. Running\n'
    + '-- this file puts those functions back exactly as they were found.\n'
    + '--\n'
    + '-- It does NOT undo columns, tables or data: see the rollback section\n'
    + '-- of each migration for those.\n\n'
  const body = cap.functions.map((f) => {
    const roles = (['anon', 'authenticated', 'service_role'] as const).filter((r) => f.grants[r])
    return '-- ----------------------------------------------------------------\n'
      + `-- ${f.identity}\n`
      + `-- owner ${f.owner} · security ${f.security} · acl ${f.acl ?? '(default)'}\n`
      + `${f.definition};\n\n`
      + `revoke all on function ${f.identity} from public, anon, authenticated;\n`
      + (f.grants.public ? `grant execute on function ${f.identity} to public;\n` : '')
      + roles.map((r) => `grant execute on function ${f.identity} to ${r};\n`).join('')
  }).join('\n')

  const sqlPath = outName(ref, 'sql')
  const jsonPath = outName(ref, 'json')
  /**
   * A CAPTURE IS NEVER OVERWRITTEN. It is the only exact record of what the
   * project held before the release, and the pre-089 one was lost once
   * already by a second run writing over it. A later release passes --label.
   */
  for (const p of [sqlPath, jsonPath]) {
    if (existsSync(p)) {
      console.error(`REFUSING: ${p} already exists, and a capture is the only`)
      console.error('exact record of what was there before. Pass --label <name>')
      console.error('to write this release\'s capture beside it, or move the old')
      console.error('one out of the way deliberately.')
      process.exit(2)
    }
  }
  writeFileSync(sqlPath, head + body)
  writeFileSync(jsonPath, JSON.stringify(
    { ref, label: LABEL || null, releaseFrom: RELEASE_FROM, releaseTo: RELEASE_TO,
      ...cap, [`driftFromRepositoryBefore${String(RELEASE_FROM).padStart(3, '0')}`]: drift },
    null, 1))
  say()
  say(`   [${sqlPath}]`)
  say(`   [${jsonPath}]`)
  say()
  say(drift.length === 0
    ? 'Nothing on this project differs from the repository for what the release replaces.'
    : `LOOK AT THESE BEFORE APPLYING: ${drift.join(', ')}`)
  return drift.length
}

/* ===================================================================== *
 *  the direct path
 * =================================================================== */
async function fromDatabase(conn: string): Promise<Capture> {
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await c.query('set session characteristics as transaction read only')
    const ro = await c.query('show default_transaction_read_only')
    if (ro.rows[0].default_transaction_read_only !== 'on') {
      throw new Error('could not make this session read-only; stopping')
    }
    say('   the session is read-only at the server')
    /* the same query the SQL editor is given, so there is one of them */
    const sql = captureSql().split('\n').filter((l) => !l.startsWith('--')).join('\n')
    const out = await c.query(sql)
    const rows = out.rows as { part: number; chunk: string }[]
    const doc = fromPieces(rows.map((r) => `${r.part},${r.chunk}`).join('\n'))
    if (!doc) throw new Error('the capture query did not come back in pieces')
    return doc
  } finally {
    await c.end()
  }
}

async function main() {
  if (process.argv.includes('--print-sql')) {
    mkdirSync(OUT, { recursive: true })
    const where = path.join(OUT, LABEL ? `capture-${LABEL}.sql` : 'capture.sql')
    writeFileSync(where, captureSql())
    say(captureSql())
    say(`   [${where}]`)
    return
  }

  const expect = arg('--expect')
  if (!expect) {
    console.error('name the project: --expect <ref>  (production is '
      + `${PRODUCTION_REF}, the bench is ${BENCH_REF})`)
    process.exit(2)
  }

  const file = arg('--from')
  let cap: Capture
  if (file) {
    say(`WHAT WAS ON ${expect}, from ${file}`)
    const raw = readFileSync(path.isAbsolute(file) ? file : path.join(ROOT, file), 'utf8')
    const parsed = parseCapture(raw)
    cap = parsed.cap
    complainIfIncomplete(cap, parsed.pieced)
    /**
     * THE PROJECT HAS TO BE THE ONE THAT WAS ASKED FOR. The answer carries
     * no project ref -- a Postgres database does not know its own -- so the
     * bench marker is the check that can be made: it is on the bench and
     * on no other project.
     */
    const isBench = cap.benchMarker !== null && cap.benchMarker !== undefined
    if (isBench && expect !== BENCH_REF) {
      console.error(`REFUSING: that capture carries the bench marker (${MARKER}),`
        + ` so it is the bench and not ${expect}.`)
      process.exit(2)
    }
    if (!isBench && expect === BENCH_REF) {
      console.error('REFUSING: that capture has no bench marker, so it is not the bench.')
      process.exit(2)
    }
    say(`   captured at ${cap.capturedAt} · ${cap.functions.length} function(s)`
      + ` · bench marker ${cap.benchMarker ?? 'absent'}`)
  } else {
    /* CAPTURE_PG may be in the shell, or in .env.capture.local, which is
       gitignored and exists only on the machine taking the capture. It is
       never in this worktree's own env files. */
    const env = {
      ...readEnvFile('.env.test.local'),
      ...readEnvFile('.env.capture.local'),
      ...process.env,
    } as Record<string, string>
    const conn = env.CAPTURE_PG ?? (expect === BENCH_REF ? env.TEST_PG : undefined)
    if (!conn) {
      console.error('no connection string for that project. Either set CAPTURE_PG,'
        + ' or take the capture in the SQL editor:'
        + '\n  npx --yes tsx sim/capture-definitions.ts --print-sql'
        + '\n  npx --yes tsx sim/capture-definitions.ts --from .release/production.json'
        + ` --expect ${expect}`)
      process.exit(2)
    }
    const ref = refOfConnection(conn)
    if (ref !== expect) {
      console.error(`REFUSING: that connection is ${ref ?? 'unreadable'}, not ${expect}.`)
      process.exit(2)
    }
    say(`WHAT IS ON ${ref} NOW   ${new Date().toISOString()}`)
    cap = await fromDatabase(conn)
  }

  say(`   ${releaseFunctions().length} function name(s) in migrations `
    + `${String(RELEASE_FROM).padStart(3, '0')} to ${String(RELEASE_TO).padStart(3, '0')}`)
  emit(cap, expect)
}

main().catch((e: unknown) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})
