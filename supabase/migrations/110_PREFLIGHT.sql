-- PREFLIGHT FOR 110 -- read-only. Run this on PRODUCTION before 110.
--
-- NOT A MIGRATION. It writes nothing. Every statement is a select.
--
-- WHY IT EXISTS, AND WHY IT CANNOT BE SKIPPED.
--
-- 110 replaces ten functions that are already running. Production's copies
-- of several of them are HAND-EDITED -- apply_rollover differs from the
-- repository in two places, sell_player is 032 plus 033's substitution, and
-- set_lineup and restore_lineups match no text in this repository at all
-- (migration 105 records the first; the capture of 19 November the rest).
-- So the repository is NOT a record of what is running, and a rollback
-- written from it would install a body nobody has ever run.
--
-- The lesson is 035's: the repository's copy of transfer_window_open() had
-- been stale for weeks and nobody could tell by reading it. 076_ROLLBACK.sql
-- exists because somebody read the live definitions out FIRST. This file is
-- how that is done for 110.
--
-- RUN THE WHOLE THING IN THE CLUB EMPIRE SQL EDITOR AND KEEP THE OUTPUT.
-- Section 5 produces the rollback itself; save it as
-- supabase/migrations/110_ROLLBACK_PRODUCTION.sql before applying anything.


-- =====================================================================
-- 1. DOES ANYTHING 110 CREATES ALREADY EXIST?
--
-- This decides, for each name, whether the rollback DROPS it or puts an
-- older definition BACK. On a database where none of them exists, the
-- rollback drops them all; a surprise here changes the rollback.

select 'function' as kind, n.want as name,
       case when p.oid is null then 'absent -- rollback DROPS it'
            else 'ALREADY EXISTS -- rollback must RESTORE it; capture it in 5'
       end as verdict
  from (values
    ('squad_load'), ('playable'), ('loan_fee_cap'), ('rollover_gate_at'),
    ('loan_returns_at'), ('loan_lock'), ('loan_match_in_play'),
    ('loan_close'), ('propose_loan'), ('answer_loan'),
    ('return_loan_early'), ('return_loans_at_rollover'), ('expire_loans'),
    ('name_the_loan'), ('players_on_loan_guard'),
    ('one_def'), ('splice_once')
  ) as n(want)
  left join pg_proc p
    on p.proname = n.want
   and p.pronamespace = 'public'::regnamespace
union all
select 'column', 'players.' || c.want,
       case when a.attname is null then 'absent -- rollback DROPS it'
            else 'ALREADY EXISTS -- do not apply 110 until this is understood'
       end
  from (values ('owner_club_id'), ('loan_until')) as c(want)
  left join pg_attribute a
    on a.attrelid = 'public.players'::regclass
   and a.attname = c.want and a.attnum > 0 and not a.attisdropped
union all
select 'table', 'loans',
       case when to_regclass('public.loans') is null
            then 'absent -- rollback DROPS it'
            else 'ALREADY EXISTS -- do not apply 110 until this is understood'
       end
order by 1, 2;


-- =====================================================================
-- 2. THE TEN FUNCTIONS 110 SPLICES: are they all there, exactly once?
--
-- `one_def` inside 110 raises if a name resolves to anything other than one
-- function, so an overload here stops the migration. Better to know now.

select n.want as function,
       count(p.oid) as definitions,
       case when count(p.oid) = 1 then 'ok'
            when count(p.oid) = 0 then 'MISSING -- 110 will raise'
            else 'OVERLOADED -- 110 will raise' end as verdict
  from (values
    ('complete_offer'), ('make_offer'), ('respond_offer'), ('sell_player'),
    ('buy_player'), ('offer_for_star'), ('promote_prospect'),
    ('set_not_for_sale'), ('player_state'), ('replace_squad')
  ) as n(want)
  left join pg_proc p
    on p.proname = n.want and p.pronamespace = 'public'::regnamespace
 group by n.want order by n.want;


