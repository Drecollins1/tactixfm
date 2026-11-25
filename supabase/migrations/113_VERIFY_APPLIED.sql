-- VERIFY 113 APPLIED -- read-only. Run this on PRODUCTION straight after
-- 113_players_are_paid_wages.sql, and read every row.
--
-- NOT A MIGRATION. One statement, one grid, every row a select. It charges
-- nobody and switches nothing on.
--
-- THE ONE ROW THAT MATTERS MOST IS `>>> CHARGING`. It must read
-- `no -- display only`. Applying 113 does NOT begin wages: it installs them
-- switched off, so that from today every league match records and shows its
-- bill and takes nothing. Wages begin when somebody runs activate_wages(),
-- which is a separate approval and a separate day. If this row says anything
-- else, stop and find out who ran it.
--
-- WHAT TO LOOK FOR
--
--   >>> CHARGING          `no -- display only`
--   >>> ALL CLEAR         `yes`. It is the summary of every STOP below.
--   eight tables          all `there`, all `rls on`, all `locked`
--   the splices           fifteen markers, all `live`
--   the capital pair      upgrade_stadium and upgrade_training, each
--                         `spliced, calls wage_gate, permissions unchanged`
--   the triggers          three, all `there`
--   locked down           zero functions reachable by anon or authenticated
--   the arithmetic        the rate is 22, a wage is a whole number, and one
--                         win buys the same number of matchdays at every
--                         tier -- which is the property the whole design
--                         rests on and the one thing a bad deploy of
--                         player_price would break silently
--   nothing happened yet  no statement, no claim, no ledger row, no grant,
--                         no episode, no anomaly. 113 creates no data.
--   the first statement   how many clubs will get one at the next kickoff,
--                         and what the biggest and smallest bills are. For
--                         the record, and so the first pop-up has a number
--                         to be compared against.

with
tabs(t) as (values
  ('wage_activation'),('wage_system'),('match_finances'),('wage_credits'),
  ('wage_ledger'),('wage_grants'),('wage_protection'),('wage_anomaly')
),
tab as (
  select t,
    (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname='public' and c.relname = t)::int as there,
    coalesce((select c.relrowsecurity from pg_class c
                join pg_namespace n on n.oid = c.relnamespace
               where n.nspname='public' and c.relname = t), false) as rls,
    (select count(*) from information_schema.role_table_grants
      where table_schema='public' and table_name = t
        and grantee in ('anon','authenticated','PUBLIC'))::int as open_to
    from tabs
),
/**
 * FIFTEEN MARKERS, NOT THIRTEEN.
 *
 * 113-12 and 113-13 -- the approved capital rule, spliced into
 * upgrade_stadium and upgrade_training -- were added after this list was
 * first written and were missing from it. The omission was found on
 * 25 November 2026, after the install, when this file returned
 * `>>> ALL CLEAR: yes` without having looked at either of them. The capital
 * pair now has its own section below as well, because "the marker exists
 * somewhere" is a weaker claim than "upgrade_stadium gained its wage_gate
 * call and kept its permissions".
 */
