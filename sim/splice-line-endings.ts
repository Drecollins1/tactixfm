/**
 * Tactix FM — line endings, splice_once, and the fifteen splice sites
 *
 *   npx --yes tsx sim/splice-line-endings.ts
 *
 * THE BENCH ONLY, and it never commits. Everything runs inside one
 * transaction that is rolled back at the end, so the bench is untouched
 * whether this passes or fails.
 *
 * WHY IT EXISTS
 *
 * On 25 November 2026 at 10:10 London time, 113_DRY_RUN.sql aborted on
 * PRODUCTION at its first splice:
 *
 *   ERROR: P0001: 113: expected "  return jsonb_build_object(
 *       'claimed', true," exactly once in resolve_forfeit, found 0
 *   CONTEXT: PL/pgSQL function splice_once(text,text,text,text) line 25
 *            at RAISE / PL/pgSQL function inline_code_block line 4
 *
 * The anchor is in that body exactly once -- the captured production text
 * proves it, and the body's md5 matched the capture the same morning. What
 * differed was the COMPARISON: splice_once stripped carriage returns from
 * the stored definition and not from the anchor it was handed. The file on
 * disk is LF; the SUBMITTED bytes are whatever the client sends, and the
 * Supabase SQL editor sends CRLF.
 *
 * Every bench run before this passed because every bench run submits the
 * file's own LF bytes through node-postgres. That is a gap in the test
 * method, not a thing the bench was incapable of seeing -- which is the
 * whole point of this file, and it is why the OLD helper is reconstructed
 * and run here rather than argued about.
 *
 * WHAT IT PROVES
 *
 *   M  THE MATRIX. Stored definition in LF, CRLF and mixed endings, crossed
 *      with submitted SQL in LF, CRLF and mixed endings -- nine combinations,
 *      run against BOTH helpers. The old one fails exactly when the anchor
 *      as submitted carries a carriage return, and the carriage returns are
 *      COUNTED in the submitted literal rather than assumed. The repaired
 *      one passes all nine.
 *
 *   S  ALL FIFTEEN SPLICE SITES, each with its own real anchor, marker and
 *      replacement, in four states: exactly one anchor, no anchor, the anchor
 *      twice, and the splice already applied. Under LF and under CRLF.
 *
 *   R  REFUSAL LEAVES NOTHING. After every refusal the target body is
 *      byte-identical to what it was and carries no marker, so a missing or
 *      ambiguous anchor cannot leave a half-spliced function behind.
 *
 * HOW THE OLD HELPER IS RECONSTRUCTED. Not copied from an old commit and not
 * retyped: the repaired source is read off the migration and the two
 * normalising lines are DELETED from it. If those lines ever change shape
 * the reconstruction raises rather than silently testing nothing.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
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

let fail = 0
let pass = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
function ok(name: string, cond: boolean, got = '') {
  if (cond) pass++; else fail++
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
}

const MIGRATION = 'supabase/migrations/113_players_are_paid_wages.sql'

/* ------------------------------------------------------------------ *
 * Reading the migration: the two helpers and the fifteen call sites *
 * ------------------------------------------------------------------ */

/** The text of a `create or replace function public.<name> ... $function$;` */
function helperSource(sql: string, name: string): string {
  const head = `create or replace function public.${name}(`
  const i = sql.indexOf(head)
  if (i < 0) throw new Error(`cannot find ${name} in the migration`)
  const end = sql.indexOf('$function$;', i)
  if (end < 0) throw new Error(`cannot find the end of ${name}`)
  return sql.slice(i, end + '$function$;'.length)
}

/**
 * Every `public.splice_once('a', 'b', 'c', 'd')` in the migration, with the
 * four literals un-doubled. A literal-aware scan, because the anchors
 * themselves contain brackets, commas and doubled quotes.
 */
