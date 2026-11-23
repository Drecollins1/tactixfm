-- VERIFY 112 AFTER THE APPLY -- read-only. Run on PRODUCTION, straight
-- after the commit. ONE statement, ONE grid, every row a select.
--
-- It writes nothing, advertises nobody and moves no player: it reads the
-- catalogue and calls three functions, two of which only compute and one of
-- which -- loan_window -- is a SELECT over players and clubs.
--
-- ============================================================= THE VERDICT
--
-- THE ROWS AND THE VERDICT READ THE SAME CHECKS. That is the whole shape of
-- this file and it is not decoration: the first version worked each answer
-- out twice, once for the row a person reads and once for the verdict, and
-- the two drifted apart three ways at once --
--
--   * the trigger ROWS checked the WHEN clause, and the verdict only
--     counted how many triggers had the right NAME. A trigger pointing at
--     the wrong table, calling the wrong function, firing AFTER instead of
--     BEFORE, or DISABLED outright would have printed a STOP in the middle
--     of the grid and PASSED at the bottom.
--   * the index ROW could print "WRONG OR MISSING -- STOP" while the
--     verdict never looked at the index at all.
--   * the permission check matched ACL STRINGS for `anon=` and
--     `authenticated=`, which misses an explicit grant to PUBLIC (it
--     renders as `=X/owner`, with no role name at all) and never once
--     asked whether service_role -- the role every route runs as -- can
--     execute these functions.
--
-- So every answer is computed ONCE, in the CTEs below, and both the row and
-- the verdict read it. A row that says STOP cannot sit above a verdict that
-- says PASSED, because they are the same boolean.
--
-- ============================================================== WHAT IT ASKS
--
--   the seven      by body fingerprint: not merely present, but the bodies
--                  this branch tested.
--   the columns    loan_listed (not null boolean) and loan_listed_at.
--   the triggers   ENABLED, on the right table, calling the right function,
--                  with the right timing and events (tgtype: 19 is ROW +
--                  BEFORE + UPDATE, 17 is ROW + AFTER + UPDATE), and with
--                  the WHEN clause that decides when an advert clears.
--   the index      and its expression, which is the window's own sort key.
--                  A different one is a correct screen that sorts the whole
--                  table on every page.
--   permissions    EFFECTIVE ones, from has_function_privilege, not from
--                  reading the ACL string: anon NO, authenticated NO,
--                  PUBLIC NO (checked for separately, because a PUBLIC
--                  aclitem has no role name to match), and service_role YES
--                  on the five the routes call.
--   the lock order set_loan_listed takes loan_lock BEFORE it re-reads
--                  claimed_by. That order is the whole of the
--                  manager-change race.
--   it gates nothing  no loan function reads loan_listed. If one ever did,
--                  every UNLISTED player would quietly stop being
--                  requestable and nothing else here would notice.
--   it runs        loan_window, loan_window_count and loan_listing_states
--                  are called. A function that compiles and fails on its
--                  first call is the failure this catches.
--   110 and 111    ten markers, seven bodies, decision_note: all intact,
--                  because 112 re-created none of them.
--   nothing yet    no advert exists. Applying 112 offers nobody.
--
-- IF A FUNCTION IS NOT THERE AT ALL, THIS FILE DOES NOT PRINT A VERDICT --
-- IT REFUSES TO RUN, with `function public.<name>(...) does not exist`.
-- Deliberate, and it cannot be worked around: the rows below CALL those
-- functions, and Postgres resolves every function in a statement when it
-- parses it, before any CASE can decide not to use one. A verification that
-- quietly skipped the call would be one that passed without doing the check.
--
-- So there are two shapes of failure and both stop the release: a verdict
-- that reads FAILED, or an error saying a function is missing.

with
/* ----------------------------------------------------------------- 1. THE
   FUNCTIONS. `needs_service` is false for the two that only a trigger ever
   calls: nothing needs EXECUTE on those, and whether a cluster's default
   privileges happen to have granted it is not 112's business. What IS 112's
   business, for all seven, is that anon, authenticated and PUBLIC cannot. */
