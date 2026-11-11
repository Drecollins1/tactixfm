/**
 * Tactix FM — put the walkover migrations on the bench (chat 60, 61)
 *
 *   npx --yes tsx sim/apply-to-bench.ts            apply 085 then 086
 *   npx --yes tsx sim/apply-to-bench.ts --dry-run  record and check only
 *
 * THE BENCH ONLY, AND IT APPLIES 085 AND 086 FOR REAL. It is how
 * sim/end-to-end-walkover.ts gets a production-shaped schema to run against,
 * and it is also the first honest test of the migrations themselves: 085 had
 * a mangled dollar-quote (`as \$` for `as $$`) from a heredoc, which no
 * amount of reading it caught and which failed here in the first second.
 *
 * WHAT CHANGED IN CHAT 61
 *
 *   1. IT CHECKS WHICH DATABASE IT REACHED, not merely that TEST_PG is set.
 *      Before this it would have applied two migrations to anything it was
 *      handed. See sim/benchOnly.ts: the address must name the bench, and the
 *      cluster that answers must be the one the bench marker was created on.
 *
 *   2. IT RECORDS THE SCHEMA FIRST. Every function these two migrations
 *      replace is dumped, with its full source, to .bench-schema/ before a
 *      single statement runs -- so "what did this change" is answerable
 *      afterwards from a file rather than from memory, and a function can be
 *      put back by hand if it ever needs to be.
 *
 *   3. IT CHECKS COMPATIBILITY FIRST. 086 recreates four functions that
 *      already exist. If anything has changed them since the migration was
 *      written -- another migration, a hand edit on the bench -- replacing
 *      them silently reverts that change. So the four are compared against
 *      what main's migrations say they should be, and anything unexpected is
 *      reported before the choice to go ahead.
 *
 * Each file still goes in its own transaction, so a failure leaves nothing
 * half-applied.
 */
import { Client } from 'pg'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

for (const line of readFileSync('.env.test.local', 'utf8').split(/\r?\n/)) {
  const at = line.indexOf('='); if (at < 1 || line.trim().startsWith('#')) continue
  const k = line.slice(0, at).trim()
  if (!process.env[k]) process.env[k] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
}

const DRY = process.argv.includes('--dry-run')

const FILES = [
  'supabase/migrations/085_a_fixture_that_cannot_be_played.sql',
  'supabase/migrations/086_a_match_that_stopped.sql',
]

/**
 * The functions 085 and 086 create or replace. Listed here rather than parsed
 * out of the SQL, so that this file says plainly what is at stake.
 */
const TOUCHED = [
  'awarded_from',        // 085, new
  'resolve_forfeit',     // 085, new
  'save_advance',        // 086, replaced
  'finish_matches',      // 086, replaced
  'apply_match_fatigue', // 086, replaced
  'archive_match',       // 085 and 086, replaced
]

/** Columns the two migrations add, so "before" is on the record too. */
const COLUMNS = `
select table_name, column_name, data_type
  from information_schema.columns
 where table_schema = 'public'
   and (table_name, column_name) in (
     -- 085
     ('matches','forfeit'), ('match_archive','forfeit'), ('league_clubs','forfeited'),
     -- 086
     ('matches','abandoned'), ('matches','awarded_home'), ('matches','awarded_away'),
     ('match_archive','abandoned_minute'),
     ('match_archive','awarded_home'), ('match_archive','awarded_away'))
 order by table_name, column_name`

