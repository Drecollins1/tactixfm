/**
 * Tactix FM — do the md5s hard-coded in 110_RELEASE_DAY.sql match the
 * capture, and is that file one read-only statement?
 *
 *   npx --yes tsx sim/release-day-check.ts
 *   npx --yes tsx sim/release-day-check.ts --fix   rewrite them from the CSV
 *
 * NO DATABASE unless --run is passed.
 *
 * WHY. 110_RELEASE_DAY.sql carries the ten md5s inline, because its whole
 * job is to answer "have the bodies moved since the capture?" on the day.
 * Three of those ten I typed from memory of an earlier run, which is the
 * precise way a gate stops being a gate: it reads `unchanged` for a body
 * that changed, or cries wolf on one that did not. They are checked against
 * supabase/migrations/110_CAPTURE_PRODUCTION.csv here, and --fix writes them
 * from it.
 */
import { readFileSync, writeFileSync } from 'node:fs'

const CSV = 'supabase/migrations/110_CAPTURE_PRODUCTION.csv'
const DAY = 'supabase/migrations/110_RELEASE_DAY.sql'

let pass = 0
let fail = 0
const say = (s = '') => console.log(s)
const ok = (name: string, cond: boolean, got = '') => {
  if (cond) pass++; else fail++
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0
  while (i < text.length) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 2; continue }
      if (ch === '"') { quoted = false; i++; continue }
      field += ch; i++; continue
    }
    if (ch === '"') { quoted = true; i++; continue }
    if (ch === ',') { row.push(field); field = ''; i++; continue }
    if (ch === '\r') { i++; continue }
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue }
    field += ch; i++
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row) }
  return rows
}

function main() {
  const rows = parseCsv(readFileSync(CSV, 'utf8'))
  const h = rows[0]
  const at = (n: string) => h.indexOf(n)
  const want = new Map<string, string>()
  for (const r of rows.slice(1)) {
    if (r.length !== h.length) continue
    if (!String(r[at('section')]).startsWith('8.')) continue
    want.set(r[at('item')], r[at('md5_lf')])
  }

  say('\nTHE RELEASE-DAY GATE, AGAINST THE CAPTURE')
  say('-----------------------------------------')
  ok('the capture holds ten md5s', want.size === 10, `${want.size}`)

  let day = readFileSync(DAY, 'utf8')
  /* the VALUES list: ('name', 'md5') */
  const re = /\('([a-z_]+)',\s*'([0-9a-f]{32})'\)/g
  const found = new Map<string, string>()
  let m: RegExpExecArray | null
  while ((m = re.exec(day)) !== null) found.set(m[1], m[2])
  ok('the file carries ten md5s', found.size === 10, `${found.size}`)

  let wrong = 0
  for (const [name, w] of want) {
    const got = found.get(name)
    const same = got === w
    if (!same) wrong++
    ok(`${name.padEnd(18)} md5 matches the capture`, same,
      `file has ${got ?? '(absent)'}, capture has ${w}`)
  }

  if (wrong > 0 && process.argv.includes('--fix')) {
    say('')
    say(`   rewriting ${wrong} md5(s) from the capture`)
    for (const [name, w] of want) {
      day = day.replace(
        new RegExp(`\\('${name}',(\\s*)'[0-9a-f]{32}'\\)`),
        `('${name}',$1'${w}')`)
    }
    writeFileSync(DAY, day, 'utf8')
    say(`   ${DAY} rewritten -- re-run this to confirm`)
  }

  say('')
  say('ONE READ-ONLY STATEMENT')
  say('-----------------------')
  const code = day
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''")
  for (const v of ['insert into', 'update', 'delete from', 'create', 'alter',
    'drop', 'truncate', 'grant', 'revoke', 'do ', 'call ']) {
    const r = new RegExp(`(^|[^a-z_])${v.trim().replace(/ /g, '\\s+')}\\b`, 'i')
    ok(`no ${v.trim()}`, !r.test(code), JSON.stringify((code.match(r) ?? [''])[0]))
  }
  const stmts = code.split(';').map((s) => s.trim()).filter(Boolean)
  ok('exactly one statement', stmts.length === 1, `${stmts.length}`)
  ok('and it starts with `with`', /^with\b/i.test(stmts[0] ?? ''),
    (stmts[0] ?? '').slice(0, 24))

  say('')
  say(`${pass} passed, ${fail} failed`)
  process.exit(fail === 0 ? 0 : 1)
}
main()