fns(name, md5_lf, needs_service) as (values
  ('loan_listing_state',            'd769b858daa2f8c919aa986d4f345f22', true),
  ('loan_listing_states',           'dac442edb5da3dc73597a84e87223453', true),
  ('loan_window',                   '23bbf75639561b5ce8da8d760b489c7f', true),
  ('loan_window_count',             '64e591088dd3f62ee866d70d95aac14d', true),
  ('set_loan_listed',               '4d8a16136a934ba84859c1d67e618910', true),
  ('players_loan_listing_clears',   '7069a20dabb9ad60317a21d3d78cff58', false),
  ('clubs_manager_clears_listings', 'e1ea0ee385f3359dcf653fc38ddaa65d', false)
),
/* 111's seven, which 112 must have left exactly alone */
keep(name, md5_lf) as (values
  ('line_need',      'f9f2183ae2fcfac47b39dce88a762f4a'),
  ('loan_cover_ok',  '72a37b0498523aadf705794c62ea5d89'),
  ('loan_min_fee',   'c2470abbe1ffbe48559c3ca9528ee561'),
  ('loan_accept',    '9a8ca8d33d8ed129dccc179e07e249e9'),
  ('decide_loan_ai', 'd4afc1933bb4abfc576f531e42ffb21c'),
  ('propose_loan',   '084c017443edb8216f4b12fa62530874'),
  ('answer_loan',    'b1c972a28095ce79ac9adb8498b45d8a')
),
fn as (
  select f.name, f.md5_lf, f.needs_service, p.oid,
         p.oid is not null as there,
         case when p.oid is null then null
              else md5(replace(p.prosrc, chr(13), '')) end as live_md5,
         coalesce(array_to_string(p.proacl, ' '),
                  '(no ACL: the default, which is EXECUTE TO PUBLIC)') as acl,
         /* A PUBLIC aclitem renders with an EMPTY grantee -- `=X/postgres`
            -- so there is no role name to match and the string test the
            first version used walked straight past it. A NULL proacl is
            the same thing by another route: the default for a function IS
            EXECUTE TO PUBLIC. */
         (p.oid is not null and (
            p.proacl is null
            or exists (select 1 from unnest(p.proacl) a where a::text like '=%')
         )) as public_grant
    from fns f
    left join pg_proc p
      on p.proname = f.name and p.pronamespace = 'public'::regnamespace
),
fnchk as (
  select fn.*,
    (there and live_md5 is not distinct from md5_lf) as body_ok,
    /* EFFECTIVE privilege, asked of the database. has_function_privilege
       follows PUBLIC grants, role membership and the default ACL, none of
       which a `like '%anon=%'` can see. The role tests are guarded by
       to_regrole so a cluster without one of them reports a missing role
       rather than raising. */
    (there
     and not public_grant
     and (to_regrole('anon') is null
          or not has_function_privilege('anon', oid, 'EXECUTE'))
     and (to_regrole('authenticated') is null
          or not has_function_privilege('authenticated', oid, 'EXECUTE'))
     and (not needs_service
          or (to_regrole('service_role') is not null
              and has_function_privilege('service_role', oid, 'EXECUTE')))
    ) as perm_ok,
    (there and to_regrole('service_role') is not null
     and has_function_privilege('service_role', oid, 'EXECUTE')) as svc_x,
    (there and to_regrole('anon') is not null
     and has_function_privilege('anon', oid, 'EXECUTE')) as anon_x,
    (there and to_regrole('authenticated') is not null
     and has_function_privilege('authenticated', oid, 'EXECUTE')) as auth_x
    from fn
),
/* ----------------------------------------------------------------- 2. THE
   TRIGGERS. tgtype is a bitmask: 1 ROW, 2 BEFORE, 4 INSERT, 8 DELETE,
   16 UPDATE. So 19 is ROW + BEFORE + UPDATE and 17 is ROW + UPDATE with no
   BEFORE bit, which is AFTER. tgenabled 'O' is the normal origin setting
   and 'A' is always; 'D' is disabled, which is a trigger that exists,
   reads correctly in every catalogue view, and never fires. */
