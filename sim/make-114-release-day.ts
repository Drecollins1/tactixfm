/**
 * Tactix FM — wrap 114 in one explicit transaction, and prove the wrapper
 * contains it exactly
 *
 *   npx --yes tsx sim/make-114-release-day.ts write
 *   npx --yes tsx sim/make-114-release-day.ts check
 *
 * NO DATABASE. It reads two files and writes one.
 *
 * WHY A WRAPPER AT ALL. 114 is an ALTER TABLE and two splices. All three are
 * transactional in Postgres, so the three either all land or none of them do
 * -- but only if they are inside one transaction, and the SQL editor's
 * default is a statement at a time. An explicit `begin; ... commit;` makes
 * the atomicity a property of the file rather than of the tool it is pasted
 * into. If any `do` block raises -- the baseline guard refusing an
 * unreviewed body, splice_once refusing an anchor it cannot find exactly
 * once -- the transaction aborts, COMMIT becomes a rollback, and the
 * database is exactly as it was.
 *
 * WHY IT IS GENERATED AND CHECKED RATHER THAN HAND-WRITTEN. The wrapper
 * duplicates the reviewed migration, and a duplicate drifts. `check` slices
 * the text between the two sentinels back out and requires it to be the
 * migration file to the character. A release-day file that has quietly
 * stopped being the reviewed migration is the thing this guards against.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'

const ROOT = path.join(import.meta.dirname ?? __dirname, '..')
const MIG = path.join(ROOT, 'supabase', 'migrations')
const SOURCE = '114_every_place_pays_and_a_part_season_pays_in_part.sql'
const TARGET = '114_RELEASE_DAY.sql'

const OPEN_MARK = '-- >>> MIGRATION VERBATIM BEGINS'
const CLOSE_MARK = '-- >>> MIGRATION VERBATIM ENDS'

const lf = (s: string) => s.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
const md5 = (s: string) => createHash('md5').update(s, 'utf8').digest('hex')

function migration(): string {
  return lf(readFileSync(path.join(MIG, SOURCE), 'utf8')).replace(/\n+$/, '')
}

function header(body: string): string {
  return `-- 114_RELEASE_DAY.sql
--
-- ===========================================================================
-- THIS ONE WRITES. Everything else in the 114 set reads.
--
-- WHO RUNS IT: Ola, in the Supabase SQL editor, on PRODUCTION, on the day,
-- and ONLY after 114_PREFLIGHT.sql has read \`>>> INSTALL VERDICT  OPEN\` in
-- the same sitting. A reading expires.
--
-- GENERATED, NOT HAND-WRITTEN, by sim/make-114-release-day.ts. Between the
-- two sentinels below is ${SOURCE}
-- to the character -- md5 over LF-normalised text, ${md5(body)} --
-- and \`npx tsx sim/make-114-release-day.ts check\` is what says so. Do not
-- edit this file: edit the migration and regenerate.
--
-- ONE TRANSACTION, EXPLICITLY. The column and both splices either all land
-- or none of them do. If any guard inside refuses -- the baseline md5 not
-- matching a reviewed value, an anchor not found exactly once -- the
-- transaction aborts, the COMMIT at the foot becomes a rollback, and the
-- database is exactly as it was. There is no half-installed 114.
--
-- WHAT IT DOES NOT DO: move a coin, pay a prize, change a wage rate, touch
-- wage_activation or backfill a single row. BASE 22 is unchanged. Release B
-- stays off.
--
-- IMMEDIATELY AFTERWARDS: 114_VERIFY_APPLIED.sql, which must read
-- \`>>> 114 APPLIED  YES\`. THEN deploy the application -- never before it:
-- the new application selects played_under_manager by name.
--
-- IF IT HAS TO COME BACK OUT: 114_ROLLBACK.sql first (a reverse splice; it
-- carries the hand-applied step-8 differences through untouched), and
-- 114_ROLLBACK_PRODUCTION.sql only if that cannot find its anchor. Deploy
-- the pre-114 application BEFORE either one. The column stays: it holds
-- participation counts that cannot be measured again, and dropping it needs
-- its own approval.
--
-- THE SQL EDITOR SCANS PROSE. The words of an \`insert into season_results\`
-- appear below inside a string literal -- it is the splice anchor -- so the
-- editor may warn about creating a table without RLS. It creates no table.
-- ===========================================================================

begin;

${OPEN_MARK}: ${SOURCE}
${body}
${CLOSE_MARK}

commit;

-- Now run 114_VERIFY_APPLIED.sql. Then, and only then, deploy the application.
`
}

function extract(text: string): string | null {
  const t = lf(text)
  const a = t.indexOf(OPEN_MARK)
  const b = t.indexOf(CLOSE_MARK)
  if (a < 0 || b < 0 || b <= a) return null
  const afterLine = t.indexOf('\n', a)
  if (afterLine < 0) return null
  return t.slice(afterLine + 1, b).replace(/\n+$/, '')
}

const mode = process.argv[2]

if (mode === 'write') {
  const body = migration()
  writeFileSync(path.join(MIG, TARGET), header(body))
  console.log(`written ${TARGET}`)
  console.log(`  wraps ${SOURCE}`)
  console.log(`  md5(LF) of the wrapped text: ${md5(body)}`)
  process.exit(0)
}

if (mode === 'check') {
  const at = path.join(MIG, TARGET)
  if (!existsSync(at)) {
    console.log(`FAIL  ${TARGET} does not exist. Run: ... make-114-release-day.ts write`)
    process.exit(1)
  }
  const text = lf(readFileSync(at, 'utf8'))
  const want = migration()
  const got = extract(text)
  let bad = 0
  const ok = (good: boolean, label: string, detail = '') => {
    if (!good) bad++
    console.log(`  ${good ? 'ok  ' : 'FAIL'}  ${label}${detail ? `  ${detail}` : ''}`)
  }

  ok(got !== null, 'both sentinels are present, in order')
  ok(got === want, 'the wrapped text IS the reviewed migration, to the character',
    got === want ? md5(want) : `wrapper ${got ? md5(got) : '(none)'} vs migration ${md5(want)}`)
  ok(/(^|\n)begin;\s*\n/.test(text), 'it opens with an explicit begin;')
  ok(/\ncommit;\s*(\n|$)/.test(text), 'and closes with an explicit commit;')

  const beginAt = text.indexOf('\nbegin;')
  const commitAt = text.lastIndexOf('\ncommit;')
  ok(beginAt >= 0 && commitAt > beginAt && text.indexOf(OPEN_MARK) > beginAt
     && text.indexOf(CLOSE_MARK) < commitAt,
    'the migration sits INSIDE the transaction, not beside it')

  /**
   * Nothing executable outside the transaction. Every line beyond it must be
   * blank or a comment: a release-day file with a stray statement after the
   * COMMIT would run it unprotected.
   */
  const outside = [text.slice(0, beginAt), text.slice(commitAt + '\ncommit;'.length)]
    .join('\n').split('\n')
    .filter((l) => l.trim() !== '' && !l.trimStart().startsWith('--'))
  ok(outside.length === 0, 'nothing executable outside the transaction',
    outside.length ? `found: ${outside.slice(0, 3).join(' | ')}` : '')

  ok(count(text, '\nbegin;') === 1 && count(text, '\ncommit;') === 1,
    'exactly one begin; and one commit;')
  ok(!/\nrollback;/.test(text), 'and no rollback; left in it')

  console.log(bad === 0 ? '\nALL OK\n' : `\n${bad} FAILED\n`)
  process.exit(bad === 0 ? 0 : 1)
}

function count(hay: string, needle: string) {
  return (hay.length - hay.split(needle).join('').length) / needle.length
}

console.error('usage: npx --yes tsx sim/make-114-release-day.ts write|check')
process.exit(2)
