-- VERIFY 110 AFTER THE APPLY -- read-only. Run on PRODUCTION, straight after
-- the commit. ONE statement, ONE grid, every row a select. Writes nothing.
--
-- NOT A MIGRATION, and it creates no loan, moves no player and spends no
-- manager's coins. It reads the catalogue and two functions that only
-- compute dates.
--
-- This replaces the loose queries in RELEASE-110.md section 2 step 5. They
-- were eight separate result sets, and in the Supabase editor downloading
-- "the result" would have saved the last one -- the same trap the preflight
-- hit. Here everything lands in one grid with one verdict.
--
-- WHAT IT ASSERTS
--
--   24 splices  every marker present AS A WHOLE COMMENT. Searching for the
--               bare marker is how the harness once reported 110-17 present
--               while it was absent: "110-17" is inside "110-17a".
--   tools gone  one_def and splice_once are the migration's own scaffolding.
--   the guard   players_on_loan_guard attached, both columns added.
--   the loans   RLS on, and the table reachable only by service_role.
--   13 new fns  service_role only. A function callable by `authenticated` is
--               callable from a browser with a user's own token.
--   the ten     owner, security and ACL EQUAL TO THE CAPTURE, row for row.
--               `create or replace` preserves them; a drop-and-recreate would
--               have reset them to EXECUTE TO PUBLIC, which is how a
--               locked-down function quietly becomes callable by anyone.
--   the date    loan_returns_at() is 22:00 WAT on a SUNDAY. Not "before
--               end_date" -- that holds on production and is false on the
--               bench. The shape is the invariant, not the relation.
--   nothing yet 0 loans and 0 players with owner_club_id set. The migration
--               creates no data, and until the app is deployed nobody can.