tgs(name, tbl, fn, want_type, want_when, why) as (values
  ('players_loan_listing_clears', 'players', 'players_loan_listing_clears',
   19::smallint, 'new.club_id IS DISTINCT FROM old.club_id',
   'an advert must not outlive the man leaving'),
  ('clubs_manager_clears_listings', 'clubs', 'clubs_manager_clears_listings',
   17::smallint, 'new.claimed_by IS DISTINCT FROM old.claimed_by',
   'one manager''s decisions must not bind the next')
),
tg as (
  select w.name, w.tbl, w.fn, w.want_type, w.want_when, w.why,
         t.oid as tgoid, t.tgtype, t.tgenabled,
         case when t.oid is null then null
              else t.tgrelid::regclass::text end as on_tbl,
         pr.proname as calls,
         case when t.oid is null then null
              else pg_get_triggerdef(t.oid) end as def
    from tgs w
    left join pg_trigger t on t.tgname = w.name and not t.tgisinternal
    left join pg_proc pr on pr.oid = t.tgfoid
),
tgchk as (
  select tg.*,
    (tgoid is not null
     and tgenabled in ('O', 'A')
     and on_tbl in (tbl, 'public.' || tbl)
     and calls = fn
     and tgtype = want_type
     and position(want_when in coalesce(def, '')) > 0) as ok,
    case when tgoid is null then 'MISSING'
         when tgenabled not in ('O', 'A')
           then 'DISABLED (tgenabled ' || tgenabled::text || ')'
         when on_tbl not in (tbl, 'public.' || tbl) then 'ON THE WRONG TABLE: ' || on_tbl
         when calls is distinct from fn then 'CALLS THE WRONG FUNCTION: ' || coalesce(calls, 'none')
         when tgtype <> want_type
           then 'WRONG TIMING OR EVENTS (tgtype ' || tgtype::text
                || ', wanted ' || want_type::text || ')'
         when position(want_when in coalesce(def, '')) = 0 then 'WRONG WHEN CLAUSE'
         else 'enabled, right table, right function, right timing, right WHEN'
    end as said
    from tg
),
/* ----------------------------------------------------------------- 3. THE
   INDEX, which the verdict used never to look at. */
idx as (
  select indexdef from pg_indexes
   where schemaname = 'public' and indexname = 'players_loan_listed_idx'
),
idxchk as (
  select (select indexdef from idx) as def,
         coalesce((select position('loan_listed_at' in indexdef) > 0
                      and position('timestamp(3)' in indexdef) > 0
                      and position('DESC, id DESC' in indexdef) > 0
                      and position('WHERE loan_listed' in indexdef) > 0
                     from idx), false) as ok
),
/* --------------------------------------------------------------- 4. REST */
rest as (
  select
    (select count(*) from information_schema.columns
      where table_schema='public' and table_name='players'
        and column_name='loan_listed' and data_type='boolean'
        and is_nullable='NO')::int                               as col_flag,
    (select count(*) from information_schema.columns
      where table_schema='public' and table_name='players'
        and column_name='loan_listed_at')::int                   as col_when,
    (select count(*) from pg_proc
      where pronamespace='public'::regnamespace
        and prosrc like '%/* 110-%')::int                        as markers110,
    (select count(*) from keep k join pg_proc p
       on p.proname = k.name and p.pronamespace='public'::regnamespace
      where md5(replace(p.prosrc, chr(13), '')) = k.md5_lf)::int as kept111,
    (select count(*) from pg_proc
      where pronamespace='public'::regnamespace
        and proname in ('propose_loan','answer_loan','loan_accept',
                        'decide_loan_ai','loan_close','set_not_for_sale')
        and position('loan_listed' in prosrc) > 0)::int          as gated,
    (select count(*) from pg_proc
      where proname='set_loan_listed' and pronamespace='public'::regnamespace
        and position('loan_lock' in prosrc) > 0
        and position('loan_lock' in prosrc)
            < position('claimed_by is distinct' in prosrc))::int as locked,
    (select count(*) from information_schema.columns
      where table_schema='public' and table_name='loans'
        and column_name='decision_note')::int                    as note111,
    (select count(*) from players where loan_listed)::int        as adverts
),
/* ----------------------------------------------------- 5. ONE TALLY, read
   by the rows above and by the verdict below. Nothing is counted twice. */
