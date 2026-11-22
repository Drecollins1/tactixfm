/**
 * Tactix FM — read the production capture, check it against itself, and
 * against the baseline the bench was tested on.
 *
 *   npx --yes tsx sim/capture-verify.ts
 *   npx --yes tsx sim/capture-verify.ts --write   also writes the rollback
 *
 * NO DATABASE. Pure file work, so it can be re-run and argued with.
 *
 * WHAT IT CHECKS, AND WHY EACH ONE
 *
 *   1. the CSV parses, and the ten are all there. A capture missing one is
 *      a rollback missing one.
 *   2. every `definition` is a complete CREATE OR REPLACE ... ending in `;`,
 *      with a balanced dollar-quote. A truncated body is the failure mode of
 *      a CSV export, and it would paste as a syntax error at the worst
 *      moment.
 *   3. THE FINGERPRINTS, RECOMPUTED HERE. The capture carries `chars_lf` and
 *      `md5_lf` of prosrc; this pulls prosrc back out of the definition and
 *      works them out again. Ola says they were independently verified, and
 *      that is worth having twice rather than once -- the point of a
 *      fingerprint is that anyone can check it.
 *   4. AGAINST THE TESTED BASELINE. .110-bench/before.sql holds the bodies
 *      the bench was carrying before 110 was ever applied to it, and on 19
 *      November nine of them were measured byte-identical to production.
 *      This says, for each of the ten, whether the capture matches that --
 *      and respond_offer is the one that was never part of that comparison,
 *      so it is the one this closes.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const CSV = 'supabase/migrations/110_CAPTURE_PRODUCTION.csv'
const BASELINE = '.110-bench/before.sql'
const OUT = 'supabase/migrations/110_ROLLBACK_PRODUCTION.sql'

const SPLICED = ['buy_player', 'complete_offer', 'make_offer', 'offer_for_star',
  'player_state', 'promote_prospect', 'replace_squad', 'respond_offer',
  'sell_player', 'set_not_for_sale']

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

const md5 = (s: string) => createHash('md5').update(s, 'utf8').digest('hex')

/** RFC 4180 enough: quoted fields, "" escapes, embedded newlines */
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let i = 0
  /* a BOM would otherwise become part of the first header name */
  if (text.charCodeAt(0) === 0xfeff) i = 1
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

/**
 * The body between the outermost dollar-quote tags of a functiondef. That is
 * `prosrc`, which is what the capture's chars/md5 columns are of -- the
 * definition wraps it in CREATE OR REPLACE and the tag.
 */
function prosrcOf(def: string): string | null {
  const open = /AS (\$[A-Za-z_]*\$)/.exec(def)
  if (!open) return null
  const tag = open[1]
  const start = def.indexOf(tag) + tag.length
  const close = def.lastIndexOf(tag)
  if (close <= start) return null
  return def.slice(start, close)
}

