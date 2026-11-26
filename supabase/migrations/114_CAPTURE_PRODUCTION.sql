-- 114_CAPTURE_PRODUCTION.sql
--
-- ===========================================================================
-- READ-ONLY.  ONE STATEMENT.  ONE RESULT.
--
-- This file is a single SELECT. It opens no transaction, creates nothing,
-- alters nothing, drops nothing and writes nothing anywhere. It takes ACCESS
-- SHARE on the catalogues only, so it is safe while matches are live and
-- needs no deploy window.
--
-- WHO RUNS IT: Ola, in the Supabase SQL editor, on the PRODUCTION project
-- (wsqkmdopnqsipteswngx), before 114 is installed. It reads. It does not
-- write.
--
-- WHAT TO DO WITH THE RESULT: download the whole grid as CSV and hand it
-- back. Two rows, one per function 114 changes. Keep the file.
-- ===========================================================================
--
-- THE CAPTURE IS THE ROLLBACK.
--
-- 114 edits two installed function bodies IN PLACE. This repository is not a
-- copy of either of them: production's apply_rollover differs from migration
-- 004 in two hand-applied places, and nothing guarantees the frozen-plan
-- trigger is still 075's text to the character either. The only faithful way
-- back is the text that was running before the splice, read out of the
-- database that was running it.
--
-- So this captures more than the body. A function is not restored by its
-- source alone: it has an owner, an ACL, a security setting, a search_path, a
-- volatility and a strictness, and a trigger function has a trigger hanging
-- off it. Any of those put back wrongly is a quiet change, which is the kind
-- that is found later and by somebody else.
--
--   definition            pg_get_functiondef -- the complete CREATE OR REPLACE
--                         including language, options and body, exactly as it
--                         would have to be pasted back
--   identity_args         the signature, so the right overload is replaced and
--                         a DROP (if it ever came to that) names it exactly
--   result_type           what it returns -- a create-or-replace cannot change
--                         this, so a mismatch means the wrong thing is being
--                         restored
--   owner                 pg_get_userbyid(proowner)
--   acl / acl_statements  the raw ACL and the explicit grants that reproduce
--                         it. NULL proacl is not "no access": it means default
--                         privileges, which for a function is EXECUTE to
--                         PUBLIC, and the acl_note column says which it is
--   security              DEFINER or INVOKER
--   config                proconfig, which is where `set search_path` lives
--   volatility / strict / leakproof / parallel
--   trigger_def           pg_get_triggerdef for every trigger that calls it,
--                         with its enabled state, because a trigger function
--                         restored without its trigger guards nothing
--
-- AND THE LINE ENDINGS, which have twice looked like a real difference:
--
--   md5_lf            md5 over the definition with carriage returns stripped
--   md5_as_stored     md5 over it exactly as stored
--   len_as_stored / len_lf / cr_count
--
-- A body pasted into the SQL editor from a Windows checkout keeps CRLF, so
-- md5 taken against a file will never match it. 105 recorded production's
-- apply_rollover at md5(pg_get_functiondef()) = 414d11a641cf342dcd5ee8aa8bba158c
-- on 15 November 2026 and proved it to be the same text LF-normalised. Every
-- comparison 114 makes is over LF-normalised text at BOTH ends, which is what
-- md5_lf is for. md5_as_stored is kept beside it so the difference stays
-- visible instead of being discovered again.
--
-- SELF-IDENTIFYING: `already_114` says whether the body already carries 114's
-- marker, so a capture taken by mistake AFTER the install cannot be filed as a
-- pre-install baseline.
--
-- `create or replace` keeps a function's grants; `drop` loses them. 114
-- splices and 114_ROLLBACK.sql reverse-splices, so no ACL is touched in
-- either direction -- and this capture is how that is checked rather than
-- assumed.

select
  -- ---- which function, and when this was read ----------------------------
  row_number() over (order by p.proname)                    as ord,
  p.proname                                                 as name,
  pg_get_function_identity_arguments(p.oid)                 as identity_args,
  'public.' || p.proname || '(' ||
    pg_get_function_identity_arguments(p.oid) || ')'         as signature,
  pg_get_function_result(p.oid)                             as result_type,
  l.lanname                                                 as language,
  current_database()                                        as database,
  now()                                                     as captured_at,

  -- ---- ownership, permissions, security ---------------------------------
  pg_get_userbyid(p.proowner)                               as owner,
  coalesce(p.proacl::text, '(null)')                        as acl,
  case when p.proacl is null
       then 'proacl is NULL: DEFAULT PRIVILEGES, which for a function is '
            'EXECUTE to PUBLIC. Restoring it means leaving the ACL alone, '
            'not issuing the grants below.'
       else 'proacl is explicit; the statements in acl_statements reproduce '
            'it exactly.' end                               as acl_note,
  (select coalesce(string_agg(
            'grant ' || lower(a.privilege_type) || ' on function public.'
              || p.proname || '(' || pg_get_function_identity_arguments(p.oid)
              || ') to ' || case when a.grantee = 0 then 'public'
                                 else quote_ident(pg_get_userbyid(a.grantee)) end
              || case when a.is_grantable then ' with grant option' else '' end
              || ';',
            chr(10) order by a.grantee, a.privilege_type), '')
     from aclexplode(p.proacl) a)                           as acl_statements,
  case when p.prosecdef then 'SECURITY DEFINER' else 'SECURITY INVOKER' end
                                                            as security,
  coalesce(array_to_string(p.proconfig, ' | '), '(none)')   as config,
  case p.provolatile when 'i' then 'immutable' when 's' then 'stable'
                     else 'volatile' end                    as volatility,
  p.proisstrict                                             as is_strict,
  p.proleakproof                                            as leakproof,
  case p.proparallel when 's' then 'safe' when 'r' then 'restricted'
                     else 'unsafe' end                      as parallel,

  -- ---- the triggers that call it ----------------------------------------
  (select coalesce(string_agg(
            pg_get_triggerdef(t.oid) || '   -- enabled: ' || t.tgenabled::text,
            chr(10) order by t.tgname), '(none)')
     from pg_trigger t
    where t.tgfoid = p.oid and not t.tgisinternal)          as trigger_def,

  -- ---- line endings, and the two fingerprints ---------------------------
  md5(replace(pg_get_functiondef(p.oid), chr(13), ''))      as md5_lf,
  md5(pg_get_functiondef(p.oid))                            as md5_as_stored,
  length(pg_get_functiondef(p.oid))                         as len_as_stored,
  length(replace(pg_get_functiondef(p.oid), chr(13), ''))   as len_lf,
  length(pg_get_functiondef(p.oid))
    - length(replace(pg_get_functiondef(p.oid), chr(13), '')) as cr_count,

  -- ---- has 114 already run here? ----------------------------------------
  (position('/* 114-1 */' in pg_get_functiondef(p.oid)) > 0
   or position('/* 114-2 */' in pg_get_functiondef(p.oid)) > 0)
                                                            as already_114,

  -- ---- the body itself, last, because it is the long one ----------------
  pg_get_functiondef(p.oid)                                 as definition

from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
join pg_language  l on l.oid = p.prolang
where n.nspname = 'public'
  and p.proname in ('apply_rollover', 'season_results_match_frozen_plan')
order by p.proname;
