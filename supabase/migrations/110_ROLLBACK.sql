-- ROLLBACK FOR 110 -- the structure, and every precondition as a REFUSAL.
--
-- NOT A MIGRATION. Never applied as part of a deployment.
--
-- =====================================================================
-- WHAT CHANGED IN THIS FILE, AND WHY
--
-- The first version asked its preconditions as SELECTs labelled
-- `must_be_zero` and `should_be_zero`, and then carried straight on into
-- `drop trigger`, `drop function` and `alter table ... drop column`. A
-- select does not stop anything. Pasted in one go -- which is how a file
-- like this is actually run -- it would have dropped owner_club_id with a
-- loan still open and nobody the wiser until a manager noticed he owned
-- somebody else's player.
--
-- Every precondition below is now a DO block that RAISES. The whole thing
-- runs inside one transaction, so a raise undoes everything that came
-- before it and the database is left exactly as it was.
--
-- It also asserts that the ten captured definitions HAVE been pasted. The
-- first version left their place as a comment, so a run that skipped step 1
-- would have dropped the loan functions and left complete_offer, make_offer
-- and the rest still calling loan_lock and squad_load -- every sale and
-- every takeover broken, in a way the rollback itself reported as success.
--
-- =====================================================================
-- THE TEN BODIES ARE NOT IN THIS FILE, and cannot be.
--
-- Production's copies are hand-edited: apply_rollover differs from the
-- repository in two places (migration 105), sell_player is 032 plus 033's
-- substitution, and set_lineup and restore_lineups match no text in the
-- repository at all. Pasting the repository's complete_offer as a
-- "rollback" would install a body nobody has ever run -- the lesson of 035,
-- and the reason 076_ROLLBACK.sql has the shape it does.
--
--   1. run supabase/migrations/110_PREFLIGHT.sql on production;
--   2. download the ONE result as CSV; section 8's `definition` column is
--      the ten complete statements, and 9b's is anything 110 creates that
--      already existed;
--   3. save them as supabase/migrations/110_ROLLBACK_PRODUCTION.sql and
--      COMMIT IT;
--   4. only then apply 110.
--
-- PERMISSIONS ARE PRESERVED BY CONSTRUCTION. Every pre-existing function
-- goes back with `create or replace`, which keeps the owner and the ACL.
-- Nothing here drops one. A drop-and-recreate resets them to Postgres's
-- default of EXECUTE TO PUBLIC, which is how a locked-down function quietly
-- becomes callable from a browser.


-- =====================================================================
-- =====================================================================
-- STEP 0 -- STOP NEW LOANS. Its own tiny transaction, run FIRST and alone.
--
-- Withdrawal takes minutes and the game is live throughout. This closes the
-- two doors that CREATE a loan and leaves every door that ENDS one open, so
-- nobody can start something in the window while everyone already out can
-- still come home.
--
-- /api/loans calls these two through the service key, so a revoke here makes
-- a proposal or an acceptance fail immediately with a permission error --
-- ugly, and the right kind of ugly: refused, not half-done.
--
-- loan_close, return_loan_early and return_loans_at_rollover are deliberately
-- NOT revoked. Step A needs them.

begin;
revoke execute on function public.propose_loan(uuid, uuid, integer) from service_role;
revoke execute on function public.answer_loan(uuid, uuid, text) from service_role;
commit;

-- Prove it: both should now show no service_role.
select p.proname, coalesce(array_to_string(p.proacl, ' '), 'DEFAULT') as acl
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname in ('propose_loan','answer_loan','loan_close',
                     'return_loan_early','return_loans_at_rollover')
 order by p.proname;


-- =====================================================================
-- STEP A -- SEND EVERYBODY HOME. Its own transaction, repeatable.
--
-- A live loan has the player's club_id set to the BORROWING club and
-- players.owner_club_id set to his parent. Step C drops that column, and
-- with a loan open that does not fail -- it loses the fact, and the borrower
-- simply keeps the player for nothing.
--
-- return_loans_at_rollover raises MATCH_IN_PLAY if either club of any loan is
-- playing. If it does: wait for full time and run this again. It is
-- idempotent, so running it twice costs one query.