-- =====================================================================
-- 3. THE PERMISSIONS THOSE TEN CARRY NOW.
--
-- Recorded for the file, not because the rollback has to replay them:
-- `create or replace function` KEEPS the existing owner and ACL. That is
-- precisely why the rollback in 110_ROLLBACK.sql uses `create or replace`
-- for every pre-existing function and never drops one. A drop-and-recreate
-- would silently reset these to the default.

select p.proname as function,
       pg_get_userbyid(p.proowner) as owner,
       p.prosecdef as security_definer,
       coalesce(array_to_string(p.proacl, E'\n'), '(default: execute to public)') as acl
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname in ('complete_offer','make_offer','respond_offer','sell_player',
                     'buy_player','offer_for_star','promote_prospect',
                     'set_not_for_sale','player_state','replace_squad')
 order by p.proname;


-- =====================================================================
-- 4. THE TWO DATA QUESTIONS 110 CHANGES THE ANSWER TO.
--
-- 4a. complete_offer gains a 28-player CEILING IT HAS NEVER HAD. Any squad
--     already at or over 28 cannot complete a straight purchase afterwards.
--     A swap still can -- the check is inside the straight-deal branch --
--     so this lists what would actually be refused on day one.

select c.id, c.name,
       (select count(*) from players p where p.club_id = c.id) as squad,
       (select count(*) from offers o
          where o.from_club_id = c.id and o.status in ('pending','countered')
            and o.swap_player_id is null) as cash_offers_out
  from clubs c
 where (select count(*) from players p where p.club_id = c.id) >= 28
 order by squad desc, c.name;

-- 4b. and the same question from the other side: pending CASH offers whose
--     completion would now be refused with SQUAD_FULL. Expect none; if there
--     are any, the managers concerned should be told rather than surprised.

select o.id as offer, bc.name as buyer, sc.name as seller, o.fee,
       (select count(*) from players p where p.club_id = o.from_club_id) as buyer_squad
  from offers o
  join clubs bc on bc.id = o.from_club_id
  join clubs sc on sc.id = o.to_club_id
 where o.status in ('pending','countered')
   and o.swap_player_id is null
   and (select count(*) from players p where p.club_id = o.from_club_id) >= 28
 order by buyer_squad desc;


-- =====================================================================
-- 5. THE ROLLBACK ITSELF. Copy the `rollback_sql` column, in order, into
--    supabase/migrations/110_ROLLBACK_PRODUCTION.sql and keep it in the
--    repository. This is the only correct source for those bodies: they are
--    what is RUNNING, not what the repository says is running.
--
-- `pg_get_functiondef` emits a complete `CREATE OR REPLACE FUNCTION`, so
-- replaying it restores the body and leaves the owner and the ACL alone.

select p.proname as function,
       length(pg_get_functiondef(p.oid)) as chars,
       md5(replace(pg_get_functiondef(p.oid), chr(13), '')) as md5_lf_only,
       pg_get_functiondef(p.oid) || ';' as rollback_sql
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname in ('complete_offer','make_offer','respond_offer','sell_player',
                     'buy_player','offer_for_star','promote_prospect',
                     'set_not_for_sale','player_state','replace_squad')
 order by p.proname;

-- The md5 is taken with carriage returns stripped on purpose. A body pasted
-- into the SQL editor from a Windows checkout is stored with CRLF, so the
-- raw md5 of a running function and of the same text from a file will differ
-- by nothing but line endings. Comparing with chr(13) removed is the only
-- comparison that means anything. (This is also why every anchor in 110 is a
-- single line: a two-line anchor with \n between them matches nothing at all
-- in a CRLF body.)


-- =====================================================================
-- 6. WHAT IS LIVE RIGHT NOW, so the window in section 7 of the release
--    notes can be chosen. 110 takes locks on match rows; applying it while
--    a round is being played would make the kickoffs wait on it.

select status, count(*) as matches
  from matches
 where status in ('live','in_progress')
 group by status;

select count(*) as offers_awaiting_an_answer
  from offers where status in ('pending','countered');
