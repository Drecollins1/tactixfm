-- 113_PURGE.sql
--
-- DESTROY THE WAGE RECORDS. This is not a rollback.
--
-- WHO RUNS IT: Ola, and only on a separate, explicit approval that says so.
-- IT WRITES, AND WHAT IT WRITES CANNOT BE UNDONE.
--
-- ===========================================================================
-- READ THIS BEFORE YOU RUN IT
-- ===========================================================================
--
-- 113_WITHDRAW.sql is the rollback. It stops wages, restores every function
-- body to the captured production text, removes every restriction, and KEEPS
-- the records. If what you want is "take wages back out", that is the file,
-- and you should not be reading this one.
--
-- THIS FILE PERMANENTLY DELETES:
--
--   * every wage statement, including the settled figures each manager was
--     shown in his match-finance pop-up
--   * every arrear, and therefore the only evidence of what anybody owed
--   * the record of every coin of wages collected
--   * the record of the launch grant: who received it, how much, and how it
--     was calculated
--   * every hardship episode and every relief total
--   * the ledger and the claims, which is the audit trail
--   * the anomaly log
--
-- AFTER THIS THERE IS NO WAY TO COMPUTE A FINANCIAL CORRECTION, because the
-- figures a correction would be computed from are the figures this deletes.
-- If there is any chance that grants or collected wages will need to be put
-- right, DO NOT RUN THIS.
--
-- IT DOES NOT RETURN ANY COINS TO ANYBODY. Grants already paid stay paid.
-- Wages already collected stay collected. Deleting the record of a charge is
-- not the same as reversing it, and this file does neither.
--
-- RUN 113_WITHDRAW.sql FIRST. This refuses otherwise, because dropping the
-- tables while the spliced function bodies are still installed would leave
-- every charge path referring to tables that no longer exist -- and the first
-- league match to finish would fail.
--
-- ===========================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. IT REFUSES UNLESS SOMEBODY SAYS THE WORDS
--
-- Two conditions, and neither can be met by accident:
--
--   * the withdrawal must already have been run, so the application cannot
--     be left pointing at tables that are about to go
--   * the person running it must set tactix.purge_wages to the exact phrase
--     below, in the same session, which is not something a stray paste does
--
-- To run it, send this first, on its own:
--
--   select set_config('tactix.purge_wages',
--                     'yes, destroy the wage records', false);
-- ---------------------------------------------------------------------------

do $do$
declare
  v_said   text := coalesce(current_setting('tactix.purge_wages', true), '');
  v_splice integer;
  v_fn     text;
