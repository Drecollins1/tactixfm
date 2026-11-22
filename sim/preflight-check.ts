/**
 * Tactix FM — is 110_PREFLIGHT.sql one read-only statement that returns
 * everything in one grid?
 *
 *   npx --yes tsx sim/preflight-check.ts
 *
 * Read-only, bench only. It asserts the three properties the file has to
 * have before it is sent to production, because the first version failed
 * the second one and nobody would have noticed until the CSV came back
 * missing the rollback:
 *
 *   A. ONE statement. The Supabase SQL editor shows the LAST result set
 *      only, so a file with eight statements offers eight grids and a
 *      download button for one of them.
 *   B. read-only: no insert, update, delete, create, alter, drop, grant,
 *      revoke or truncate anywhere in it.
 *   C. complete: the ten definitions are in it, whole, with their
 *      signatures, fingerprints, owners and permissions.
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

const SPLICED = ['complete_offer', 'make_offer', 'respond_offer', 'sell_player',
  'buy_player', 'offer_for_star', 'promote_prospect', 'set_not_for_sale',
  'player_state', 'replace_squad']

let pass = 0
let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  if (cond) pass++; else fail++
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
}
const eq = (name: string, got: unknown, want: unknown) =>
  ok(name, String(got) === String(want), `got ${String(got)}, wanted ${String(want)}`)

type Row = Record<string, unknown>

async function main() {
  env()
  const file = 'supabase/migrations/110_PREFLIGHT.sql'
  const sql = readFileSync(file, 'utf8')

  rule('A. ONE STATEMENT, AND IT IS A SELECT')
  /* strip comments, then count statement terminators */
  const bare = sql.split(/\r?\n/).filter((l) => !/^\s*--/.test(l)).join('\n')
  const stmts = bare.split(/;\s*(?:\r?\n|$)/).map((s) => s.trim()).filter(Boolean)
  eq('exactly one statement', stmts.length, 1)
  ok('and it begins with `with` or `select`', /^(with|select)\b/i.test(stmts[0] ?? ''),
    (stmts[0] ?? '').slice(0, 40))

  rule('B. READ-ONLY')
  /**
   * SCAN THE CODE, NOT THE PROSE.
   *
   * The first version of this scan read the file with only whole-line `--`
   * comments removed, and reported `create` and `drop` -- both of which were
   * English, in a block comment and in a string literal respectively ("a
   * whole CREATE OR REPLACE FUNCTION statement", "RESTORE this instead of
   * dropping it"). A read-only check that cannot tell a verb from a word
   * about a verb will cry wolf on every file worth commenting.
   *
   * So block comments and single-quoted literals come out first. What is
   * left is the SQL.
   */
  const code = bare
    .replace(/\/\*[\s\S]*?\*\//g, ' ')   // block comments
    .replace(/--[^\n]*/g, ' ')           // trailing line comments
    .replace(/'(?:[^']|'')*'/g, "''")    // string literals
  const verbs = ['insert into', 'update', 'delete from', 'create', 'alter',
    'drop', 'truncate', 'grant', 'revoke', 'set_config', 'nextval',
    'do ', 'call ', 'copy ']
  for (const v of verbs) {
    const re = new RegExp(`(^|[^a-z_])${v.trim().replace(/ /g, '\\s+')}\\b`, 'i')
    const m = code.match(re)
    ok(`no ${v.trim()}`, m === null, JSON.stringify(m?.[0] ?? ''))
  }
  ok('and what is left really is SQL (pg_get_functiondef survives the strip)',
    /pg_get_functiondef/.test(code))

  rule('C. IT RETURNS EVERYTHING, IN ONE GRID')
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)
    await c.query(`set statement_timeout = '120s'`)
    const r = await c.query(stmts[0])
    const rows = r.rows as Row[]
    say(`   ${rows.length} rows, ${r.fields.length} columns`)
    for (const f of ['seq', 'section', 'item', 'verdict', 'signature', 'owner',
      'security', 'acl', 'chars', 'chars_lf', 'md5_full', 'md5_lf',
      'definition']) {
      ok(`column ${f}`, r.fields.some((x) => x.name === f))
    }

    /* the ten, whole */
    const ten = rows.filter((x) => String(x.section).startsWith('8.'))
    eq('all ten spliced functions are in section 8', ten.length, SPLICED.length)
    const missing = SPLICED.filter((n) => !ten.some((x) => x.item === n))
    ok('and none is missing', missing.length === 0, missing.join(', '))
    for (const t of ten) {
      const def = String(t.definition ?? '')
      const name = String(t.item)
      ok(`${name}: a complete CREATE OR REPLACE, ending in ;`,
        /^CREATE OR REPLACE FUNCTION/i.test(def) && def.trimEnd().endsWith(';')
        && def.includes(name) && def.length > 400,
        `${def.length} chars, starts "${def.slice(0, 32)}"`)
      ok(`${name}: signature, owner, acl and both fingerprints present`,
        String(t.signature ?? '').includes(name)
        && String(t.owner ?? '').length > 0
        && String(t.acl ?? '').length > 0
        && Number(t.chars) > 0 && Number(t.chars_lf) > 0
        && String(t.md5_full ?? '').length === 32
        && String(t.md5_lf ?? '').length === 32,
        JSON.stringify({
          sig: t.signature, owner: t.owner, acl: t.acl,
          chars: t.chars, lf: t.chars_lf,
        }).slice(0, 150))
    }

    /* every section is represented, so a short export is visibly short */
    for (const s of ['1. run', '2. does it already exist', '3. the ten resolve',
      '4. squads at 28 or over', '5. offers 110 would now refuse',
      '6. what is live', '7. for the record', '8. ROLLBACK: the ten spliced',
      '9b. ROLLBACK: names 110 creates that already exist']) {
      const n = rows.filter((x) => x.section === s).length
      ok(`section present: ${s}`, n > 0, `${n} rows`)
    }

    /* and a CSV of it round-trips: the definitions carry newlines */
    const withNewlines = ten.filter((t) => String(t.definition).includes('\n'))
    eq('every captured definition is multi-line (CSV must quote it)',
      withNewlines.length, ten.length)

    rule('WHAT THE EXPORT WILL LOOK LIKE')
    for (const x of rows.filter((y) => Number(y.seq) <= 3).slice(0, 12)) {
      say(`   ${String(x.section).padEnd(26)} ${String(x.item).padEnd(34)}`
        + ` ${String(x.verdict).slice(0, 52)}`)
    }
    say('   ...')
    for (const t of ten) {
      say(`   ${String(t.section).padEnd(26)} ${String(t.item).padEnd(34)}`
        + ` ${t.chars_lf} chars, md5_lf ${String(t.md5_lf).slice(0, 12)}…`)
    }

    say()
    say(`${pass} passed, ${fail} failed`)
    process.exit(fail === 0 ? 0 : 1)
  } finally { await c.end() }
}
main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