/** the bodies .110-bench/before.sql recorded, keyed by function name */
function baselineBodies(): Map<string, string> {
  const out = new Map<string, string>()
  let text = ''
  try { text = readFileSync(BASELINE, 'utf8') } catch { return out }
  /* each entry is a complete CREATE OR REPLACE FUNCTION ... $function$ ... */
  const re = /CREATE OR REPLACE FUNCTION public\.([a-z_]+)\(/g
  let m: RegExpExecArray | null
  const marks: { name: string; at: number }[] = []
  while ((m = re.exec(text)) !== null) marks.push({ name: m[1], at: m.index })
  for (const [i, mk] of marks.entries()) {
    const end = i + 1 < marks.length ? marks[i + 1].at : text.length
    const chunk = text.slice(mk.at, end)
    const body = prosrcOf(chunk)
    if (body !== null && !out.has(mk.name)) out.set(mk.name, body)
  }
  return out
}

function main() {
  const rows = parseCsv(readFileSync(CSV, 'utf8'))
  const head = rows[0]
  const idx = (n: string) => head.indexOf(n)
  const col = {
    seq: idx('seq'), section: idx('section'), item: idx('item'),
    verdict: idx('verdict'), signature: idx('signature'), owner: idx('owner'),
    security: idx('security'), acl: idx('acl'), chars: idx('chars'),
    chars_lf: idx('chars_lf'), md5_full: idx('md5_full'),
    md5_lf: idx('md5_lf'), definition: idx('definition'),
  }

  rule('1. THE CAPTURE ITSELF')
  say(`   ${CSV}`)
  say(`   md5 of the file: ${md5(readFileSync(CSV, 'utf8'))}`)
  eq('the header is the thirteen columns expected', head.length, 13)
  ok('and every column is named', Object.values(col).every((x) => x >= 0),
    JSON.stringify(col))
  const data = rows.slice(1).filter((r) => r.length === head.length)
  say(`   ${data.length} data rows`)
  const when = data.find((r) => r[col.item] === 'captured at')?.[col.verdict]
  const db = data.find((r) => r[col.item] === 'database')?.[col.verdict]
  say(`   captured at ${when}`)
  say(`   database    ${db}`)

  rule('2. THE TEN, COMPLETE AND WELL-FORMED')
  const ten = data.filter((r) => r[col.section].startsWith('8.'))
  eq('ten rows in section 8', ten.length, 10)
  const names = ten.map((r) => r[col.item]).sort()
  eq('and they are the ten 110 splices', names.join(','), SPLICED.join(','))
  for (const r of ten) {
    const name = r[col.item]
    const def = r[col.definition]
    const body = prosrcOf(def)
    const tagCount = (def.match(/\$function\$/g) ?? []).length
    ok(`${name}: complete definition, balanced dollar-quote, ends in ;`,
      /^CREATE OR REPLACE FUNCTION public\./.test(def)
      && def.includes(`public.${name}(`)
      && def.trimEnd().endsWith(';')
      && tagCount === 2
      && body !== null && body.length > 50,
      `tags=${tagCount} bodyLen=${body?.length ?? 'null'} ends="${def.trimEnd().slice(-12)}"`)
  }

  rule('3. THE FINGERPRINTS, RECOMPUTED FROM THE DEFINITIONS')
  say('   the capture\'s own chars_lf/md5_lf are of prosrc; these are worked')
  say('   out again here from the body inside each definition')
  for (const r of ten) {
    const name = r[col.item]
    const body = prosrcOf(r[col.definition]) ?? ''
    /* the CSV carries the body with whatever line endings Postgres stored;
       the capture's _lf columns are with chr(13) stripped */
    const lf = body.replace(/\r/g, '')
    const mine = { chars_lf: lf.length, md5_lf: md5(lf) }
    const theirs = { chars_lf: Number(r[col.chars_lf]), md5_lf: r[col.md5_lf] }
    ok(`${name}: md5_lf and chars_lf agree with the capture`,
      mine.md5_lf === theirs.md5_lf && mine.chars_lf === theirs.chars_lf,
      `mine ${mine.chars_lf}/${mine.md5_lf.slice(0, 12)} vs`
      + ` theirs ${theirs.chars_lf}/${String(theirs.md5_lf).slice(0, 12)}`)
  }
  /* and the raw md5, which only matches if the CSV preserved CRLF exactly */
  const crlf = ten.filter((r) => {
    const body = prosrcOf(r[col.definition]) ?? ''
    return md5(body) === r[col.md5_full]
  })
  say(`   md5_full (raw, CRLF-sensitive) agrees for ${crlf.length} of 10`)
  say(`   -- a mismatch here is the CSV's line-ending handling, not a`)
  say(`   different body; md5_lf is the comparison that means anything`)
  say(`   (see the memory note on md5 and pasted bodies)`)

  rule('4. AGAINST THE BASELINE THE BENCH WAS TESTED ON')
  const base = baselineBodies()
  say(`   ${BASELINE}: ${base.size} function bodies recorded`)
  for (const r of ten) {
    const name = r[col.item]
    const prod = (prosrcOf(r[col.definition]) ?? '').replace(/\r/g, '')
    const bench = base.get(name)
    if (bench === undefined) {
      say(`   ----  ${name}: not in the baseline capture`)
      continue
    }
    const b = bench.replace(/\r/g, '')
    const same = md5(b) === md5(prod)
    say(`   ${same ? 'SAME' : 'DIFF'}  ${name.padEnd(18)}`
      + ` production ${prod.length} / bench ${b.length}`)
    if (!same) {
      /* say WHERE, because "they differ" is not a finding */
      let i = 0
      while (i < Math.min(b.length, prod.length) && b[i] === prod[i]) i++
      say(`         first difference at character ${i}:`)
      say(`           bench:      ${JSON.stringify(b.slice(Math.max(0, i - 40), i + 40))}`)
      say(`           production: ${JSON.stringify(prod.slice(Math.max(0, i - 40), i + 40))}`)
    }
  }

  rule('5. PERMISSIONS AND OWNERSHIP, AS CAPTURED')
  for (const r of ten) {
    say(`   ${r[col.item].padEnd(18)} ${r[col.owner]}  ${r[col.security]}`)
    say(`   ${' '.repeat(18)} ${r[col.signature]}`)
    say(`   ${' '.repeat(18)} ${r[col.acl]}`)
  }
  const defaults = ten.filter((r) => /^DEFAULT/.test(r[col.acl]))
  ok('none of the ten carries the default ACL (execute to public)',
    defaults.length === 0, defaults.map((r) => r[col.item]).join(', '))
  ok('every one is owned by the same role',
    new Set(ten.map((r) => r[col.owner])).size === 1,
    [...new Set(ten.map((r) => r[col.owner]))].join(', '))

  rule('6. WHAT 110 CREATES: does any of it already exist on production?')
  const exists = data.filter((r) => r[col.section].startsWith('2.')
    && /ALREADY EXISTS/.test(r[col.verdict]))
  ok('nothing 110 creates exists yet -- the rollback drops them all',
    exists.length === 0,
    exists.map((r) => r[col.item]).join(', '))
  const nineB = data.filter((r) => r[col.section].startsWith('9b')
    && r[col.item] !== '(none)')
  eq('and section 9b is empty', nineB.length, 0)

  rule('7. THE DATA FINDINGS, AS CAPTURED')
  for (const r of data.filter((x) => x[col.section].startsWith('4.')
    || x[col.section].startsWith('5.') || x[col.section].startsWith('6.')
    || x[col.section].startsWith('7.'))) {
    say(`   ${r[col.section].padEnd(32)} ${r[col.item].padEnd(40)} ${r[col.verdict]}`)
  }

  rule('8. THE TEN RESOLVE TO EXACTLY ONE DEFINITION EACH')
  for (const r of data.filter((x) => x[col.section].startsWith('3.'))) {
    ok(`${r[col.item]}: ${r[col.verdict]}`, /^ok/.test(r[col.verdict]),
      r[col.verdict])
  }

  rule('9. EVERY SPLICE ANCHOR, AGAINST PRODUCTION\'S OWN BODIES')
  /**
   * THIS IS THE CHECK THAT WAS MISSING, and the capture is what makes it
   * possible without touching production.
   *
   * 110 asserts, at apply time, that each anchor appears EXACTLY ONCE in the
   * installed body -- and raises otherwise, so a bad anchor cannot half-apply.
   * Until now the only evidence those anchors were right was the bench, and
   * respond_offer was spliced AFTER the 19 November fingerprint comparison,
   * so its anchor was argued rather than measured.
   *
   * Here every anchor is counted in the body production was actually
   * running. A dry run would add only the execution; the arithmetic that
   * decides whether a splice lands is done here, offline, and visible.
   */
  const mig = readFileSync(
    'supabase/migrations/110_a_player_can_be_borrowed.sql', 'utf8')
  /** the four SQL string literals of each splice_once call */
  const calls: { fn: string; anchor: string; marker: string }[] = []
  {
    let at = 0
    for (;;) {
      const found = mig.indexOf('public.splice_once(', at)
      if (found === -1) break
      let i = found + 'public.splice_once('.length
      const lits: string[] = []
      while (lits.length < 4 && i < mig.length) {
        while (i < mig.length && /[\s,]/.test(mig[i])) i++
        if (mig[i] !== "'") break
        i++
        let s = ''
        for (;;) {
          if (mig[i] === "'" && mig[i + 1] === "'") { s += "'"; i += 2; continue }
          if (mig[i] === "'") { i++; break }
          if (i >= mig.length) break
          s += mig[i]; i++
        }
        lits.push(s)
      }
      if (lits.length === 4) {
        calls.push({ fn: lits[0], anchor: lits[1], marker: lits[3] })
      }
      at = found + 1
    }
  }
  eq('all 24 splice calls read out of the migration', calls.length, 24)

  const prodBody = new Map<string, string>()
  for (const r of ten) {
    prodBody.set(r[col.item], (prosrcOf(r[col.definition]) ?? '').replace(/\r/g, ''))
  }
  /* the migration's own markers go in as the splices land, so an anchor is
     counted against the body as it stands BEFORE any of them -- which is
     exactly what the capture is */
  let anchorsOk = 0
  for (const cl of calls) {
    const body = prodBody.get(cl.fn)
    if (body === undefined) {
      ok(`${cl.marker} (${cl.fn}): the function is in the capture`, false,
        'not captured')
      continue
    }
    /* 110 splices in sequence, so a later anchor may sit inside text an
       earlier splice inserted. Those are the ones whose anchor is the
       REPLACEMENT of an earlier splice; counted against the raw body they
       would read zero. So: count, and report the sequence-dependent ones
       separately rather than calling them failures. */
    const n = body.split(cl.anchor).length - 1
    const line = cl.anchor.includes('\n')
    if (n === 1) {
      anchorsOk++
    } else {
      say(`   ${n === 0 ? 'ZERO' : 'MANY'}  ${cl.marker.padEnd(9)} ${cl.fn.padEnd(18)}`
        + ` found ${n}x  ${line ? '(MULTI-LINE ANCHOR)' : ''}`)
      say(`         ${JSON.stringify(cl.anchor.slice(0, 96))}`)
    }
    ok(`${cl.marker.padEnd(8)} ${cl.fn.padEnd(18)} anchor appears exactly once`,
      n === 1, `found ${n} times`)
  }
  say(`   ${anchorsOk} of ${calls.length} anchors appear exactly once in`)
  say('   production\'s captured bodies')
  const multi = calls.filter((cl) => cl.anchor.includes('\n'))
  eq('and no anchor is multi-line (CRLF would defeat it)', multi.length, 0)

  /* ------------------------------------------------------------- write */
  if (process.argv.includes('--write')) {
    rule('WRITING THE PRODUCTION ROLLBACK')
    if (fail > 0) {
      say(`   REFUSING: ${fail} check(s) failed. A rollback built from a`)
      say('   capture that does not verify is worse than none.')
      process.exit(1)
    }
    const order = [...ten].sort((a, b) => a[col.item].localeCompare(b[col.item]))
    const lines: string[] = []
    lines.push('-- 110_ROLLBACK_PRODUCTION.sql')
    lines.push('--')
    lines.push('-- THE TEN BODIES PRODUCTION WAS RUNNING BEFORE 110, verbatim.')
    lines.push('--')
    lines.push('-- GENERATED, NOT WRITTEN. Produced by sim/capture-verify.ts --write')
    lines.push(`-- from ${CSV}, which is the untouched export of`)
    lines.push('-- supabase/migrations/110_PREFLIGHT.sql run on production at')
    lines.push(`-- ${when}. Do not edit this file by hand: regenerate it.`)
    lines.push('--')
    lines.push('-- WHERE IT GOES: step C1 of supabase/migrations/110_ROLLBACK.sql,')
    lines.push('-- inside that file\'s single transaction. C2 immediately after it')
    lines.push('-- asserts that these ten really did land -- without them the drops')
    lines.push('-- that follow would leave complete_offer and the rest calling')
    lines.push('-- loan_lock and squad_load, and every sale and takeover broken.')
    lines.push('--')
    lines.push('-- `create or replace function` KEEPS the owner and the ACL, which')
    lines.push('-- is why these restore permissions as well as behaviour. Recorded')
    lines.push('-- here so the check after the rollback has something to compare:')
    lines.push('--')
    for (const r of order) {
      lines.push(`--   ${r[col.item].padEnd(18)} ${r[col.owner]}  ${r[col.acl]}`)
      lines.push(`--   ${' '.repeat(18)} ${r[col.signature]}`)
      lines.push(`--   ${' '.repeat(18)} prosrc ${r[col.chars_lf]} chars (LF),`
        + ` md5 ${r[col.md5_lf]}`)
    }
    lines.push('')
    for (const r of order) {
      lines.push(`-- ---------------------------------------------------------------`)
      lines.push(`-- ${r[col.item]} -- ${r[col.chars_lf]} chars, md5_lf ${r[col.md5_lf]}`)
      lines.push(r[col.definition].replace(/\r\n/g, '\n').trimEnd())
      lines.push('')
    }
    const text = lines.join('\n')
    writeFileSync(OUT, text, 'utf8')
    say(`   ${OUT}`)
    say(`   ${text.split('\n').length} lines, ${order.length} definitions`)
  }

  say()
  say(`${pass} passed, ${fail} failed`)
  process.exit(fail === 0 ? 0 : 1)
}

main()