begin
  if to_regclass('public.wage_system') is null then
    raise exception '113_PURGE: there is no wage_system here. Nothing to purge.';
  end if;

  if (select withdrawn_at from public.wage_system) is null then
    raise exception
      '113_PURGE: wages have NOT been withdrawn on this database. Run '
      '113_WITHDRAW.sql first -- dropping these tables while the spliced '
      'function bodies are installed would break the next match to finish.';
  end if;

  /**
   * AND THE WITHDRAWAL IS CHECKED AS A FACT, NOT AS A CLAIM.
   *
   * withdrawn_at is a column somebody can set. The bench showed what that
   * is worth: with it set by hand and 113 still fully installed, this file
   * cheerfully dropped the tables out from under ten spliced function
   * bodies, and the next league match to finish would have failed. So the
   * condition is the thing itself -- no body still carries a 113 marker, and
   * the functions that charge are gone.
   */
  select count(*) into v_splice
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosrc like '%/* 113-%';
  if v_splice > 0 then
    raise exception
      '113_PURGE: % function bodies still carry a 113 splice, so 113 is '
      'STILL INSTALLED whatever withdrawn_at says. Run 113_WITHDRAW.sql '
      'first.', v_splice;
  end if;

  foreach v_fn in array array[
    'public.wage_settle_match(uuid)',
    'public.wage_settle_credit(text,uuid,uuid,integer,text,uuid)',
    'public.wage_spend_block(uuid,integer,boolean)',
    'public.activate_wages(text)'] loop
    if to_regprocedure(v_fn) is not null then
      raise exception
        '113_PURGE: % still exists, so 113 is STILL INSTALLED whatever '
        'withdrawn_at says. Run 113_WITHDRAW.sql first.', v_fn;
    end if;
  end loop;

  if exists (select 1 from pg_trigger
              where tgname in ('matches_wage_fix',
                               'wage_writeoff_on_manager_delete')
                and not tgisinternal) then
    raise exception
      '113_PURGE: 113''s triggers are still installed. Run '
      '113_WITHDRAW.sql first.';
  end if;

  if v_said <> 'yes, destroy the wage records' then
    raise exception
      '113_PURGE: refused. This permanently deletes every wage statement, '
      'arrear, grant record, hardship episode and ledger row, and nothing '
      'can rebuild them. If that is really what is approved, run: '
      'select set_config(''tactix.purge_wages'', '
      '''yes, destroy the wage records'', false);  and then this file again.';
  end if;
end $do$;

-- ---------------------------------------------------------------------------
-- 2. WHAT IS ABOUT TO GO, COUNTED, SO IT IS IN THE SESSION LOG
-- ---------------------------------------------------------------------------

do $do$
declare
  v_st integer; v_arr bigint; v_paid bigint; v_gr bigint; v_ep integer;
begin
  select count(*), coalesce(sum(unpaid_added), 0), coalesce(sum(wages_paid), 0)
    into v_st, v_arr, v_paid from public.match_finances;
  select coalesce(sum(amount), 0) into v_gr from public.wage_grants;
  select count(*) into v_ep from public.wage_protection;
  raise notice '113_PURGE: deleting % statements, % charged in arrears, '
    '% collected in wages, % paid in grants, % hardship episodes. '
    'None of those coins moves.', v_st, v_arr, v_paid, v_gr, v_ep;
end $do$;

-- ---------------------------------------------------------------------------
-- 3. THE TRIGGER, THEN THE TABLES, THEN THE FUNCTIONS
--
-- THAT ORDER, AND THE BENCH SETTLED IT. Dropping the functions first fails:
-- match_finances_immutable() is depended on by the trigger that calls it, and
-- Postgres refuses. So the trigger goes, then the tables -- wage_ledger first,
-- because it points at match_finances and at wage_credits -- and the
-- functions last, when nothing is left that could be reading them.
-- ---------------------------------------------------------------------------

drop trigger if exists match_finances_immutable on public.match_finances;

drop table if exists public.wage_ledger;
drop table if exists public.wage_credits;
drop table if exists public.match_finances;
drop table if exists public.wage_protection;
drop table if exists public.wage_grants;
drop table if exists public.wage_anomaly;
drop table if exists public.wage_activation;
drop table if exists public.wage_system;

drop function if exists public.wage_activation_blocker();
drop function if exists public.wage_expected_statements(timestamptz);
drop function if exists public.wage_fixtures_since(timestamptz);
drop function if exists public.wage_readiness();
drop function if exists public.wage_window_blocker();
drop function if exists public.wage_integrity_blocker();
drop function if exists public.wage_rollover_gate(timestamptz);
drop function if exists public.wage_debt_of(uuid);
drop function if exists public.wage_threshold_bill(uuid);
drop function if exists public.wage_outstanding(uuid, uuid);
drop function if exists public.wage_regime_of(uuid);
drop function if exists public.wage_protected(uuid);
drop function if exists public.wage_has_borrowed(uuid);
drop function if exists public.wage_buffer_bills();
drop function if exists public.wage_delta_of(uuid, uuid);
drop function if exists public.wage_bill_of(uuid, text);
drop function if exists public.wage_own_bill_of(uuid, text);
drop function if exists public.wage_squad_count(uuid);
drop function if exists public.wage_club_tier(uuid);
drop function if exists public.wage_of(integer, integer, text);
drop function if exists public.wage_tier_avg(text);
drop function if exists public.wage_tier_mult(text);
drop function if exists public.wage_base();
drop function if exists public.match_finances_immutable();

-- ---------------------------------------------------------------------------
-- 4. NOTHING OF IT IS LEFT
-- ---------------------------------------------------------------------------

select 'tables remaining' as item,
       count(*)::text as value
  from pg_class
 where relname in ('wage_activation','match_finances','wage_credits',
                   'wage_ledger','wage_grants','wage_protection',
                   'wage_system','wage_anomaly')
union all
select 'wage functions remaining',
       count(*)::text from pg_proc p join pg_namespace n
         on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname like 'wage%'
union all
select 'bodies still mentioning a 113 splice',
       count(*)::text from pg_proc p join pg_namespace n
         on n.oid = p.pronamespace
        where n.nspname = 'public' and p.prosrc like '%/* 113-%';

commit;