type Site = { name: string; find: string; repl: string; marker: string }
function siteList(sql: string): Site[] {
  const out: Site[] = []
  const CALL = ':= public.splice_once('   /* a call, not the create or the drop */
  let at = 0
  for (;;) {
    const i = sql.indexOf(CALL, at)
    if (i < 0) break
    let j = i + CALL.length
    const args: string[] = []
    while (args.length < 4) {
      while (j < sql.length && sql[j] !== "'") {
        if (sql[j] === ')') throw new Error(`splice_once at ${i} has too few literals`)
        j++
      }
      let k = j + 1
      let text = ''
      while (k < sql.length) {
        if (sql[k] === "'" && sql[k + 1] === "'") { text += "'"; k += 2; continue }
        if (sql[k] === "'") break
        text += sql[k]; k++
      }
      args.push(text)
      j = k + 1
    }
    out.push({ name: args[0], find: args[1], repl: args[2], marker: args[3] })
    at = j
  }
  return out
}

/** Give a block of SQL the line endings a client might submit it with. */
type Eol = 'lf' | 'crlf' | 'mixed'
function withEol(s: string, eol: Eol): string {
  const lf = s.replace(/\r\n/g, '\n')
  if (eol === 'lf') return lf
  if (eol === 'crlf') return lf.replace(/\n/g, '\r\n')
  let n = 0
  return lf.replace(/\n/g, () => (n++ % 2 === 0 ? '\n' : '\r\n'))
}

/** As Postgres will see it: the nth single-quoted literal of a statement. */
function literalAt(sql: string, n: number): string {
  let at = 0
  for (let seen = 0; ; seen++) {
    while (at < sql.length && sql[at] !== "'") at++
    if (at >= sql.length) throw new Error('no such literal')
    let k = at + 1
    let text = ''
    while (k < sql.length) {
      if (sql[k] === "'" && sql[k + 1] === "'") { text += "'"; k += 2; continue }
      if (sql[k] === "'") break
      text += sql[k]; k++
    }
    if (seen === n) return text
    at = k + 1
  }
}

const quote = (s: string) => `'${s.replace(/'/g, "''")}'`
const crs = (s: string) => s.length - s.replace(/\r/g, '').length

