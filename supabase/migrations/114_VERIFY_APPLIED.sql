-- 114_VERIFY_APPLIED.sql
--
-- READ-ONLY. A single SELECT. Run it straight after 114.
--
-- Every row carries its own verdict in the last column. A verdict that reads
-- FAIL is a FAIL: there is no row here whose failure is cosmetic, and the
-- last row refuses to be green unless all the others are.
--
-- WHAT IT DOES NOT CHECK. It cannot tell you a prize was computed correctly,
-- because 114 computes nothing: the share is counted by the application at
-- the next rollover. sim/prizes-every-position.ts is what proves the
-- arithmetic, against this same schema, on the bench.

with col as (
  select count(*) as n,
         max(case when is_nullable = 'YES' then 1 else 0 end) as nullable,
         max(coalesce(column_default, '-')) as dflt,
         max(data_type) as dt
    from information_schema.columns
   where table_schema = 'public' and table_name = 'season_results'
     and column_name = 'played_under_manager'
),
ar as (
  select replace(pg_get_functiondef(p.oid), chr(13), '') as body
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'apply_rollover'
),
fp as (
  select replace(pg_get_functiondef(p.oid), chr(13), '') as body
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'season_results_match_frozen_plan'
),
checks as (
  select 1 as ord, 'the column exists' as item,
         (select n::text from col) as got, '1' as want
  union all
  select 2, 'it is nullable', (select nullable::text from col), '1'
  union all
  select 3, 'it has no default', (select dflt from col), '-'
  union all
  select 4, 'it is an integer', (select dt from col), 'integer'
  union all
  select 5, 'apply_rollover carries 114-1',
         (select (position('/* 114-1 */' in body) > 0)::text from ar), 'true'
  union all
  select 6, 'it writes the field onto the row',
         (select (position('eligible, played_under_manager)' in body) > 0)::text from ar), 'true'
  union all
  select 7, 'it reads the field out of the plan',
         (select (position('eligible boolean, played_under_manager integer)' in body) > 0)::text
            from ar), 'true'
  union all
  select 8, '114-1 appears once, not twice',
         (select ((length(body) - length(replace(body, '/* 114-1 */', ''))) / 11)::text from ar), '1'
  union all
  select 9, 'the frozen-plan trigger carries 114-2',
         (select (position('/* 114-2 */' in body) > 0)::text from fp), 'true'
  union all
  select 10, 'it compares with is not distinct from',
         (select (position('r.played_under_manager is not distinct from new.played_under_manager'
                   in body) > 0)::text from fp), 'true'
  union all
  select 11, 'it does NOT compare with a bare equals',
         (select (position('and r.played_under_manager = new.played_under_manager'
                   in body) > 0)::text from fp), 'false'
  union all
  select 12, 'the trigger is still attached',
         (select count(*)::text from pg_trigger
           where tgname = 'season_results_match_frozen_plan' and not tgisinternal), '1'
  union all
  -- read through to_jsonb so this file also runs on a database where the
  -- column is missing: then the key is absent and the count is 0 as well,
  -- which row 1 has already failed on.
  select 13, 'NOTHING was backfilled',
         (select count(*)::text from public.season_results s
           where (to_jsonb(s) ->> 'played_under_manager') is not null), '0'
  union all
  select 14, 'the splice helpers are gone again',
         (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('one_def', 'splice_once')), '0'
  union all
  select 15, 'no prize was paid by installing',
         (select count(*)::text from public.seasons
           where is_active = false and aged_at is null), '0'
  union all
  select 16, 'wage charging is still off',
         (select case when exists (select 1 from public.wage_activation)
                      then 'ON' else 'off' end), 'off'
)
select c.ord, c.item, c.got, c.want,
       case when c.got = c.want then 'ok' else 'FAIL' end as verdict
  from checks c
union all
-- Not a gate, a comparison: 114_PREFLIGHT.sql printed this same count before
-- the install. It must not have moved. The install adds a nullable column and
-- touches no row.
select 17, 'season_results rows (compare with the preflight)',
       (select count(*)::text from public.season_results), '(unchanged)', 'note'
union all
select 99, '>>> 114 APPLIED', '', '',
       case when (select count(*) from checks where got <> want) = 0
            then 'YES' else 'NO -- ' ||
                 (select string_agg(ord::text, ', ' order by ord)
                    from checks where got <> want) || ' failed' end
 order by 1;
