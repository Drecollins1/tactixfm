-- 113_AFTER_FAILURE.sql  --  READ-ONLY.  Nothing here writes, creates, drops
-- or terminates anything.  Every row is a SELECT over catalogue and statistics
-- views.  Safe to run at any time, in or out of a release window.
--
-- WHY IT EXISTS
--
-- On 25 November 2026 at 10:10 London time, 113_DRY_RUN.sql failed on
-- production at its FIRST splice:
--
--   ERROR: P0001: 113: expected "  return jsonb_build_object(
--       'claimed', true," exactly once in resolve_forfeit, found 0
--   CONTEXT: PL/pgSQL function splice_once(text,text,text,text) line 25
--            at RAISE / PL/pgSQL function inline_code_block line 4
--
-- The file opens with BEGIN and ends with ROLLBACK, and the error aborted the
-- transaction.  That is a strong expectation that nothing was kept -- it is
-- NOT proof.  An error seen from one connection, and objects that look
-- unchanged from another, establish neither that the writing transaction has
-- ended nor that it left nothing.  This file gathers what can actually be
-- established from the catalogue and from backend activity, and says plainly
-- what it cannot.
--
-- WHAT EACH SECTION SETTLES
--
--   1 NAMES        all 39 names 113 creates must still be free.
--   2 UNAPPLIED    wage_activation absent, no 113 splice marker anywhere in
--                  any function body, 113's two build helpers gone, and no
--                  stray wage_ object.  A partial commit would show here even
--                  if the twelve bodies happened to look right.
--   3 BASELINES    the twelve captured bodies, md5 over LF-normalised text.
--   4 TRANSACTIONS backends, their state, whether any holds an open
--                  transaction or an assigned xid, prepared transactions, the
--                  oldest transaction on the server, every ungranted lock
--                  request and who is blocking it, every lock on a public
--                  object stronger than ordinary reads and writes, and
--                  whether this role can see other sessions at all.  READ THE
--                  CAVEAT PRINTED IN THAT SECTION BEFORE DRAWING A
--                  CONCLUSION.
--   5 READ AT      London and UTC.
--
-- BEFORE RUNNING: set the editor's row limit to "No limit".  The default 100
-- would silently cut the result, and a cut CSV is worse than none.
--
-- WHAT IT DOES NOT DO: it does not terminate a backend, cancel a query or
-- touch a row.  If section 4 shows something holding a transaction open, that
-- is a decision for Ola, not for this file.

