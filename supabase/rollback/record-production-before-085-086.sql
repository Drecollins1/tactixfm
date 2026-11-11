-- Tactix FM -- RECORD PRODUCTION BEFORE 085 AND 086.
--
-- WHO RUNS IT: Ola.  WHERE: the Supabase SQL editor on the PRODUCTION project
-- wsqkmdopnqsipteswngx.  WHAT IT DOES: reads only. Six selects. No insert,
-- update, delete, alter, create, drop or grant anywhere in this file.
--
-- WHY BY HAND. sim/apply-to-bench.ts records a schema before it changes it,
-- but it is bench-guarded by design and refuses a production connection before
-- it dials one. There is no production harness and this file is deliberately
-- not one.
--
-- WHAT TO KEEP. Query 5's single cell is the artifact: the full text of every
-- function 085 and 086 replace, as production actually holds it. Save it to a
-- file before anything is applied. Without it the only way back is this
-- repository's history, which is a different thing from what is running --
-- see supabase/rollback/085-086-rollback-from-repo.sql, which is built from
-- that history and is therefore a candidate, not the rollback.
--
-- ALREADY DONE, 11 November 2026, read-only over PostgREST with the service
-- key, so queries 3 and 6 are a re-check rather than a first look:
--   * columns      -- only players.pitch_slot present. 087 applied; 085 and
--                     086 absent, every one of their nine columns 42703.
--   * signatures   -- save_advance ELEVEN arguments, matching 052 by name and
--                     type; finish_matches(); apply_match_fatigue(uuid);
--                     resolve_forfeit and awarded_from not present.
-- Re-run 3 and 6 immediately before applying anyway: they are cheap, and the
-- thing they guard against is the schema having moved since.


-- 1. THE DEFINITIONS ABOUT TO BE REPLACED -------------------------------------
--
-- Expect FOUR rows: archive_match, save_advance (eleven arguments),
-- finish_matches, apply_match_fatigue.
--
-- resolve_forfeit and awarded_from are new in this release and should return
-- NOTHING. If either already exists, STOP -- production is not in the state
-- the deployment plan assumes, and the plan needs revisiting before use.

select p.oid::regprocedure as signature,
       pg_get_functiondef(p.oid) as definition
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('archive_match', 'save_advance', 'finish_matches',
                     'apply_match_fatigue', 'resolve_forfeit', 'awarded_from')
 order by 1;


-- 2. THE PRIVILEGES ON THEM ---------------------------------------------------
--
-- "create or replace" keeps a function's grants; "drop" then "create" loses
-- them. 086 DROPS save_advance -- it has to, because the new twelfth parameter
-- would otherwise leave two overloads and an ambiguous eleven-argument call --
-- and re-grants it afterwards. A rollback of that one function has to re-grant
-- it too, which is why the ACL is recorded and not just the body.
--
-- Expect service_role=X on save_advance, finish_matches and
-- apply_match_fatigue, and a null or default acl on archive_match, which is a
-- trigger function nothing calls directly.

select p.oid::regprocedure as signature,
       coalesce(p.proacl::text, '(default: owner only)') as acl
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('archive_match', 'save_advance', 'finish_matches',
                     'apply_match_fatigue')
 order by 1;


-- 3. THE COLUMNS, WHICH ALSO CONFIRMS 087 -------------------------------------
--
-- Expect EXACTLY ONE ROW: players.pitch_slot. That is 087 present and 085 and
-- 086 absent. Any other row means the schema already differs from the plan's
-- assumption.

select table_name, column_name, data_type, is_nullable, column_default
  from information_schema.columns
 where table_schema = 'public'
   and (table_name, column_name) in (
     ('matches', 'forfeit'), ('matches', 'abandoned'),
     ('matches', 'awarded_home'), ('matches', 'awarded_away'),
     ('match_archive', 'forfeit'), ('match_archive', 'abandoned_minute'),
     ('match_archive', 'awarded_home'), ('match_archive', 'awarded_away'),
     ('league_clubs', 'forfeited'), ('players', 'pitch_slot'))
 order by 1, 2;


-- 4. THE ARCHIVE TRIGGER ------------------------------------------------------
--
-- Neither migration creates or drops a trigger; both only replace the function
-- the trigger has called since 048. This records that that is still true, so a
-- rollback knows it has nothing to restore here.

select tgname,
       tgrelid::regclass as on_table,
       pg_get_triggerdef(oid) as def
  from pg_trigger
 where not tgisinternal
   and tgfoid = 'public.archive_match'::regproc;


-- 5. THE ARTIFACT -- ONE CELL, SAVE IT TO A FILE ------------------------------
--
-- The same four definitions as query 1, concatenated into a script that will
-- restore them, with each function's recorded ACL carried beside it as a
-- comment. Copy the single cell into
-- 085-086-rollback-from-production-<date>.sql and keep it with the deploy.
--
-- chr(10) rather than an escaped newline so the file can be pasted into any
-- client without standard_conforming_strings mattering.

select string_agg(
         '-- ' || p.oid::regprocedure || chr(10)
         || '-- recorded acl: '
         || coalesce(p.proacl::text, '(default: owner only)') || chr(10)
         || pg_get_functiondef(p.oid) || ';',
         chr(10) || chr(10) order by p.proname
       ) as restore_script
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('archive_match', 'save_advance', 'finish_matches',
                     'apply_match_fatigue');


-- 6. THE MOMENT TO APPLY ------------------------------------------------------
--
-- The scheduler runs /api/simulate-due every minute and matches are played in
-- six-minute batches, so there is a live window for most of the day. Run this
-- immediately before applying, and again immediately before merging: apply
-- ONLY while it returns nothing.
--
-- save_advance is replaced by 086, and a match mid-advance is the one case
-- where replacing it in flight could lose a six-minute block of play. Between
-- rounds it cannot.

select id, status, match_date
  from matches
 where status = 'live'
 order by match_date;
