-- Tactix FM: what is on this project now, for the academy release
-- (migrations 103 and 104).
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
-- WHAT THIS RELEASE NEEDS IT FOR.
--
--   apply_ageing        103 PATCHES the installed text rather than replacing
--                       it, because 034 rewrote it in place and this
--                       repository's 031 is therefore not what is running.
--                       The rollback has to be production's own body, not
--                       031's.
--   set_training_focus  103 replaces it outright (one widened ownership
--                       test). Same reason: the rollback is production's.
--   promote_prospect,   expected to be ABSENT. If they are, their rollback
--   release_prospect    is a drop and not a restore -- which is a fact to
--                       record, not to assume.
--   players RLS         104 adds a RESTRICTIVE policy beside whatever is
--   and its policies    already there. Its rollback is "drop the one policy
--                       this release added", and that is only safe if what
--                       was there before is written down first.
--   the academy columns expected to be ABSENT. 103 adds them.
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
       and p.proname in ('apply_ageing', 'set_training_focus',
                         'promote_prospect', 'release_prospect',
                         'replace_squad', 'apply_rollover')), '[]'::jsonb),
  -- the four columns 103 adds, so their absence is recorded rather than assumed
  'academyColumns', coalesce((
    select jsonb_agg(jsonb_build_object(
             'column_name', column_name, 'data_type', data_type,
             'is_nullable', is_nullable, 'column_default', column_default)
           order by column_name)
      from information_schema.columns
     where table_schema = 'public' and table_name = 'players'
       and column_name in ('academy_club_id', 'from_academy',
                           'academy_promoted_season_id', 'senior_apps_total')), '[]'::jsonb),
  -- everything 104 touches or stands beside
  'playersTable', (
    select jsonb_build_object(
             'rlsEnabled', c.relrowsecurity,
             'rlsForced',  c.relforcerowsecurity,
             'owner',      pg_get_userbyid(c.relowner))
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relname = 'players'),
  'playersPolicies', coalesce((
    select jsonb_agg(jsonb_build_object(
             'name',       p.polname,
             'command',    case p.polcmd when 'r' then 'select' when 'a' then 'insert'
                                         when 'w' then 'update' when 'd' then 'delete'
                                         else 'all' end,
             'kind',       case when p.polpermissive then 'permissive' else 'restrictive' end,
             'roles',      coalesce((select string_agg(r.rolname, ',' order by r.rolname)
                                       from pg_roles r where r.oid = any(p.polroles)), 'PUBLIC'),
             'using',      pg_get_expr(p.polqual, p.polrelid),
             'withCheck',  pg_get_expr(p.polwithcheck, p.polrelid))
           order by p.polname)
      from pg_policy p
     where p.polrelid = 'public.players'::regclass), '[]'::jsonb),
  'playersGrants', coalesce((
    select jsonb_agg(jsonb_build_object('grantee', grantee, 'privilege', privilege_type)
           order by grantee, privilege_type)
      from information_schema.role_table_grants
     where table_schema = 'public' and table_name = 'players'), '[]'::jsonb)
))::text as t),
b64 as (
  -- encode() breaks its output into 76-character lines; they go here
  select replace(encode(convert_to(t, 'UTF8'), 'base64'), chr(10), '') as e from doc)
select n                              as part,
       substr(e, 1 + (n - 1) * 4000, 4000) as chunk
  from b64,
       generate_series(1, ceil(length(e)::numeric / 4000)::int) as n
 order by n;