begin;
select public.return_loans_at_rollover();
do $$
declare n integer;
begin
  select count(*) into n from public.players where owner_club_id is not null;
  if n <> 0 then
    raise exception 'ROLLBACK REFUSED: % player(s) are still owned by another '
      'club. Nothing has been changed. Run return_loans_at_rollover() again '
      'once no match is in play.', n;
  end if;
end $$;
commit;


-- =====================================================================
-- STEP B -- REVERT THE APPLICATION, AND DEPLOY, BEFORE STEP C.
--
-- NOT "the order does not matter much". It matters, and in one direction.
--
-- app/api/squad/route.ts selects `owner_club_id, loan_until` from players.
-- PostgREST errors on a column that is not there, so dropping those two
-- columns while the loan-aware build is still live breaks the SQUAD SCREEN
-- for every manager -- not the loan screen, the squad screen, the one they
-- use every day. That is the whole argument for this order.
--
--   git revert / reset the branch off main, push, let Vercel deploy;
--   confirm /squad loads and /loans is gone before starting step C.
--
-- In the window between step 0 and here, /loans is still on screen and a
-- proposal fails with a permission error. That is the cost of doing this
-- while the game is live, and it is smaller than the alternative: reverting
-- the app first would take lib/rolloverRun.ts's call to
-- return_loans_at_rollover with it, so a rollover landing in the window
-- would reach apply_rollover with a loan open and fail its club deletion.
-- Step A has already emptied the loans, which is what makes this safe.
--
-- PICK A WINDOW BETWEEN ROUNDS. Matches run in 6-minute batches, and step C
-- takes locks on match rows.


-- =====================================================================
-- STEP C -- THE DATABASE, ALL OF IT, IN ONE TRANSACTION.
--
-- Paste 110_ROLLBACK_PRODUCTION.sql where it says so below, then run from
-- `begin;` to `commit;` in one go. Any refusal undoes the lot.

begin;

-- ---------------------------------------------------------------------
-- C0. the preconditions again, because the game has been running between
--     step A and here.

do $$
declare n integer;
begin
  select count(*) into n from public.players where owner_club_id is not null;
  if n <> 0 then
    raise exception 'ROLLBACK REFUSED: % player(s) owned by another club. '
      'Step A did not hold -- or a loan was agreed after it. Nothing has '
      'been changed.', n;
  end if;

  select count(*) into n from public.matches
   where status in ('live','in_progress');
  if n <> 0 then
    raise exception 'ROLLBACK REFUSED: % match(es) live or in progress. '
      'Squads change shape below; wait for full time. Nothing has been '
      'changed.', n;
  end if;

  select count(*) into n from public.loans
   where status = 'accepted' and returned_at is null;
  if n <> 0 then
    raise exception 'ROLLBACK REFUSED: % loan row(s) still open. Nothing has '
      'been changed.', n;
  end if;
end $$;


-- ---------------------------------------------------------------------
-- C1. THE TEN SPLICED FUNCTIONS, from the preflight capture.
--
--     >>> PASTE THE WHOLE OF 110_ROLLBACK_PRODUCTION.sql HERE <<<
--
--     Ten `create or replace function` statements:
--
--       complete_offer    make_offer        respond_offer
--       sell_player       buy_player        offer_for_star
--       promote_prospect  set_not_for_sale  player_state
--       replace_squad
--
--     Plus, from section 9b, any name 110 CREATES that already existed --
--     those are restored here too, not dropped in C3.

-- ---------------------------------------------------------------------
-- C2. AND THE PASTE IS CHECKED, not assumed.
--
--     If C1 was skipped, these ten still carry 110's markers and still call
--     loan_lock and squad_load -- which C3 is about to drop. That is a
--     broken market and a broken takeover, from a rollback that said it
--     worked. So: refuse.

