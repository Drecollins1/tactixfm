-- ROLLBACK FOR 110 -- the structure. The function bodies come from the
-- preflight capture, NOT from this repository.
--
-- NOT A MIGRATION. This file is never applied as part of a deployment.
--
-- WHY THE BODIES ARE NOT IN HERE, when 076_ROLLBACK.sql has its two
-- written out in full: because 076 was rolled back from a capture taken off
-- the live database on 28 October, and the ten functions 110 splices cannot
-- be captured from here. There is no production connection string on the
-- machine this was written on -- deliberately -- and the repository is not a
-- record of what is running: apply_rollover differs from it in two places
-- (migration 105), sell_player is 032 plus 033's substitution, and
-- set_lineup and restore_lineups match no text in this repository at all.
--
-- Pasting the repository's version of complete_offer as a "rollback" would
-- install a body nobody has ever run. So:
--
--   1. run supabase/migrations/110_PREFLIGHT.sql on production FIRST;
--   2. save its section 5 output as 110_ROLLBACK_PRODUCTION.sql and commit
--      it;
--   3. only then apply 110.
--
-- Step 2 is the rollback. This file is the order it goes back in, and the
-- things that must be true before it does.
--
-- PERMISSIONS ARE PRESERVED BY CONSTRUCTION. Every pre-existing function
-- goes back with `create or replace`, which KEEPS the owner and the ACL --
-- that is why nothing below drops one. A drop-and-recreate would reset them
-- to Postgres's default of EXECUTE to PUBLIC, which is how a locked-down
-- function quietly becomes callable from a browser. The preflight records
-- what those ACLs were, as evidence rather than as something to replay.


-- =====================================================================
-- STOP. TWO THINGS MUST BE TRUE FIRST.
--
-- A. NO LOAN MAY BE OPEN.
--
-- A live loan has the player's club_id set to the BORROWING club and
-- players.owner_club_id set to his parent. Dropping that column is what the
-- rest of this file does -- and it would make the arrangement permanent and
-- invisible: the borrower simply owns him, for nothing, and the only record
-- of whose he was is the loans table this file is about to put aside.
--
-- So send everybody home first, while the functions that know how still
-- exist:

select public.return_loans_at_rollover();

-- and refuse to go on if anything is left. This should return 0.

select count(*) as must_be_zero from public.players where owner_club_id is not null;

-- If it is not zero, STOP. return_loans_at_rollover raises MATCH_IN_PLAY if
-- either club of a loan is playing, which is the likely reason -- wait for
-- full time and run it again. Do not drop the column with a loan open.
--
-- B. NOTHING IS BEING PLAYED.
--
-- This should return no rows. The guard below is dropped first and the
-- squads change shape as men go home; neither belongs in the middle of a
-- match.

select id, status, home_club_id, away_club_id
  from public.matches where status in ('live','in_progress');


-- =====================================================================
-- 1. THE TEN SPLICED FUNCTIONS, from the preflight capture.
--
--    Paste 110_ROLLBACK_PRODUCTION.sql here, or run it as its own file.
--    Ten `create or replace function` statements:
--
--      complete_offer    make_offer        respond_offer
--      sell_player       buy_player        offer_for_star
--      promote_prospect  set_not_for_sale  player_state
--      replace_squad
--
--    After it, none of them mentions a loan. Confirm:

select p.proname, position('110-' in p.prosrc) as should_be_zero
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname in ('complete_offer','make_offer','respond_offer','sell_player',
                     'buy_player','offer_for_star','promote_prospect',
                     'set_not_for_sale','player_state','replace_squad')
 order by p.proname;

--    and that the permissions are as the preflight recorded them:

select p.proname, pg_get_userbyid(p.proowner) as owner,
       coalesce(array_to_string(p.proacl, E'\n'), '(default: execute to public)') as acl
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname in ('complete_offer','make_offer','respond_offer','sell_player',
                     'buy_player','offer_for_star','promote_prospect',
                     'set_not_for_sale','player_state','replace_squad')
 order by p.proname;