with
base(name, args, md5_lf) as (values
  ('apply_ageing',     'p_plan jsonb',
     '28888dfdb9efebdccd7e17e5b0eebb5a'),
  ('buy_player',       'p_manager uuid, p_player uuid, p_expected integer',
     'd7dd86e0e52786cb483759adc9be6a23'),
  ('complete_offer',   'p_offer uuid',
     'f8c7e90d9683d6808cb952a8517a3033'),
  ('finish_matches',   '',
     '8494827a974c85108907afe04f19e3db'),
  ('loan_accept',      'p_loan uuid, p_expect_owner uuid',
     '9a8ca8d33d8ed129dccc179e07e249e9'),
  ('offer_for_star',   'p_manager uuid, p_player uuid, p_offer integer',
     'e3a96fd493ec7fcad8c99b12f4acce89'),
  ('promote_prospect', 'p_manager uuid, p_player uuid',
     'f1ab26c49f18985f01b46c5608669260'),
  ('resolve_forfeit',  'p_match uuid, p_side text',
     'e989fd1b473e9c2bdabfae410bfc3908'),
  ('respond_offer',    'p_manager uuid, p_offer uuid, p_action text, p_counter integer',
     'd7b1b4e31bf8b557012a646e8c598b01'),
  ('sell_player',      'p_manager uuid, p_player uuid, p_expected integer',
     '7f8db34ae853df72d708b7fe144f5c1f'),
  /* captured 24 November 2026 by 113_CAPTURE_CAPITAL.sql */
  ('upgrade_stadium',  'p_manager uuid',
     'b679e90879a16827300e5f0e2bec07ea'),
  ('upgrade_training', 'p_manager uuid',
     '29d383b0ff591b89e71b26ae7738d418')
),
based as (
  select b.name, b.args,
    coalesce((select md5(replace(p.prosrc, chr(13), ''))
                from pg_proc p
                join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.proname = b.name
                 and pg_get_function_arguments(p.oid) = b.args),
             '(missing)') as now_md5,
    b.md5_lf
    from base b
),
mine(kind, name) as (values
  ('table',    'wage_activation'),
  ('table',    'wage_system'),
  ('table',    'match_finances'),
  ('table',    'wage_credits'),
  ('table',    'wage_ledger'),
  ('table',    'wage_grants'),
  ('table',    'wage_protection'),
  ('table',    'wage_anomaly'),
  ('function', 'wage_base'),
  ('function', 'wage_tier_mult'),
  ('function', 'wage_tier_avg'),
  ('function', 'wage_of'),
  ('function', 'wage_bill_of'),
  ('function', 'wage_own_bill_of'),
  ('function', 'wage_squad_count'),
  ('function', 'wage_club_tier'),
  ('function', 'wage_outstanding'),
  ('function', 'wage_regime_of'),
  ('function', 'wage_debt_of'),
  ('function', 'wage_threshold_bill'),
  ('function', 'wage_protected'),
  ('function', 'wage_has_borrowed'),
  ('function', 'wage_entry_block'),
  ('function', 'wage_buffer_bills'),
  ('function', 'wage_protection_step'),
  ('function', 'wage_spend_block'),
  ('function', 'wage_gate'),
  ('function', 'wage_delta_of'),
  ('function', 'wage_settle_credit'),
  ('function', 'wage_write_off_regime'),
  ('function', 'wage_writeoff_on_manager_delete'),
  ('function', 'wage_fix_match'),
  ('function', 'wage_settle_match'),
  ('function', 'activate_wages'),
  ('function', 'match_finances_immutable'),
  ('function', 'matches_wage_fix'),
  ('trigger',  'match_finances_immutable'),
  ('trigger',  'matches_wage_fix'),
  ('trigger',  'wage_writeoff_on_manager_delete')
),
taken as (
  select m.kind, m.name,
    case m.kind
      when 'function' then (select count(*) from pg_proc
                             where pronamespace = 'public'::regnamespace
                               and proname = m.name)
      when 'trigger' then (select count(*) from pg_trigger
                            where tgname = m.name and not tgisinternal)
      else (select count(*) from pg_class c
             join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relname = m.name)
    end::int as there
    from mine m
),
/* every backend the server can see, as it is at this instant */
act as (
  select a.pid, a.datname, a.usename, a.application_name, a.state,
         a.backend_xid, a.backend_xmin, a.xact_start, a.state_change,
         a.backend_type, a.query,
         a.pid = pg_backend_pid() as is_me
    from pg_stat_activity a
)

select '1 NAMES' as row_kind,
       case when (select count(*) from taken where there > 0) = 0
            then 'all free' else 'TAKEN -- STOP' end as item,
       (select count(*) from taken where there > 0)::text
         || ' of 39 names already exist' as detail
union all
select '1 name taken: ' || t.kind || ' ' || t.name, 'PRESENT -- STOP', t.there::text
  from taken t where t.there > 0
union all
select '2 wage_activation',
       case when to_regclass('public.wage_activation') is null
            then 'absent, 113 not applied' else 'PRESENT -- STOP' end,
       coalesce(to_regclass('public.wage_activation')::text, '(no such relation)')
union all
select '2 splice marker in any function body',
       case when (select count(*) from pg_proc p
                    join pg_namespace n on n.oid = p.pronamespace
                   where n.nspname = 'public'
                     and p.prosrc like '%' || chr(47) || chr(42) || ' 113-%') = 0
            then 'none, nothing was spliced' else 'FOUND -- STOP' end,
       (select count(*)::text from pg_proc p
          join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public'
           and p.prosrc like '%' || chr(47) || chr(42) || ' 113-%')
         || ' function body(ies) carry a 113 marker'