do $$
declare bad text;
begin
  select string_agg(p.proname, ', ' order by p.proname) into bad
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('complete_offer','make_offer','respond_offer',
                       'sell_player','buy_player','offer_for_star',
                       'promote_prospect','set_not_for_sale','player_state',
                       'replace_squad')
     and p.prosrc like '%/* 110-%';
  if bad is not null then
    raise exception 'ROLLBACK REFUSED: these still carry 110 and would be '
      'left calling functions C3 drops: %. Paste '
      '110_ROLLBACK_PRODUCTION.sql into C1 and run again. Nothing has been '
      'changed.', bad;
  end if;

  /* and the same for the loan functions they used to call */
  select string_agg(p.proname, ', ' order by p.proname) into bad
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('complete_offer','make_offer','respond_offer',
                       'sell_player','buy_player','offer_for_star',
                       'promote_prospect','set_not_for_sale','player_state',
                       'replace_squad')
     and (p.prosrc like '%loan_lock%' or p.prosrc like '%squad_load%'
          or p.prosrc like '%owner_club_id%' or p.prosrc like '%playable(%');
  if bad is not null then
    raise exception 'ROLLBACK REFUSED: these still reference loan objects: %. '
      'The capture pasted into C1 is not a pre-110 body. Nothing has been '
      'changed.', bad;
  end if;
end $$;


-- ---------------------------------------------------------------------
-- C3. THE GUARD FIRST, because everything below changes players rows and it
--     raises ON_LOAN on a man who is on loan. With C0 proved, nobody is --
--     so this is order, not luck.

drop trigger if exists players_on_loan_guard on public.players;
drop function if exists public.players_on_loan_guard();


-- ---------------------------------------------------------------------
-- C4. THE NEW FUNCTIONS, callers before called.
--
--     Drop only the names the preflight reported ABSENT. If section 2 said
--     one ALREADY EXISTED, it was restored in C1 instead -- delete its line
--     from here before running.

drop function if exists public.return_loans_at_rollover();
drop function if exists public.return_loan_early(uuid, uuid);
drop function if exists public.answer_loan(uuid, uuid, text);
drop function if exists public.propose_loan(uuid, uuid, integer);
drop function if exists public.loan_close(uuid, text);
drop function if exists public.expire_loans();

drop function if exists public.loan_match_in_play(uuid[]);
drop function if exists public.loan_lock(uuid[]);
drop function if exists public.loan_returns_at();
drop function if exists public.rollover_gate_at(timestamptz);
drop function if exists public.loan_fee_cap(integer, integer);
drop function if exists public.playable(uuid);
drop function if exists public.squad_load(uuid);

--     110 drops these two itself. Here in case it failed partway.
drop function if exists public.splice_once(text, text, text, text);
drop function if exists public.one_def(text);


-- ---------------------------------------------------------------------
-- C5. THE LOANS TABLE IS KEPT, RENAMED.
--
--     It is the only record of who borrowed whom, for how much and when,
--     and it survives a club being deleted because name_the_loan copies the
--     player's and both clubs' names into the row at insert. Dropping it
--     throws that away to save a table nothing reads.

alter table if exists public.loans rename to loans_before_rollback_110;
drop trigger if exists name_the_loan on public.loans_before_rollback_110;
drop function if exists public.name_the_loan();

--     If the history has been decided not worth keeping, then INSTEAD of
--     those three:
--       drop table if exists public.loans cascade;
--       drop function if exists public.name_the_loan();


-- ---------------------------------------------------------------------
-- C6. THE TWO COLUMNS, LAST. C0 is what makes this safe.

alter table public.players
  drop column if exists loan_until,
  drop column if exists owner_club_id;

drop index if exists public.players_owner_club_id_idx;


-- ---------------------------------------------------------------------
-- C7. AND NOTHING OF 110 IS LEFT, asserted before the commit.