with
marks(mark) as (values
  ('110-1'),('110-2'),('110-3'),('110-4'),('110-5'),('110-6'),('110-7'),
  ('110-8'),('110-8b'),('110-9'),('110-10'),('110-11'),('110-12'),('110-13'),
  ('110-14'),('110-15'),('110-16'),('110-17'),('110-17a'),('110-18'),
  ('110-19'),('110-20'),('110-21'),('110-21a')
),
mark_hits as (
  select m.mark,
         (select count(*) from pg_proc p
           where p.pronamespace = 'public'::regnamespace
             and position('/* ' || m.mark || ' */' in p.prosrc) > 0)::int as n
    from marks m
),
/* The capture of 2026-11-20 15:05:10.563492+00, section 8. */
captured(name, owner, security, acl, signature) as (values
  ('buy_player','postgres','security invoker',
   'postgres=X/postgres service_role=X/postgres','buy_player(uuid,uuid,integer)'),
  ('complete_offer','postgres','security invoker',
   'postgres=X/postgres service_role=X/postgres','complete_offer(uuid)'),
  ('make_offer','postgres','security invoker',
   'postgres=X/postgres service_role=X/postgres','make_offer(uuid,uuid,integer,uuid)'),
  ('offer_for_star','postgres','security invoker',
   'postgres=X/postgres service_role=X/postgres','offer_for_star(uuid,uuid,integer)'),
  ('player_state','postgres','security invoker',
   'postgres=X/postgres service_role=X/postgres','player_state(uuid)'),
  ('promote_prospect','postgres','security invoker',
   'postgres=X/postgres service_role=X/postgres','promote_prospect(uuid,uuid)'),
  ('replace_squad','postgres','security invoker',
   'postgres=X/postgres service_role=X/postgres','replace_squad(uuid,jsonb)'),
  ('respond_offer','postgres','security invoker',
   'postgres=X/postgres service_role=X/postgres','respond_offer(uuid,uuid,text,integer)'),
  ('sell_player','postgres','security invoker',
   'postgres=X/postgres service_role=X/postgres','sell_player(uuid,uuid,integer)'),
  ('set_not_for_sale','postgres','security invoker',
   'postgres=X/postgres service_role=X/postgres','set_not_for_sale(uuid,uuid,boolean)')
),
ten_now as (
  select c.name,
         p.oid is not null                                as there,
         pg_get_userbyid(p.proowner)                      as owner,
         case when p.prosecdef then 'security definer'
              else 'security invoker' end                 as security,
         coalesce(array_to_string(p.proacl, ' '), '(default)') as acl,
         /* regprocedure, exactly as 110_PREFLIGHT.sql section 8 rendered it
            -- it prints no spaces between the argument types, and comparing
            a differently-spelled signature would report every one changed. */
         p.oid::regprocedure::text                        as signature,
         c.owner as cap_owner, c.security as cap_security,
         c.acl   as cap_acl,   c.signature as cap_signature
    from captured c
    left join pg_proc p
      on p.proname = c.name and p.pronamespace = 'public'::regnamespace
),
newfns(name) as (values
  ('propose_loan'),('answer_loan'),('loan_close'),('return_loan_early'),
  ('return_loans_at_rollover'),('expire_loans'),('squad_load'),('playable'),
  ('loan_fee_cap'),('rollover_gate_at'),('loan_returns_at'),('loan_lock'),
  ('loan_match_in_play')
),
new_now as (
  select n.name,
         p.oid is not null as there,
         coalesce(array_to_string(p.proacl, ' '), '(default)') as acl
    from newfns n
    left join pg_proc p
      on p.proname = n.name and p.pronamespace = 'public'::regnamespace
),
tally as (
  select
    (select count(*) from mark_hits where n = 0)::int        as marks_missing,
    (select count(*) from mark_hits where n > 0)::int        as marks_found,
    (select count(*) from pg_proc
      where pronamespace = 'public'::regnamespace
        and proname in ('one_def','splice_once'))::int       as tools_left,
    (select count(*) from ten_now
      where not there or owner is distinct from cap_owner
         or security is distinct from cap_security
         or acl is distinct from cap_acl
         or signature is distinct from cap_signature)::int   as ten_wrong,
    (select count(*) from new_now
      where not there or acl = '(default)'
         or acl like '%anon=%' or acl like '%authenticated=%')::int
                                                             as new_wrong
),
rows_out as (
  select 1 as seq, 'read at (UTC)' as item, now()::text as value,
         'after the commit' as verdict
  union all
  select 1, 'read at (WAT)',
         to_char(now() at time zone 'Africa/Lagos', 'Dy DD Mon HH24:MI:SS'), ''

  /* ------------------------------------------------------- the 24 splices */
  union all
  select 2, 'splice ' || mh.mark,
         case when mh.n = 0 then 'ABSENT -- STOP'
              else mh.n::text || ' function'
                || case when mh.n = 1 then '' else 's' end end,
         case when mh.n = 0 then 'the splice did not land' else 'landed' end
    from mark_hits mh
  union all
  select 2, 'splices found (of 24)', t.marks_found::text,
         case when t.marks_found = 24 then 'all 24 landed'
              else 'ONLY ' || t.marks_found || ' -- STOP' end
    from tally t

  /* ------------------------------------------- scaffolding and structure */
  union all
  select 3, 'one_def / splice_once removed',
         case when t.tools_left = 0 then 'gone' else t.tools_left || ' LEFT' end,
         case when t.tools_left = 0 then 'the migration cleaned up after itself'
              else 'STOP -- the migration left its own tools behind' end
    from tally t
  union all
  select 3, 'trigger players_on_loan_guard',
         coalesce((select tgname from pg_trigger
                    where tgname = 'players_on_loan_guard'), 'MISSING -- STOP'),
         'stops a lent player being sold or released by either club'
  union all
  select 3, 'column players.' || c.column_name, 'present', ''
    from information_schema.columns c
   where c.table_schema = 'public' and c.table_name = 'players'
     and c.column_name in ('owner_club_id','loan_until')
  union all
  select 3, 'columns on players (of 2)',
         (select count(*)::text from information_schema.columns
           where table_schema = 'public' and table_name = 'players'
             and column_name in ('owner_club_id','loan_until')),
         'both must be there'

  /* ------------------------------------------------------- the loans table */
  union all
  select 4, 'loans: row level security',
         case when (select relrowsecurity from pg_class
                     where oid = 'public.loans'::regclass)
              then 'on' else 'OFF -- STOP' end, ''
  union all
  select 4, 'loans: who can reach the table',
         coalesce((select array_to_string(relacl, ' ') from pg_class
                    where oid = 'public.loans'::regclass), '(default) -- STOP'),
         'service_role only. anon or authenticated here would be a hole'

  /* --------------------------------------------------- the 13 new functions */
  union all
  select 5, 'new fn ' || nn.name,
         case when not nn.there then 'MISSING -- STOP' else nn.acl end,
         case when not nn.there then 'the function is not there'
              when nn.acl = '(default)'
                then 'DEFAULT ACL -- STOP, that is EXECUTE TO PUBLIC'
              when nn.acl like '%anon=%' or nn.acl like '%authenticated=%'
                then 'REACHABLE FROM A BROWSER -- STOP'
              else 'service_role only' end
    from new_now nn

  /* ---------------------------------------- the ten, against the capture */
  union all
  select 6, 'ten: ' || tn.name,
         case when not tn.there then 'MISSING -- STOP'
              when tn.owner is distinct from tn.cap_owner
                then 'OWNER CHANGED: ' || tn.owner || ' was ' || tn.cap_owner
              when tn.security is distinct from tn.cap_security
                then 'SECURITY CHANGED: ' || tn.security
              when tn.acl is distinct from tn.cap_acl
                then 'ACL CHANGED: ' || tn.acl
              when tn.signature is distinct from tn.cap_signature
                then 'SIGNATURE CHANGED: ' || tn.signature
              else 'owner, security, ACL and signature as captured' end,
         tn.cap_owner || ' / ' || tn.cap_security || ' / ' || tn.cap_acl
    from ten_now tn

  /* ------------------------------------------------------------- the date */
  union all
  select 7, 'loan_returns_at() (UTC)', public.loan_returns_at()::text,
         'when a lent man goes home'
  union all
  select 7, 'loan_returns_at() (WAT)',
         to_char(public.loan_returns_at() at time zone 'Africa/Lagos',
                 'Dy DD Mon HH24:MI'),
         case when to_char(public.loan_returns_at() at time zone 'Africa/Lagos',
                           'Dy HH24:MI') = 'Sun 22:00'
              then 'Sunday 22:00 WAT, as it should be'
              else 'NOT Sun 22:00 WAT -- STOP' end
  union all
  select 7, 'active season end_date',
         (select end_date::text from seasons where is_active),
         'for the record. The return is NOT end_date'

  /* ------------------------------------------------- nothing was created */
  union all
  select 8, 'loans in existence',
         (select count(*)::text from loans),
         'must be 0 -- the migration creates no data and the screen is not'
         || ' deployed yet'
  union all
  select 8, 'players with owner_club_id set',
         (select count(*)::text from players where owner_club_id is not null),
         'must be 0'

  /* ----------------------------------------------------------- the verdict */
  union all
  select 9, '>>> VERIFICATION VERDICT',
         case when t.marks_found <> 24
                then 'FAILED -- only ' || t.marks_found || ' of 24 splices'
              when t.tools_left <> 0
                then 'FAILED -- the migration left ' || t.tools_left || ' tools'
              when t.ten_wrong <> 0
                then 'FAILED -- ' || t.ten_wrong
                  || ' of the ten differ from the capture'
              when t.new_wrong <> 0
                then 'FAILED -- ' || t.new_wrong
                  || ' of the 13 new functions are missing or too open'
              when (select count(*) from pg_trigger
                     where tgname = 'players_on_loan_guard') = 0
                then 'FAILED -- the guard trigger is not attached'
              when (select count(*) from information_schema.columns
                     where table_schema='public' and table_name='players'
                       and column_name in ('owner_club_id','loan_until')) <> 2
                then 'FAILED -- a column is missing'
              when not (select relrowsecurity from pg_class
                         where oid = 'public.loans'::regclass)
                then 'FAILED -- RLS is off on loans'
              when to_char(public.loan_returns_at() at time zone 'Africa/Lagos',
                           'Dy HH24:MI') <> 'Sun 22:00'
                then 'FAILED -- the return is not Sunday 22:00 WAT'
              when (select count(*) from loans) <> 0
                then 'FAILED -- loans already exist'
              else 'PASSED -- 110 is applied correctly and nothing was created'
         end,
         'read the rows above before acting on this one'
    from tally t
)
select seq, item, value, verdict from rows_out order by seq, item, value;