async function main() {
  env()
  const conn = String(process.env.TEST_PG ?? '')
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  await requireBenchServer(c, ref)

  const sql = readFileSync(MIGRATION, 'utf8').replace(/\r\n/g, '\n')
  const oneDef = helperSource(sql, 'one_def')
  const spliceNew = helperSource(sql, 'splice_once')

  /* The old helper: the repaired one with its two normalising lines removed. */
  const NORMALISE = [
    "  p_find    := replace(p_find,    chr(13), '');\n",
    "  p_replace := replace(p_replace, chr(13), '');\n",
  ]
  let spliceOld = spliceNew
  for (const line of NORMALISE) {
    if (!spliceOld.includes(line)) {
      throw new Error('the repair is not in the shape this file expects: ' + JSON.stringify(line))
    }
    spliceOld = spliceOld.replace(line, '')
  }
  if (spliceOld === spliceNew) throw new Error('reconstruction removed nothing')

  const sites = siteList(sql)

  say('line endings, splice_once, and the fifteen splice sites')
  say('=========================================================')
  say(`   migration        ${MIGRATION}`)
  say(`   splice sites     ${sites.length}`)
  say(`   old helper       repaired source minus ${NORMALISE.length} normalising lines`)
  say(`   bench            ${conn.replace(/:[^:@]*@/, ':***@')}`)

  await c.query('begin')
  try {
    await c.query('set local check_function_bodies = off')
    await c.query(oneDef)

    /** Install one of the two helpers. */
    const useHelper = async (which: 'old' | 'new') =>
      c.query(which === 'old' ? spliceOld : spliceNew)

    /** Create the target function with the given body and line endings. */
    async function target(fn: string, body: string, eol: Eol) {
      await c.query(`drop function if exists public.${fn}()`)
      const stmt = `create function public.${fn}() returns void language plpgsql as $tgt$\n${body}\n$tgt$`
      await c.query(withEol(stmt, eol))
    }

    const bodyOf = async (fn: string): Promise<string> =>
      (await c.query(
        `select p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = $1`, [fn])).rows[0]?.prosrc ?? ''

    /**
     * Run one splice call, submitted with the given line endings, inside a
     * savepoint so an expected refusal does not poison the transaction.
     * Returns what happened AND how many carriage returns the anchor really
     * carried in the bytes Postgres received.
     */
    async function splice(fn: string, s: Site, eol: Eol) {
      const stmt =
        `do $do$ declare r text; begin\n` +
        `  r := public.splice_once(${quote(fn)},\n` +
        `    ${quote(s.find)},\n` +
        `    ${quote(s.repl)},\n` +
        `    ${quote(s.marker)});\n` +
        `  raise notice '%', r;\n` +
        `end $do$`
      const sent = withEol(stmt, eol)
      /* literal 0 is the function name, literal 1 is the anchor */
      const anchorAsSent = literalAt(sent, 1)
      const before = await bodyOf(fn)
      await c.query('savepoint sp_splice')
      let note = ''
      const h = (m: { message?: string }) => { note = m.message ?? '' }
      c.on('notice', h)
      try {
        await c.query(sent)
        await c.query('release savepoint sp_splice')
        return { okRan: true, note, err: '', anchorCrs: crs(anchorAsSent), before }
      } catch (e) {
        await c.query('rollback to savepoint sp_splice')
        await c.query('release savepoint sp_splice')
        return {
          okRan: false, note: '', err: (e as Error).message,
          anchorCrs: crs(anchorAsSent), before,
        }
      } finally {
        c.removeListener('notice', h)
      }
    }

    /* ---------------------------------------------------------------- *
     * M -- the matrix                                                   *
     * ---------------------------------------------------------------- */
    rule('M. stored endings x submitted endings, old helper and repaired')
    const lines = (s: Site) => s.find.split('\n').length
    const first = sites.find(s => s.marker === '113-1')
    if (!first) throw new Error('113-1 is not among the splice sites')
    const longest = sites.slice().sort((a, b) => lines(b) - lines(a))[0]
    const probes = [first, longest]
    say(`   two anchors: 113-1's, ${lines(first)} lines, into ${first.name}`
      + ` -- the one that failed on production;`)
    say(`   and ${longest.marker}'s, ${lines(longest)} lines, into ${longest.name}`
      + ` -- long enough for mixed endings to fall inside it.`)
    say(`   ${sites.filter(s => lines(s) > 1).length} of the ${sites.length} anchors`
      + ` span more than one line, so only those can carry a carriage return.`)

    const eols: Eol[] = ['lf', 'crlf', 'mixed']
    for (const probe of probes) {
      say(`   -- anchor ${probe.marker}, ${lines(probe)} lines --`)
      for (const which of ['old', 'new'] as const) {
        await useHelper(which)
        for (const stored of eols) {
          for (const sent of eols) {
            await target('spl_probe', `-- synthetic target\n${probe.find}\n-- end`, stored)
            const storedCrs = crs(await bodyOf('spl_probe'))
            const r = await splice('spl_probe', probe, sent)
            const spliced = r.okRan && r.note.endsWith(': spliced')
            const want = which === 'new' ? true : r.anchorCrs === 0
            ok(`${which} helper, stored ${stored} (${storedCrs} CR in body),`
              + ` submitted ${sent} (${r.anchorCrs} CR in anchor)`
              + ` -> ${spliced ? 'spliced' : 'refused'}`,
              spliced === want,
              spliced ? 'spliced but should have refused'
                : `refused: ${r.err.split('\n')[0].slice(0, 90)}`)
          }
        }
      }
    }

    /* ---------------------------------------------------------------- *
     * S -- every site, every anchor state                               *
     * ---------------------------------------------------------------- */
    rule('S. all fifteen sites: one anchor, none, two, already applied')
    for (const which of ['new', 'old'] as const) {
      await useHelper(which)
      for (const sent of (which === 'new' ? ['lf', 'crlf'] : ['crlf']) as Eol[]) {
        let one = 0, none = 0, two = 0, already = 0, bad = 0
        let refusedByEndings = 0, multi = 0
        for (const s of sites) {
          const tag = `${s.name}/${s.marker}`

          await target('spl_site', `-- one\n${s.find}\n-- end`, 'lf')
          const r1 = await splice('spl_site', s, sent)
          const did1 = r1.okRan && r1.note.endsWith(': spliced')
          const want1 = which === 'new' ? true : r1.anchorCrs === 0
          if (r1.anchorCrs > 0) multi++
          if (!did1) refusedByEndings++
          if (did1 === want1) one++; else { bad++; say(`      one-anchor mismatch at ${tag}: ${r1.err.split('\n')[0].slice(0, 80)}`) }

          await target('spl_site', '-- nothing to find here\n', 'lf')
          const r2 = await splice('spl_site', s, sent)
          if (!r2.okRan && /found 0/.test(r2.err)) none++
          else { bad++; say(`      missing-anchor mismatch at ${tag}: ${(r2.err || r2.note).split('\n')[0].slice(0, 80)}`) }

          await target('spl_site', `-- twice\n${s.find}\n-- and again\n${s.find}\n-- end`, 'lf')
          const r3 = await splice('spl_site', s, sent)
          const dup = !r3.okRan && (which === 'new' ? /found 2/.test(r3.err) : /found [02]/.test(r3.err))
          if (dup) two++
          else { bad++; say(`      duplicate-anchor mismatch at ${tag}: ${(r3.err || r3.note).split('\n')[0].slice(0, 80)}`) }

          await target('spl_site', `-- already done\n/* ${s.marker} */\n${s.find}\n-- end`, 'lf')
          const r4 = await splice('spl_site', s, sent)
          if (r4.okRan && r4.note.endsWith(': already')) already++
          else { bad++; say(`      already-applied mismatch at ${tag}: ${(r4.err || r4.note).split('\n')[0].slice(0, 80)}`) }
        }
        ok(`${which} helper, submitted ${sent}: exactly one anchor, all ${sites.length} sites`,
          one === sites.length, `${one} of ${sites.length}`)
        ok(`${which} helper, submitted ${sent}: missing anchor refuses, all ${sites.length} sites`,
          none === sites.length, `${none} of ${sites.length}`)
        ok(`${which} helper, submitted ${sent}: duplicate anchor refuses, all ${sites.length} sites`,
          two === sites.length, `${two} of ${sites.length}`)
        ok(`${which} helper, submitted ${sent}: already applied is a no-op, all ${sites.length} sites`,
          already === sites.length, `${already} of ${sites.length}`)
        ok(`${which} helper, submitted ${sent}: no unexplained outcomes`, bad === 0, `${bad} mismatch(es)`)
        say(`      -- submitted ${sent}: ${multi} anchor(s) arrived carrying a carriage`
          + ` return, and the ${which} helper refused ${refusedByEndings} of ${sites.length}`
          + ` sites that hold their anchor exactly once`)
      }
    }

    /* ---------------------------------------------------------------- *
     * R -- a refusal leaves nothing behind                              *
     * ---------------------------------------------------------------- */
    rule('R. a refusal changes nothing')
    await useHelper('new')
    let intact = 0, marked = 0
    for (const s of sites) {
      await target('spl_r', `-- twice\n${s.find}\n-- and again\n${s.find}\n-- end`, 'lf')
      const was = await bodyOf('spl_r')
      const r = await splice('spl_r', s, 'crlf')
      const now = await bodyOf('spl_r')
      if (!r.okRan && now === was) intact++
      if (now.includes(`/* ${s.marker} */`)) marked++
    }
    ok(`after an ambiguous anchor the body is byte-identical, all ${sites.length} sites`,
      intact === sites.length, `${intact} of ${sites.length}`)
    ok('no marker is left behind by a refusal', marked === 0, `${marked} marked`)

    await c.query('rollback')
    say()
    say('rolled back: the bench is as it was')
  } catch (e) {
    await c.query('rollback').catch(() => {})
    say()
    say('ABORTED: ' + (e as Error).message)
    fail++
  } finally {
    await c.end()
  }

  say()
  say(`${pass} pass, ${fail} fail`)
  process.exit(fail ? 1 : 0)
}

main().catch(e => { console.error(e); process.exit(1) })