union all
select '2 build helpers 113 creates then drops',
       case when (select count(*) from pg_proc p
                    join pg_namespace n on n.oid = p.pronamespace
                   where n.nspname = 'public'
                     and p.proname in ('splice_once','one_def')) = 0
            then 'gone, as they should be' else 'LEFT BEHIND -- STOP' end,
       (select count(*)::text from pg_proc p
          join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public'
           and p.proname in ('splice_once','one_def'))
         || ' of splice_once, one_def present'
union all
select '2 stray wage_ objects of any kind',
       case when (select count(*) from pg_class c
                    join pg_namespace n on n.oid = c.relnamespace
                   where n.nspname = 'public' and c.relname like 'wage\_%')
               + (select count(*) from pg_proc p
                    join pg_namespace n on n.oid = p.pronamespace
                   where n.nspname = 'public' and p.proname like 'wage\_%') = 0
            then 'none' else 'PRESENT -- STOP' end,
       (select count(*)::text from pg_class c
          join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relname like 'wage\_%')
         || ' relation(s), '
         || (select count(*)::text from pg_proc p
               join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname like 'wage\_%')
         || ' function(s)'
union all
select '3 base: ' || b.name || '(' || b.args || ')',
       case when b.now_md5 = b.md5_lf then 'same' else 'DIFFERS -- STOP' end,
       b.now_md5
  from based b
union all
select '3 base: all twelve',
       case when count(*) = 12 then 'same' else 'STOP' end,
       count(*)::text || ' of 12 match the captured production bodies'
  from based where now_md5 = md5_lf
union all
select '4 other backends with a transaction open',
       case when (select count(*) from act
                   where not is_me and xact_start is not null) = 0
            then 'none' else 'PRESENT -- read the rows' end,
       (select count(*)::text from act where not is_me and xact_start is not null)
         || ' backend(s) report xact_start'
union all
select '4 other backends idle in transaction',
       case when (select count(*) from act
                   where not is_me and state like 'idle in transaction%') = 0
            then 'none' else 'PRESENT -- read the rows' end,
       (select count(*)::text from act
         where not is_me and state like 'idle in transaction%') || ' backend(s)'
union all
select '4 other backends holding an assigned xid',
       case when (select count(*) from act
                   where not is_me and backend_xid is not null) = 0
            then 'none, so nothing else has written and not finished'
            else 'PRESENT -- read the rows' end,
       (select count(*)::text from act where not is_me and backend_xid is not null)
         || ' backend(s)'
union all
select '4 prepared transactions',
       case when (select count(*) from pg_prepared_xacts) = 0
            then 'none' else 'PRESENT -- STOP' end,
       (select count(*)::text from pg_prepared_xacts) || ' two-phase transaction(s)'
union all
select '4 oldest transaction on the server',
       coalesce((select to_char(min(xact_start) at time zone 'Europe/London',
                                'DD Mon HH24:MI:SS') from act
                  where xact_start is not null), 'none at all'),
       coalesce((select 'open for ' || (now() - min(xact_start))::text from act
                  where xact_start is not null),
                'no backend has a transaction open, this query included')
union all
select '4 backend ' || a.pid::text || case when a.is_me then ' (THIS QUERY)' else '' end,
       coalesce(a.state, '(no state)')
         || coalesce(' / xid ' || a.backend_xid::text, ' / no xid'),
       'db ' || coalesce(a.datname, '-')
         || ' | user ' || coalesce(a.usename, '-')
         || ' | app ' || coalesce(nullif(a.application_name, ''), '-')
         || ' | type ' || coalesce(a.backend_type, '-')
         || ' | xact_start '
         || coalesce(to_char(a.xact_start at time zone 'Europe/London',
                             'DD Mon HH24:MI:SS'), '(none)')
         || ' | last state change '
         || coalesce(to_char(a.state_change at time zone 'Europe/London',
                             'DD Mon HH24:MI:SS'), '(none)')
         || ' | '
         || coalesce(nullif(replace(replace(left(a.query, 70), chr(10), ' '),
                                    chr(13), ' '), ''), '(no query text)')
  from act a
 where a.backend_type = 'client backend' or a.xact_start is not null