do $$
declare n integer; bad text;
begin
  select count(*) into n from information_schema.columns
   where table_schema='public' and table_name='players'
     and column_name in ('owner_club_id','loan_until');
  if n <> 0 then
    raise exception 'ROLLBACK INCOMPLETE: % loan column(s) still on players.', n;
  end if;

  select string_agg(p.proname, ', ' order by p.proname) into bad
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('squad_load','playable','loan_fee_cap','rollover_gate_at',
                       'loan_returns_at','loan_lock','loan_match_in_play',
                       'loan_close','propose_loan','answer_loan',
                       'return_loan_early','return_loans_at_rollover',
                       'expire_loans','name_the_loan','players_on_loan_guard',
                       'one_def','splice_once');
  if bad is not null then
    raise exception 'ROLLBACK INCOMPLETE: still present: %. If the preflight '
      'reported one of these as ALREADY EXISTING before 110, remove it from '
      'this check -- it was restored, not dropped.', bad;
  end if;

  if exists (select 1 from pg_trigger where tgname='players_on_loan_guard') then
    raise exception 'ROLLBACK INCOMPLETE: the guard trigger is still attached.';
  end if;

  if to_regclass('public.loans') is not null then
    raise exception 'ROLLBACK INCOMPLETE: public.loans is still called loans.';
  end if;
end $$;

commit;


-- =====================================================================
-- AFTER THE COMMIT -- check the ten kept their permissions. Compare row for
-- row with the preflight's section 8.

select p.proname, p.oid::regprocedure::text as signature,
       pg_get_userbyid(p.proowner) as owner,
       coalesce(array_to_string(p.proacl, ' '), 'DEFAULT -- WRONG') as acl,
       length(replace(p.prosrc, chr(13), '')) as chars_lf,
       md5(replace(p.prosrc, chr(13), '')) as md5_lf
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname in ('complete_offer','make_offer','respond_offer','sell_player',
                     'buy_player','offer_for_star','promote_prospect',
                     'set_not_for_sale','player_state','replace_squad')
 order by p.proname;

-- md5_lf must equal the preflight's md5_lf for every row. If one differs,
-- the body that went back is not the body that was captured.

-- And the history, kept:
select count(*) as loans_kept from public.loans_before_rollback_110;
select transfer_type, count(*) from public.transfers
 where transfer_type in ('loan','loan_return') group by transfer_type;


-- =====================================================================
-- WHAT THIS DOES NOT UNDO, AND CANNOT.
--
-- FEES THAT HAVE BEEN PAID. A loan fee moves coins from the borrowing
-- manager to the lending manager at acceptance, once, with no refund -- the
-- approved rule, disclosed to both managers above the button before they
-- agree. Dropping the feature does not move the coins back and this file
-- does not try. Every one is on the record:
--
--   select t.created_at, t.price as fee, t.player_id,
--          f.name as from_club, u.name as to_club
--     from transfers t
--     join clubs f on f.id = t.from_club_id
--     join clubs u on u.id = t.to_club_id
--    where t.transfer_type = 'loan' and t.price > 0
--    order by t.created_at;
--
-- so putting them back, if that is ever wanted, is a deliberate correction
-- with a figure attached -- not a side effect of a rollback.
--
-- THE TRANSFERS ROWS. Types 'loan' and 'loan_return' stay. Nothing in the
-- pre-110 application filters on transfer_type beyond displaying it, so they
-- remain in a club's history as what they were. Leave them: they are true.
--
-- THE NOTIFICATIONS. Kinds 'loan_proposed', 'loan_accepted', 'loan_refused'
-- and 'loan_returned' stay. app/inbox/page.tsx's shelfOf() files an
-- unrecognised kind under "League" and renders the row's own title and body,
-- so they read correctly and appear on the wrong shelf. Harmless, and true.
-- Delete them only if you want them gone:
--
--   delete from notifications where kind like 'loan%';
--
-- APPEARANCES AND DISCIPLINE EARNED ON LOAN. A borrowed player's apps,
-- cards, bans and senior_apps_total were written by the ordinary match and
-- discipline paths, which 110 does not touch. They are his, they are
-- correct, and nothing here disturbs them.