-- =====================================================================
-- 2. THE GUARD, FIRST, because everything below changes players rows and it
--    raises ON_LOAN on any change to a man who is on loan. With step A done
--    nobody is, so this is belt and braces -- but in the wrong order it is
--    an obstacle rather than a safeguard.

drop trigger if exists players_on_loan_guard on public.players;
drop function if exists public.players_on_loan_guard();


-- =====================================================================
-- 3. THE NEW FUNCTIONS. Drop only the ones the preflight reported ABSENT
--    before 110. If section 1 of the preflight said one of these ALREADY
--    EXISTED, do not drop it -- put its captured definition back instead,
--    with `create or replace`.
--
--    Dropped in dependency order: the callers before the called.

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

--    110 drops these two itself, at the end. Here in case it failed partway.
drop function if exists public.splice_once(text, text, text, text);
drop function if exists public.one_def(text);


-- =====================================================================
-- 4. THE LOANS TABLE IS KEPT, RENAMED.
--
--    It is the only record of who borrowed whom, for how much, and when --
--    and it survives a club being deleted, because name_the_loan copies the
--    player's and both clubs' names into the row at insert. Dropping it
--    throws that away to save a table nothing reads.
--
--    Rename it instead. Nothing in a rolled-back application looks for it,
--    and it costs one name.

alter table if exists public.loans rename to loans_before_rollback_110;
drop trigger if exists name_the_loan on public.loans_before_rollback_110;
drop function if exists public.name_the_loan();

--    If you genuinely want nothing of 110 left, and have decided the history
--    is not worth keeping, then instead of the three statements above:
--
--      drop table if exists public.loans cascade;
--      drop function if exists public.name_the_loan();


-- =====================================================================
-- 5. THE TWO COLUMNS, LAST.
--
--    Step A is what makes this safe. Dropping owner_club_id while a loan is
--    open does not fail -- there is nothing to fail against once the trigger
--    is gone -- it just loses the fact, with the player left standing at the
--    borrowing club.

alter table public.players
  drop column if exists loan_until,
  drop column if exists owner_club_id;

drop index if exists public.players_owner_club_id_idx;


-- =====================================================================
-- 6. WHAT THIS DOES NOT UNDO, AND CANNOT.
--
-- FEES THAT HAVE BEEN PAID. A loan fee moves coins from the borrowing
-- manager to the lending manager at acceptance, once, with no refund -- that
-- is the approved rule, and it is disclosed to both managers before they
-- agree. Dropping the feature does not move the coins back and this file
-- does not try to. Every one of them is on the record:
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
-- with a figure attached -- not a side effect of a rollback. Decide it
-- separately and in the open.
--
-- THE TRANSFERS ROWS. Types 'loan' and 'loan_return' stay. Nothing in the
-- pre-110 application filters on transfer_type beyond displaying it, so they
-- remain in a club's history as what they were. Leave them: they are true.
--
-- THE NOTIFICATIONS. Kinds 'loan_proposed', 'loan_accepted', 'loan_refused'
-- and 'loan_returned' stay. app/inbox/page.tsx files anything it does not
-- recognise under "League" (shelfOf falls through), and renders the row's own
-- title and body, so they read correctly and simply appear on the wrong
-- shelf. Harmless, and true. Delete them only if you want them gone:
--
--   delete from notifications where kind like 'loan%';
--
-- APPEARANCES AND DISCIPLINE EARNED ON LOAN. A borrowed player's apps,
-- cards, bans and senior_apps_total were written by the ordinary match and
-- discipline paths, which 110 does not touch. They are his, they are
-- correct, and nothing here should disturb them.
--
-- THE APPLICATION. /loans, /api/loans and the squad screen's On loan chip go
-- with the code, not with this file. Revert the branch and redeploy; the
-- order does not matter much, because /api/loans returns an error rather
-- than a wrong answer once the functions are gone.