marks(m) as (values
  ('113-1'),('113-2'),('113-2a'),('113-3'),('113-4'),('113-5'),('113-6'),
  ('113-7'),('113-8'),('113-9'),('113-10'),('113-11'),('113-11a'),
  ('113-12'),('113-13')
),
mk as (
  select m, (select count(*) from pg_proc p
               join pg_namespace n on n.oid = p.pronamespace
              where n.nspname='public'
                and p.prosrc like '%/* ' || m || ' */%')::int as live
    from marks
),
/* the capital pair, checked by name rather than by marker alone */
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
trg(t) as (values
  ('matches_wage_fix'),('match_finances_immutable'),
  ('wage_writeoff_on_manager_delete')
),
tr as (
  select t, (select count(*) from pg_trigger
              where tgname = t and not tgisinternal)::int as there
    from trg
),
openfn as (
  select count(*)::int as n
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public'
     and (p.proname like 'wage\_%' or p.proname = 'activate_wages'
          or p.proname = 'match_finances_immutable')
     and (p.proacl is null
          or p.proacl::text like '%anon=%'
          or p.proacl::text like '%authenticated=%'
          or p.proacl::text like '%{=X%')
),
/* THE FORMULA, AGAINST PRODUCTION'S OWN player_price. For a player rated at
   his tier's reference the price terms cancel exactly, so his wage must be
   BASE * the tier multiplier, rounded the way wage_of rounds. If a deploy
   of player_price ever broke that -- a zero, a null, a changed curve -- every
   wage in the game would move and nothing else would say so.

   The matchdays figure is REPORTED, not asserted. Rounding to ten disturbs
   it where the numbers are smallest (Bronze 22 -> 20, Silver 55 -> 60), and
   an earlier version of this file treated that as a stop condition on the
   strength of a squad of twenty identically-rated players. Real squads
   differ by under 1%; see 113_ROUNDING_IMPACT.sql. */
tiers(t) as (values ('Bronze'),('Silver'),('Gold'),('Platinum'),('Elite')),
days as (
  select t,
    public.wage_of(public.wage_tier_avg(t), 26, t) as got,
    (round(public.wage_base() * public.wage_tier_mult(t) / 10) * 10)::int
      as want,
    round((round(3000 * public.wage_tier_mult(t))::numeric
           / (20 * nullif(public.wage_of(public.wage_tier_avg(t), 26, t), 0))),
          3) as d
    from tiers
),
helpers as (
  select count(*)::int as n from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname='public' and p.proname in ('one_def','splice_once')
),
stops as (
  select
    (select count(*) from tab where there <> 1 or not rls or open_to > 0)
    + (select count(*) from mk where live = 0)
    + (select count(*) from capq
        where fns <> 1 or not spliced or not gated or reachable)
    + (select count(*) from tr where there <> 1)
    + (select n from openfn)
    + (select n from helpers)
    + (select count(*) from wage_activation)
    + (select count(*) from match_finances)
    + (select count(*) from wage_credits)
    + (select count(*) from wage_grants)
    + (select count(*) from days where got <> want)
    + (select case when public.wage_base() = 22 then 0 else 1 end)
    + (select case when (select count(*) from wage_system) = 1 then 0 else 1 end)
      as n
)

select '>>> CHARGING' as row_kind,
       case when exists (select 1 from wage_activation)
            then 'ON -- STOP, somebody switched wages on'
            else 'no -- display only' end as item,
       'activate_wages() is a separate approval' as detail
union all
select '>>> ALL CLEAR', case when n = 0 then 'yes' else 'NO -- ' || n || ' STOP(s)' end,
       'the count of every failing row below'
  from stops
union all
select 'table ' || t,
       case when there = 1 and rls and open_to = 0 then 'there, rls on, locked'
            when there <> 1 then 'MISSING'
            when not rls then 'RLS OFF -- STOP'
            else 'OPEN TO ' || open_to || ' GRANTS -- STOP' end,
       ''
  from tab
union all
select 'splice ' || m, case when live > 0 then 'live' else 'MISSING -- STOP' end,
       live || ' function(s)'
  from mk
union all
select 'capital ' || c.name,
       case when c.fns <> 1 then 'NOT EXACTLY ONE FUNCTION -- STOP'
            when not c.spliced then 'MISSING ' || c.marker || ' -- STOP'
            when not c.gated then 'DOES NOT CALL wage_gate -- STOP'
            when c.reachable then 'REACHABLE BY anon OR authenticated -- STOP'
            else 'spliced, calls wage_gate, permissions unchanged' end,
       c.marker || ' | acl ' || c.acl
  from capq c
union all
select 'trigger ' || t, case when there = 1 then 'there' else 'MISSING -- STOP' end, ''
  from tr