union all
select '4 lock waits right now',
       case when (select count(*) from pg_locks where not granted) = 0
            then 'none, nothing is blocked' else 'BLOCKED -- read the rows' end,
       (select count(*)::text from pg_locks where not granted)
         || ' ungranted lock request(s)'
union all
select '4 lock wait: pid ' || l.pid::text,
       l.mode || ' on ' || coalesce(c.relname, l.locktype),
       'blocked by pid(s) '
         || coalesce(nullif(array_to_string(pg_blocking_pids(l.pid), ', '), ''), '-')
  from pg_locks l
  left join pg_class c on c.oid = l.relation
 where not l.granted
union all
select '4 heavy locks held by other backends on public objects',
       case when (select count(*) from pg_locks l
                    join pg_class c on c.oid = l.relation
                    join pg_namespace n on n.oid = c.relnamespace
                   where n.nspname = 'public' and l.granted
                     and l.pid <> pg_backend_pid()
                     and l.mode in ('AccessExclusiveLock','ExclusiveLock',
                                    'ShareRowExclusiveLock','ShareLock',
                                    'ShareUpdateExclusiveLock')) = 0
            then 'none' else 'PRESENT -- read the rows' end,
       (select count(*)::text from pg_locks l
          join pg_class c on c.oid = l.relation
          join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and l.granted
           and l.pid <> pg_backend_pid()
           and l.mode in ('AccessExclusiveLock','ExclusiveLock',
                          'ShareRowExclusiveLock','ShareLock',
                          'ShareUpdateExclusiveLock'))
         || ' lock(s) stronger than ordinary reads and writes'
union all
select '4 heavy lock: pid ' || l.pid::text || ' on ' || c.relname,
       l.mode,
       'backend state '
         || coalesce((select a.state from act a where a.pid = l.pid), '(unknown)')
         || ' | xact_start '
         || coalesce((select to_char(a.xact_start at time zone 'Europe/London',
                                     'DD Mon HH24:MI:SS')
                        from act a where a.pid = l.pid), '(none)')
  from pg_locks l
  join pg_class c on c.oid = l.relation
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and l.granted
   and l.pid <> pg_backend_pid()
   and l.mode in ('AccessExclusiveLock','ExclusiveLock',
                  'ShareRowExclusiveLock','ShareLock',
                  'ShareUpdateExclusiveLock')
union all
select '4 visibility of other sessions',
       case when (select rolsuper from pg_roles where rolname = current_user)
            then 'superuser, full view of every backend'
            when pg_has_role(current_user, 'pg_read_all_stats', 'MEMBER')
            then 'pg_read_all_stats, full view of every backend'
            else 'LIMITED -- other users state and query text may be hidden' end,
       'current_user ' || current_user || ' | '
         || (select count(*)::text from act
              where not is_me and backend_type = 'client backend'
                and query is null)
         || ' client backend(s) show no query text'
union all
select '4 CAVEAT -- read this before concluding',
       'what section 4 can and cannot establish',
       'pg_stat_activity reports backends AS THEY ARE NOW. If the editor'
       || ' connection that ran the dry run has since been returned to the'
       || ' pooler, reset or closed, its transaction ended with it and no row'
       || ' here will name it. So: rows showing an open transaction are'
       || ' positive evidence that something is still open; the ABSENCE of'
       || ' rows is consistent with the transaction having ended, but does'
       || ' not by itself identify the original session or prove when it'
       || ' ended. Sections 1, 2 and 3 are the durable evidence: they read'
       || ' committed catalogue state, and an uncommitted transaction cannot'
       || ' have changed what they see.'
union all
select '5 read at (London)', to_char(now() at time zone 'Europe/London',
                                     'Dy DD Mon YYYY HH24:MI:SS'), ''
union all
select '5 read at (UTC)', to_char(now() at time zone 'UTC',
                                  'Dy DD Mon YYYY HH24:MI:SS'), ''
order by 1, 2;
