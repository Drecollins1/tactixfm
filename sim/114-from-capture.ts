/**
 * Tactix FM — read 114_CAPTURE_PRODUCTION.sql's export, and build the
 * rollback out of it
 *
 *   npx --yes tsx sim/114-from-capture.ts check    <capture.csv>
 *   npx --yes tsx sim/114-from-capture.ts rollback <capture.csv> [--out F]
 *
 * NO DATABASE. Both modes read a CSV and write to disk or to the terminal.
 * Nothing here connects to anything, so it cannot touch production.
 *
 * WHY THE ROLLBACK IS BUILT FROM THE EXPORT AND NOT FROM THIS REPOSITORY.
 * 114 edits two installed bodies in place, and neither is this repository's
 * text: production's apply_rollover differs from migration 004 in two
 * hand-applied places. A rollback written from the repository would restore
 * something that was never running. The export is what was running.
 *
 * `check` is the step before the install:
 *
 *   - exactly two rows, the two functions 114 changes, and neither already
 *     carrying a 114 marker (a capture taken after the install is not a
 *     pre-install baseline, however it is filed)
 *   - THE BODY IN THE CSV IS THE BODY THAT WAS HASHED. md5 is recomputed from
 *     the `definition` column and must equal the `md5_lf` the database
 *     reported. A spreadsheet that trimmed a trailing space, or an export
 *     that truncated the long column, fails here rather than at two in the
 *     morning.
 *   - the md5 is one of 114's reviewed baselines
 *   - each splice anchor appears EXACTLY ONCE in the body it belongs to --
 *     the full multi-line anchors, not a proxy for them
 *   - owner, ACL, security, search_path and the trigger are printed, because
 *     they are what the rollback has to put back as well
 *
 * EVERY COMPARISON IS OVER LF-NORMALISED TEXT, at both ends, which is 111's
 * rule and the lesson of 113's dry run: a body pasted into the SQL editor
 * from a Windows checkout keeps CRLF, and an md5 taken against a file will
 * never match it. 105 proved that difference to be the whole story for
 * apply_rollover and of no consequence.
 */
import { writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * The baselines, the anchors, the CSV parser and the hashing all live in
 * sim/capture114.ts, so the harness that rehearses against the captured body
 * reads the export with exactly this parser and compares against exactly
 * these anchors. Two copies of an anchor is how two of them come to differ.
 */
import {
  BASELINES, ANCHORS, FNS, lf, md5, count, loadCapture,
} from './capture114'

let failures = 0
function ok(good: boolean, label: string, detail = '') {
  if (!good) failures++
  console.log(`  ${good ? 'ok  ' : 'FAIL'}  ${label}${detail ? `  ${detail}` : ''}`)
}

// ------------------------------------------------------------------ check

function check(file: string) {
  const { rows, byName } = loadCapture(file)
  console.log(`\n114 CAPTURE — ${path.basename(file)}\n`)

  ok(rows.length === 2, 'two rows, one per function', `got ${rows.length}`)
  for (const name of FNS) {
    ok(Boolean(byName[name]), `${name} is in the export`)
  }

  for (const name of FNS) {
    const r = byName[name]
    if (!r) continue
    console.log(`\n--- ${name} ---`)
    console.log(`  database        ${r.database}`)
    console.log(`  captured_at     ${r.captured_at}`)
    console.log(`  signature       ${r.signature} -> ${r.result_type}`)
    console.log(`  owner           ${r.owner}`)
    console.log(`  acl             ${r.acl}`)
    console.log(`  security        ${r.security}   config ${r.config}`)
    console.log(`  volatility      ${r.volatility}  strict ${r.is_strict}  `
      + `leakproof ${r.leakproof}  parallel ${r.parallel}`)
    console.log(`  stored          ${r.len_as_stored} chars, ${r.cr_count} carriage returns`)
    if (r.trigger_def && r.trigger_def !== '(none)') {
      console.log(`  trigger         ${r.trigger_def.split('\n')[0]}`)
    }
    console.log('')

    const body = lf(r.definition)
    ok(body.length > 0, 'the definition came through')
    ok(String(r.already_114) !== 'true' && String(r.already_114) !== 't',
      'this is a PRE-install capture', `already_114 = ${r.already_114}`)
    ok(md5(body) === r.md5_lf,
      'the body in the CSV is the body the database hashed',
      `recomputed ${md5(body)}, reported ${r.md5_lf}`)
    ok(String(body.length) === String(r.len_lf),
      'and it is the same length', `recomputed ${body.length}, reported ${r.len_lf}`)

    if (name === 'apply_rollover') {
      const why = BASELINES[r.md5_lf]
      ok(Boolean(why), 'md5 is one of 114-s reviewed baselines',
        why ? `-- ${why}` : `-- ${r.md5_lf} is NOT reviewed. 114 will refuse. `
          + 'Review the difference against 004, then add it to v_ok in a commit.')
    }

    const hits = count(body, lf(ANCHORS[name]))
    ok(hits === 1, 'the splice anchor appears exactly once', `found ${hits}`)
  }

  console.log(`\n${failures === 0 ? 'ALL OK' : `${failures} FAILED`}\n`)
  return failures
}

// --------------------------------------------------------------- rollback

function rollback(file: string, out: string) {
  const { byName } = loadCapture(file)
  const when = new Date().toISOString()
  const parts: string[] = []

  parts.push(`-- 114_ROLLBACK_PRODUCTION.sql
--
-- GENERATED from a 114_CAPTURE_PRODUCTION.sql export by
-- sim/114-from-capture.ts on ${when}. Do not hand-edit: regenerate it.
--
-- Source export: ${path.basename(file)}
${Object.values(byName).map((r) => `--   ${r.name}: ${r.database}, captured ${r.captured_at}, md5(LF) ${r.md5_lf}`).join('\n')}
--
-- WHAT THIS IS. The two function bodies that were running BEFORE 114, put
-- back verbatim, with their owner and their grants re-asserted after each
-- one. It restores what was captured and nothing else.
--
-- THIS IS THE SECOND ROLLBACK, NOT THE FIRST. Prefer 114_ROLLBACK.sql, which
-- reverse-splices: it removes exactly the text 114 added and carries
-- everything else in those two hundred lines through untouched, whatever has
-- been done to them by hand since. Use this file when the installed body is
-- no longer the one 114 spliced -- when the reverse splice reports that it
-- cannot find its anchor exactly once -- or when a verbatim restoration of
-- the captured text is wanted for its own sake.
--
-- \`create or replace\` keeps a function's grants, so the grants below are
-- belt and braces rather than repair. They are here because a rollback that
-- cannot say what the permissions were is not a rollback.
--
-- LINE ENDINGS. The bodies below are LF. If the capture reported carriage
-- returns, the restored body will differ from the captured one in line
-- endings only -- md5 over LF-normalised text is identical, which is the
-- comparison 111 established and 105 proved to be the whole story.
--
-- THE COLUMN IS NOT DROPPED HERE. season_results.played_under_manager holds
-- measurements that cannot be taken again: the fixtures they were counted
-- from are deleted at every rollover. An un-spliced apply_rollover never
-- writes it and the pre-114 application never reads it, so a column left
-- behind is inert. The drop is at the foot of this file, commented.
--
-- ORDER, AND IT IS NOT OPTIONAL:
--   1. deploy the PRE-114 application  (the new one selects the column by
--      name and puts the share in the plan -- drop the column under it and
--      every rollover fails)
--   2. run this file
--   3. only then, and only if the column itself is being withdrawn, the drop
`)

  for (const name of FNS) {
    const r = byName[name]
    if (!r) {
      parts.push(`\n-- !! ${name} was NOT in the export. Nothing can be restored for it.\n`)
      failures++
      continue
    }
    const sig = r.signature
    parts.push(`
-- ===========================================================================
-- ${name}
-- captured md5(LF) ${r.md5_lf}   ${r.security}   ${r.config}
-- ===========================================================================

${lf(r.definition).replace(/;\s*$/, '')};

alter function ${sig} owner to ${r.owner};
${r.acl_statements && r.acl_statements.trim()
    ? lf(r.acl_statements)
    : `-- proacl was NULL: default privileges. Nothing to re-grant.`}
`)
    if (r.trigger_def && r.trigger_def !== '(none)') {
      const def = lf(r.trigger_def).split('\n')[0].replace(/\s+--\s+enabled:.*$/, '')
      parts.push(`
-- The trigger that calls it. A trigger function restored without its trigger
-- guards nothing. Re-created only if it has gone: dropping and re-creating a
-- live trigger is a change, not a restoration.
do $do$
begin
  if not exists (select 1 from pg_trigger
                  where tgname = 'season_results_match_frozen_plan'
                    and not tgisinternal) then
    execute ${quoteLiteral(def)};
    raise notice '114_ROLLBACK_PRODUCTION: the trigger was missing and has been re-created.';
  else
    raise notice '114_ROLLBACK_PRODUCTION: the trigger is in place; left alone.';
  end if;
end $do$;
`)
    }
  }

  parts.push(`
-- ---------------------------------------------------------------------------
-- WHAT IT PUT BACK. Run this and compare it with the capture, column for
-- column. Every md5 below must equal the md5_lf in the export.
-- ---------------------------------------------------------------------------

select p.proname as name,
       md5(replace(pg_get_functiondef(p.oid), chr(13), '')) as md5_lf_now,
       pg_get_userbyid(p.proowner) as owner,
       coalesce(p.proacl::text, '(null)') as acl,
       case when p.prosecdef then 'SECURITY DEFINER' else 'SECURITY INVOKER' end as security,
       coalesce(array_to_string(p.proconfig, ' | '), '(none)') as config,
       (position('/* 114-1 */' in pg_get_functiondef(p.oid)) > 0
        or position('/* 114-2 */' in pg_get_functiondef(p.oid)) > 0) as still_114
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('apply_rollover', 'season_results_match_frozen_plan')
 order by p.proname;

-- ONLY AFTER THE PRE-114 APPLICATION IS LIVE, and only if the column itself
-- is being withdrawn. This discards measurements that cannot be retaken.
--
-- alter table public.season_results drop column played_under_manager;
`)

  writeFileSync(out, parts.join('\n'))
  console.log(`\nwritten ${out}  (${parts.join('\n').length} chars)`)
  console.log('check it with: npx --yes tsx sim/114-from-capture.ts check <the same csv>\n')
  return failures
}

function quoteLiteral(s: string) {
  return `'${s.replace(/'/g, "''")}'`
}

// ------------------------------------------------------------------- main

const [, , mode, csv, ...rest] = process.argv
if (!mode || !csv || !['check', 'rollback'].includes(mode)) {
  console.error('usage: npx --yes tsx sim/114-from-capture.ts check|rollback <capture.csv> [--out F]')
  process.exit(2)
}
const outAt = rest.indexOf('--out')
const out = outAt >= 0 ? rest[outAt + 1]
  : path.join(path.dirname(csv), '114_ROLLBACK_PRODUCTION.sql')

const n = mode === 'check' ? check(csv) : rollback(csv, out)
process.exit(n === 0 ? 0 : 1)



