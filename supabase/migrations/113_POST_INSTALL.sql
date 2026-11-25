-- 113_POST_INSTALL.sql  --  READ-ONLY.  Every row is a SELECT over catalogue
-- state and 113's own tables.  It creates nothing, writes nothing, stages no
-- fixture and starts no transaction of its own.  Safe at any time.
--
-- WHY IT EXISTS
--
-- 113 was installed on production on 25 November 2026 at 12:23:04 London, and
-- 113_VERIFY_APPLIED.sql returned `>>> ALL CLEAR: yes`.  Two things that file
-- did not cover:
--
--   1. ITS SPLICE LIST HELD THIRTEEN MARKERS, NOT FIFTEEN.  113-12 and 113-13
--      -- the capital rule, spliced into upgrade_stadium and upgrade_training
--      -- were added after that list was written and never added to it.  And
--      the markers it did check were counted across the whole schema rather
--      than inside the function each belongs to.  Section A checks all
--      fifteen, each in its intended function, and section B goes further on
--      the capital pair: the wage_gate call it is supposed to have gained,
--      and the permissions it is supposed to have kept.
--
--   2. IT IS A BEFORE-THE-FIRST-KICKOFF FILE.  `>>> ALL CLEAR` counts rows in
--      match_finances as a STOP, because at install time there must be none.
--      Once real matches kick off there will be preview statements and that
--      verdict will read `NO`.  That is the system working, not a fault.
--      Section C is the check that replaces it: for league matches that have
--      completed since installation, it asks whether the statements that
--      should exist do, whether any of them took anything, and whether
--      anything switched itself on.
--
-- NO TEST DATA.  Section C observes matches that were played by managers in
-- the ordinary course.  If none has completed since installation it says so,
-- and the observation stays pending until one has.
--
-- WHAT GOOD LOOKS LIKE
--
--   A  fifteen of fifteen, each `live, in the intended function`
--   B  both capital functions spliced, calling wage_gate, locked
--   C  `statements missing` 0, every statement `preview`, wages collected 0,
--      arrears added 0, no activation row, no grant, and `C VERDICT` reading
--      either `all accounted for` or `pending -- no qualifying match yet`

with
/* every splice 113 makes, and the function it belongs in */
sp(m, fn) as (values
  ('113-1',   'resolve_forfeit'),
  ('113-2',   'sell_player'),
  ('113-2a',  'sell_player'),
  ('113-3',   'loan_accept'),
  ('113-4',   'loan_accept'),
  ('113-5',   'complete_offer'),
  ('113-6',   'complete_offer'),
  ('113-7',   'buy_player'),
  ('113-8',   'offer_for_star'),
  ('113-9',   'promote_prospect'),
  ('113-10',  'complete_offer'),
  ('113-11',  'apply_ageing'),
  ('113-11a', 'apply_ageing'),
  ('113-12',  'upgrade_stadium'),
  ('113-13',  'upgrade_training')
),
spq as (
  select s.m, s.fn,
    (select count(*) from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = s.fn
        and p.prosrc like '%/* ' || s.m || ' */%')::int as in_fn,
    (select count(*) from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = s.fn)::int as fns,
    (select count(*) from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.prosrc like '%/* ' || s.m || ' */%')::int as anywhere
    from sp s
),
/* the capital pair, in full */
cap(name, marker) as (values
  ('upgrade_stadium', '113-12'), ('upgrade_training', '113-13')
),
capq as (
  select c.name, c.marker,
    (select count(*) from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = c.name)::int as fns,
    coalesce((select p.prosrc like '%/* ' || c.marker || ' */%' from pg_proc p
                join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.proname = c.name), false) as spliced,
    coalesce((select p.prosrc like '%wage_gate%' from pg_proc p
                join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.proname = c.name), false) as gated,
    coalesce((select p.proacl::text from pg_proc p
                join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.proname = c.name),
             'default, which is PUBLIC') as acl,
    coalesce((select p.proacl is null
                     or p.proacl::text like '%anon=%'
                     or p.proacl::text like '%authenticated=%'
                     or p.proacl::text like '%{=X%'
                from pg_proc p
                join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.proname = c.name), true) as reachable
    from cap c
),
/* when 113 went on */
sys as (
  select coalesce((select installed_at from wage_system limit 1),
                  now() + interval '100 years') as installed_at,
         (select count(*) from wage_system)::int as rows_
),
/* league matches that completed after installation, per club, and whether a
   human held that club at kickoff -- the same condition wage_fix_match uses */
due as (
  select m.id as match_id, c.id as club_id, c.name as club_name,
         coalesce(m.started_at, m.match_date) as kicked_off_at,
         m.full_time_at
    from matches m
    join clubs c on c.id = m.home_club_id or c.id = m.away_club_id
   cross join sys
   where m.league_id is not null
     and m.status = 'completed'
     and coalesce(m.started_at, m.match_date) >= sys.installed_at
     and c.claimed_by is not null
),
got as (
  select d.*, f.id as statement_id, f.mode, f.income, f.wages_paid,
         f.unpaid_added, f.settled_at, f.wage_bill
    from due d
    left join match_finances f
      on f.match_id = d.match_id and f.club_id = d.club_id
)