union all
select 'locked down', case when n = 0 then 'every wage function is service_role only'
         else n || ' REACHABLE BY anon/authenticated -- STOP' end, ''
  from openfn
union all
select 'the helpers are gone',
       case when n = 0 then 'yes' else 'one_def/splice_once STILL THERE -- STOP' end, ''
  from helpers
union all
select 'the rate', public.wage_base()::text,
       case when public.wage_base() = 22 then 'approved' else 'NOT 22 -- STOP' end
union all
select 'a wage is a whole number',
       case when public.wage_of(70, 24, 'Gold') = round(public.wage_of(70, 24, 'Gold'))
            then 'yes' else 'STOP' end,
       'a 70-rated 24-year-old at Gold costs '
         || public.wage_of(70, 24, 'Gold') || ' a match'
union all
select 'the reference wage at ' || t,
       case when got = want then got::text || ' -- as the formula says'
            else got::text || ' BUT THE FORMULA SAYS ' || want || ' -- STOP' end,
       'BASE ' || public.wage_base() || ' x tier multiplier '
         || public.wage_tier_mult(t)
  from days
union all
select 'matchdays a win buys: ' || t, d::text,
       'reported, not a stop condition -- see 113_ROUNDING_IMPACT.sql'
  from days
union all
select 'nothing happened yet: ' || what,
       case when n = 0 then 'empty' else n || ' ROW(S) -- STOP' end, ''
  from (
    select 'wage_activation' as what, count(*)::int as n from wage_activation
    union all select 'match_finances', count(*)::int from match_finances
    union all select 'wage_credits', count(*)::int from wage_credits
    union all select 'wage_ledger', count(*)::int from wage_ledger
    union all select 'wage_grants', count(*)::int from wage_grants
    union all select 'wage_protection', count(*)::int from wage_protection
    union all select 'wage_anomaly', count(*)::int from wage_anomaly
  ) z
union all
select 'the system record',
       case when count(*) = 1 then 'one row' else count(*) || ' ROWS -- STOP' end,
       coalesce(max(to_char(installed_at at time zone 'UTC',
                            'YYYY-MM-DD HH24:MI:SS')) || ' UTC', '')
  from wage_system
union all
select 'withdrawn', case when (select withdrawn_at from wage_system) is null
         then 'no' else 'YES -- this database has been withdrawn from' end, ''
union all
/**
 * WHO WOULD STOP A ROLLOVER. Approved rule 8 refuses to attribute a season
 * prize when a manager does not hold exactly one club, and refusing means
 * apply_ageing RAISES and the rollover stops. That must never be discovered
 * at two in the morning, so it is listed here, days ahead, every time.
 *
 * A manager with no club is the ordinary case: he was freed, or he has not
 * claimed one yet. It only matters if he is also due prize money, which is
 * why this is a notice and not a STOP.
 */
select 'prize attribution: managers not holding exactly one club',
       count(*)::text,
       case when count(*) = 0 then 'none -- no rollover can be ambiguous'
            else 'a prize for one of these would stop the rollover' end
  from (select m.id from managers m
          left join clubs c on c.claimed_by = m.id
         group by m.id having count(c.id) <> 1) q
union all
select 'the first statement: clubs that will get one', count(*)::text, ''
  from clubs where claimed_by is not null
union all
select 'the first statement: bills',
       'smallest ' || min(b) || ', biggest ' || max(b)
         || ', median ' || percentile_disc(0.5) within group (order by b),
       'coins a league match'
  from (select public.wage_bill_of(c.id, public.wage_club_tier(c.id)) as b
          from clubs c where c.claimed_by is not null) q
union all
select 'read at (UTC)', to_char(now() at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS'), ''
union all
select 'read at (WAT)', to_char(now() at time zone 'Africa/Lagos', 'Dy DD Mon HH24:MI:SS'), ''
order by 1;