tally as (
  select
    (select count(*) from fnchk where not body_ok)::int as wrong_body,
    (select count(*) from fnchk where not perm_ok)::int as bad_perm,
    (select count(*) from fnchk where public_grant)::int as public_x,
    (select count(*) from fnchk where needs_service and not svc_x)::int as no_svc,
    (select count(*) from tgchk where not ok)::int      as bad_trigger,
    (select ok from idxchk)                             as idx_ok,
    r.*
    from rest r
),
rows_out as (
  select 1 as seq, 'read at (UTC)' as item, now()::text as value,
         'after the commit' as verdict
  union all
  select 1, 'read at (WAT)',
         to_char(now() at time zone 'Africa/Lagos', 'Dy DD Mon HH24:MI:SS'), ''

  /* ---------------------------------------------------- the seven bodies */
  union all
  select 2, 'body: ' || n.name,
         case when not n.there then 'MISSING -- STOP'
              when n.body_ok then 'as this branch tested it'
              else 'DIFFERENT BODY -- STOP' end,
         case when n.body_ok then ''
              else 'expected ' || n.md5_lf
                || coalesce(', found ' || n.live_md5, '') end
    from fnchk n
  union all
  select 2, 'bodies right (of 7)',
         (7 - (select wrong_body from tally))::text,
         case when (select wrong_body from tally) = 0 then 'all seven'
              else 'STOP' end

  /* -------------------------------------------------------- the columns */
  union all
  select 3, 'players.loan_listed',
         case when (select col_flag from tally) = 1
              then 'boolean, not null' else 'WRONG OR MISSING -- STOP' end,
         'the flag itself'
  union all
  select 3, 'players.loan_listed_at',
         case when (select col_when from tally) = 1
              then 'present' else 'MISSING -- STOP' end,
         'the window sorts by it, newest advert first'

  /* --------------------------------------- the triggers, every part of them */
  union all
  select 4, 'trigger ' || t.name, t.said,
         case when t.ok then t.why else 'STOP' end
    from tgchk t
  union all
  select 4, 'triggers right (of 2)',
         (2 - (select bad_trigger from tally))::text,
         case when (select bad_trigger from tally) = 0 then 'both'
              else 'STOP' end

  /* ----------------------------------------------------------- the index */
  union all
  select 5, 'players_loan_listed_idx',
         case when (select ok from idxchk)
              then 'the window''s own sort key'
              else 'WRONG OR MISSING -- STOP' end,
         coalesce((select def from idxchk), 'no such index')
  union all
  select 5, 'the index is in the verdict',
         case when (select ok from idxchk) then 'yes' else 'STOP' end,
         'millisecond-rounded, both keys desc, partial on loan_listed'

  /* ------------------------------------------------- effective privileges */
  union all
  select 6, 'execute ' || n.name,
         case when not n.there then 'missing'
              when n.public_grant then 'GRANTED TO PUBLIC -- STOP'
              when n.anon_x then 'anon CAN EXECUTE -- STOP'
              when n.auth_x then 'authenticated CAN EXECUTE -- STOP'
              when n.needs_service and not n.svc_x
                then 'service_role CANNOT EXECUTE -- STOP'
              else 'service_role only' end,
         n.acl
    from fnchk n
  union all
  select 6, 'service_role can call the five it must',
         (5 - (select no_svc from tally))::text,
         case when (select no_svc from tally) = 0 then 'all five'
              else 'STOP -- every route runs as service_role' end
  union all
  select 6, 'granted to PUBLIC (must be 0)',
         (select public_x from tally)::text,
         'a PUBLIC aclitem has no role name, so a string test walks past it'

  /* ------------------------------------------------------ the lock order */
  union all
  select 7, 'set_loan_listed locks the club before re-reading claimed_by',
         case when (select locked from tally) = 1 then 'yes' else 'NO -- STOP' end,
         'the whole of the manager-change race is that order'

  /* ------------------------------------------------- and it gates nothing */
  union all
  select 7, 'no loan function reads loan_listed',
         case when (select gated from tally) = 0 then 'none of them'
              else 'STOP -- ' || (select gated from tally)::text || ' do' end,
         'a listing is a willingness, not a gate: an UNLISTED player must'
         || ' stay exactly as requestable as he was'

  /* --------------------------------------------------------- and it runs */
  union all
  select 8, 'loan_window_count(null) answers',
         public.loan_window_count(null)::text,
         'every advertised player who can be asked for today; 0 on the day'
  union all
  select 8, 'loan_window(null, 1) answers',
         (select count(*)::text from public.loan_window(null, 1, null, null)),
         'the function runs rather than merely existing'
  union all
  select 8, 'loan_listing_states(nothing) answers',
         (select count(*)::text
            from public.loan_listing_states(array[]::uuid[])),
         'must be 0, and must not raise'

  /* --------------------------------------------- 110 and 111 are intact */
  /* THESE THREE PRINT A COUNT, AND A COUNT IS NOT A VERDICT. They read
     "110 markers still there  9" with the word "must be 10" beside it and
     nothing to catch the eye -- so a reader skimming the grid saw a number
     and moved on while the bottom line said FAILED for a reason he had
     already passed. The harness's rows-and-verdict-agree check found it
     here, which is the same class of fault this whole file is about. */
  union all
  select 9, '110 markers still there',
         (select markers110 from tally)::text
           || case when (select markers110 from tally) = 10 then ''
                   else ' -- STOP, must be 10' end,
         '112 re-created nothing of 110''s'
  union all
  select 9, '111 bodies unchanged (of 7)',
         (select kept111 from tally)::text
           || case when (select kept111 from tally) = 7 then ''
                   else ' -- STOP, must be 7' end,
         '112 re-created nothing of 111''s either'
  union all
  select 9, 'loans.decision_note (111)',
         case when (select note111 from tally) = 1
              then 'present' else 'MISSING -- STOP' end, ''
  union all
  select 9, 'adverts standing',
         (select adverts from tally)::text
           || case when (select adverts from tally) = 0 then ''
                   else ' -- STOP, applying 112 offers nobody' end,
         'must be 0 on the day'
  union all
  select 9, 'loans running', (select count(*)::text from players
                               where owner_club_id is not null),
         'for the record; applying 112 moves nobody'

  /* ---------------------------------------------------------- the verdict
     EVERY CLAUSE READS THE SAME TALLY THE ROWS ABOVE READ. */
  union all
  select 10, '>>> VERIFICATION VERDICT',
         case when (select wrong_body from tally) <> 0
                then 'FAILED -- ' || (select wrong_body from tally)
                  || ' of the seven bodies are missing or different'
              when (select col_flag from tally) <> 1
                then 'FAILED -- players.loan_listed is missing or wrong'
              when (select col_when from tally) <> 1
                then 'FAILED -- players.loan_listed_at is missing'
              when (select bad_trigger from tally) <> 0
                then 'FAILED -- ' || (select bad_trigger from tally)
                  || ' trigger(s) missing, disabled, on the wrong table,'
                  || ' calling the wrong function, or with the wrong'
                  || ' timing or WHEN clause'
              when not (select idx_ok from tally)
                then 'FAILED -- players_loan_listed_idx is missing or is not'
                  || ' the window''s sort key'
              when (select public_x from tally) <> 0
                then 'FAILED -- ' || (select public_x from tally)
                  || ' function(s) are executable by PUBLIC'
              when (select bad_perm from tally) <> 0
                then 'FAILED -- ' || (select bad_perm from tally)
                  || ' function(s) have the wrong effective permissions'
                  || ' (anon or authenticated can execute, or service_role'
                  || ' cannot)'
              when (select locked from tally) <> 1
                then 'FAILED -- set_loan_listed does not lock the club first'
              when (select gated from tally) <> 0
                then 'FAILED -- a loan function reads loan_listed, so the'
                  || ' listing has become a gate'
              when (select markers110 from tally) <> 10
                then 'FAILED -- 110 has ' || (select markers110 from tally)
                  || ' markers, not 10'
              when (select kept111 from tally) <> 7
                then 'FAILED -- ' || (select kept111 from tally)
                  || ' of 111''s seven bodies are unchanged, not 7'
              when (select note111 from tally) <> 1
                then 'FAILED -- loans.decision_note (111) is missing'
              when (select adverts from tally) <> 0
                then 'FAILED -- somebody is already advertised'
              else 'PASSED -- 112 is applied as this branch tested it' end,
         'read the rows above before acting on this one'
)
select seq, item, value, verdict from rows_out order by seq, item, value;