select 'A splice ' || q.m || ' in ' || q.fn as row_kind,
       case when q.fns <> 1 then 'FUNCTION NOT UNIQUE -- STOP'
            when q.in_fn = 1 then 'live, in the intended function'
            when q.in_fn = 0 and q.anywhere > 0
              then 'MARKER IS ELSEWHERE, NOT IN ' || q.fn || ' -- STOP'
            else 'MISSING -- STOP' end as item,
       'in ' || q.fn || ': ' || q.in_fn || ' | anywhere in public: ' || q.anywhere
         || ' | functions named ' || q.fn || ': ' || q.fns as detail
  from spq q
union all
select 'A >>> ALL FIFTEEN SPLICES',
       case when (select count(*) from spq where in_fn = 1 and fns = 1) = 15
            then 'yes, all fifteen live where they belong'
            else 'NO -- STOP' end,
       (select count(*) from spq where in_fn = 1 and fns = 1)::text || ' of 15'
union all
select 'B capital ' || c.name,
       case when c.fns <> 1 then 'NOT EXACTLY ONE FUNCTION -- STOP'
            when not c.spliced then 'MISSING ' || c.marker || ' -- STOP'
            when not c.gated then 'DOES NOT CALL wage_gate -- STOP'
            when c.reachable then 'REACHABLE BY anon OR authenticated -- STOP'
            else 'spliced, calls wage_gate, permissions unchanged' end,
       c.marker || ' | acl ' || c.acl
  from capq c
union all
select 'C installed at (London)',
       case when (select rows_ from sys) = 1 then 'one row'
            else 'wage_system has ' || (select rows_ from sys) || ' rows -- STOP' end,
       to_char((select installed_at from sys) at time zone 'Europe/London',
               'Dy DD Mon YYYY HH24:MI:SS')
union all
select 'C league matches completed since then',
       (select count(distinct match_id) from due)::text || ' match(es)',
       (select count(*) from due)::text || ' club-fixture(s) owed a statement'
union all
select 'C statements missing',
       case when (select count(*) from got where statement_id is null) = 0
            then 'none' else 'MISSING -- STOP' end,
       (select count(*) from got where statement_id is null)::text
         || ' of ' || (select count(*) from got)::text || ' expected'
union all
select 'C missing: ' || g.club_name,
       'no statement -- STOP',
       'match ' || g.match_id::text || ' kicked off '
         || to_char(g.kicked_off_at at time zone 'Europe/London', 'DD Mon HH24:MI')
  from got g where g.statement_id is null
union all
select 'C every statement is a preview',
       case when (select count(*) from got
                   where statement_id is not null and mode <> 'preview') = 0
            then 'yes' else 'A STATEMENT IS CHARGING -- STOP' end,
       (select count(*) from got where statement_id is not null
          and mode = 'preview')::text || ' preview, '
         || (select count(*) from got where statement_id is not null
               and mode <> 'preview')::text || ' other'
union all
select 'C wages collected since install',
       case when coalesce((select sum(wages_paid) from got), 0) = 0
            then 'zero, as it must be' else 'COINS TAKEN -- STOP' end,
       coalesce((select sum(wages_paid)::text from got), '0') || ' coins'
union all
select 'C arrears added since install',
       case when coalesce((select sum(unpaid_added) from got), 0) = 0
            then 'zero, as it must be' else 'ARREARS ADDED -- STOP' end,
       coalesce((select sum(unpaid_added)::text from got), '0') || ' coins'
union all
select 'C income recorded on settled statements',
       coalesce((select count(*) from got where settled_at is not null), 0)::text
         || ' settled',
       'income total ' || coalesce((select sum(income)::text from got), '0')
         || ' | bills shown ' || coalesce((select sum(wage_bill)::text from got), '0')
         || ' (shown, not taken)'
union all
select 'C nothing switched itself on',
       case when (select count(*) from wage_activation) = 0
             and (select count(*) from wage_grants) = 0
            then 'no activation row, no grant'
            else 'SOMETHING IS ON -- STOP' end,
       (select count(*) from wage_activation)::text || ' activation, '
         || (select count(*) from wage_grants)::text || ' grant, '
         || (select count(*) from wage_credits)::text || ' credit, '
         || (select count(*) from wage_ledger)::text || ' ledger row(s)'
union all
select 'C >>> VERDICT',
       case when (select count(*) from due) = 0
              then 'pending -- no qualifying match has completed yet'
            when (select count(*) from got where statement_id is null) = 0
             and (select count(*) from got
                   where statement_id is not null and mode <> 'preview') = 0
             and coalesce((select sum(wages_paid) from got), 0) = 0
             and coalesce((select sum(unpaid_added) from got), 0) = 0
             and (select count(*) from wage_activation) = 0
             and (select count(*) from wage_grants) = 0
              then 'all accounted for'
            else 'NOT CLEAN -- read the STOP rows above' end,
       'league matches completed since installation, per managed club'
union all
select 'D read at (London)',
       to_char(now() at time zone 'Europe/London', 'Dy DD Mon YYYY HH24:MI:SS'), ''
order by 1, 2, 3;