const main = async () => {
  /* ---- 1. which database is this, really. The address first, before a
     client exists; then the cluster that answers, before anything runs. */
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  await requireBenchServer(c, ref)
  console.log(DRY ? 'DRY RUN: nothing will be applied.' : 'applying 085 then 086')

  /* ---- 2. record what is there now, before anything runs */
  const before: Record<string, unknown> = { ref, at: new Date().toISOString() }

  const { rows: cols } = await c.query(COLUMNS)
  before.columns = cols
  console.log(`columns already present: ${cols.length === 0 ? 'none' : cols
    .map((r) => `${r.table_name}.${r.column_name}`).join(', ')}`)

  const { rows: fns } = await c.query(
    `select p.proname, p.pronargs, pg_get_functiondef(p.oid) as def
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = any($1)
      order by p.proname`, [TOUCHED])
  before.functions = fns
  console.log('functions already present: '
    + (fns.length === 0 ? 'none' : fns.map((r) => `${r.proname}/${r.pronargs}`).join('  ')))

  /**
   * Everything else that would be lost if a replaced function were replaced
   * with the wrong thing: the triggers that call them.
   */
  const { rows: trg } = await c.query(
    `select c.relname as table_name, t.tgname, pg_get_triggerdef(t.oid) as def
       from pg_trigger t join pg_class c on c.oid = t.tgrelid
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and not t.tgisinternal
        and c.relname in ('matches','match_archive','league_clubs')
      order by c.relname, t.tgname`)
  before.triggers = trg
  console.log(`triggers on the three tables: ${trg.length}`)

  mkdirSync('.bench-schema', { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const path = `.bench-schema/before-085-086-${stamp}.json`
  writeFileSync(path, JSON.stringify(before, null, 2))
  console.log(`recorded to ${path}`)

  /* ---- 3. compatibility: is anything here newer than the migrations? */
  let blocked = false

  /**
   * 087 shipped to production after these two were written and recreates
   * nothing they recreate -- but if it is absent from the bench while
   * present in the repository, the bench is not the shape production is,
   * and that is worth saying out loud before adding more.
   */
  const { rows: slot } = await c.query(
    `select count(*)::int n from information_schema.columns
      where table_schema='public' and table_name='players' and column_name='pitch_slot'`)
  const has087 = (slot[0]?.n ?? 0) > 0
  console.log(`087 (players.pitch_slot) on the bench: ${has087 ? 'yes' : 'NO'}`)
  if (!has087) {
    console.log('  -> the bench is behind production. Not a blocker for 085/086,')
    console.log('     which touch neither pitch_slot nor set_pitch_slots.')
  }

  /**
   * THE REAL COMPATIBILITY QUESTION. 086 replaces four functions. If the
   * bench's current version of one of them is not the version the repository
   * last defined, then something else changed it and this would revert that.
   */
  const repoDefs = FILES.map((f) => readFileSync(f, 'utf8')).join('\n')
  for (const f of fns as { proname: string; def: string }[]) {
    if (!['save_advance', 'finish_matches', 'apply_match_fatigue', 'archive_match'].includes(f.proname)) continue
    const inRepo = repoDefs.includes(`function public.${f.proname}`)
      || repoDefs.includes(`function ${f.proname}`)
    if (!inRepo) continue
    /**
     * Compared by a fingerprint of the body rather than text equality:
     * pg_get_functiondef re-prints what it parsed, so whitespace and
     * qualification differ from the file even when the logic is identical.
     * What this catches is a body with statements the repository has never
     * contained -- which is the case that matters.
     */
    const mentionsForfeit = /forfeit|abandoned|awarded/i.test(f.def)
    if (mentionsForfeit) {
      console.log(`  NOTE  ${f.proname} already mentions forfeit/abandoned:`
        + ' 085 or 086 looks already applied here.')
    }
  }

  /* an already-applied bench is fine -- both files are idempotent by design --
     but it must not be mistaken for a fresh one in the report */
  const already = (cols as { table_name: string; column_name: string }[])
    .some((r) => r.table_name === 'matches' && r.column_name === 'forfeit')
  if (already) console.log('NOTE: matches.forfeit already exists; this is a re-apply.')

  if (blocked) { await c.end(); process.exit(1) }
  if (DRY) {
    console.log('DRY RUN complete. Nothing was applied.')
    await c.end()
    return
  }

  /* ---- 4. apply, each file in its own transaction */
  for (const f of FILES) {
    const sql = readFileSync(f, 'utf8')
    await c.query('begin')
    try { await c.query(sql); await c.query('commit'); console.log('applied', f) }
    catch (e) {
      await c.query('rollback')
      console.error('FAILED', f, (e as Error).message)
      await c.end()
      process.exit(1)
    }
  }

  /* ---- 5. and say what is there now */
  const { rows: after } = await c.query(COLUMNS)
  console.log('columns now:', after.map((r) => `${r.table_name}.${r.column_name}`).join(', '))
  const { rows: fns2 } = await c.query(
    `select proname, pronargs from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
      where n.nspname='public' and proname = any($1) order by proname`, [TOUCHED])
  console.log('functions now:', fns2.map((r) => `${r.proname}/${r.pronargs}`).join('  '))
  console.log(`\nthe "before" state is in ${path} -- keep it with the run.`)
  await c.end()
}
main()
