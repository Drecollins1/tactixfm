-- Tactix FM: what is on this project now, for the release made of
-- migrations 101 to 101 (finish-matches).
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
  'benchMarker', to_regclass('public.__tactix_test_only')::text,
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
       and p.proname in ('apply_match_fatigue', 'finish_matches', 'restore_lineups')), '[]'::jsonb),
  'columns', coalesce((
    select jsonb_agg(jsonb_build_object(
             'table_name', table_name, 'column_name', column_name)
           order by table_name, column_name)
      from information_schema.columns
     where table_schema = 'public'
       and (table_name, column_name) in (('matches','fatigue_applied'), ('matches','stats_applied'), ('matches','full_time_at'))), '[]'::jsonb),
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
