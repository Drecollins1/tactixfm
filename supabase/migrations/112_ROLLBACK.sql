-- 112_ROLLBACK.sql — undo 112_a_player_can_be_put_on_the_loan_list.sql
--
-- READ THIS BEFORE RUNNING IT.
--
-- ============================================================= THE ORDER
--
-- THE APPLICATION COMES OFF FIRST. Four routes read `players.loan_listed`:
-- /api/squad and /api/loans and /api/market select it, and /api/squad calls
-- set_loan_listed. Drop the column while the deployed code still asks for it
-- and the squad screen, the Loans screen and the market's "At other clubs"
-- half all fail to load -- which is a worse outage than the feature.
--
--   1. Revert the application (112's app commits), and let Vercel deploy it.
--   2. Confirm the live site loads /squad, /loans and /market?half=clubs.
--   3. THEN run this file.
--
-- That is the same ordering 111's rollback records, for the same reason.
--
-- ===================================================== WHAT IS LOST, EXACTLY
--
-- THE ADVERTS THEMSELVES. `loan_listed` is the only record of which players
-- their managers had offered, and dropping a column takes its data with it.
-- Nothing else goes:
--
--   * No loan is cancelled, ended or shortened. Loans live in `loans` and in
--     `players.owner_club_id`, and this file touches neither. A player out on
--     loan stays out and goes home on the normal date by the normal path.
--   * No pending request is affected. 112 never read `loans`, and a request
--     has never depended on a listing: loan_accept re-checks every rule for
--     itself at the moment it is answered.
--   * No coin moves and no player moves.
--   * `not_for_sale` is untouched. 112 never wrote to it.
--
-- So the cost of this rollback is that every manager who had advertised a
-- player must advertise him again if 112 is ever re-applied. Section 1 prints
-- how many that is BEFORE anything is dropped, so the loss is a number
-- somebody saw rather than a surprise afterwards.
--
-- ============================================ WHAT IT DOES NOT HAVE TO DO
--
-- NOTHING OF 108, 110 OR 111 IS RESTORED HERE, because 112 replaced nothing.
-- Every object it created was new: two columns, two functions, two triggers
-- and one index. There is no deployed body to put back, which is why this
-- file is a list of drops and not a transcript of old sources -- and section
-- 3 proves the claim rather than asserting it.
--
-- ONE TRANSACTION. If any step raises, nothing is dropped.

begin;

-- ===========================================================================
-- 1. WHAT IS ABOUT TO BE LOST
-- ===========================================================================

do $$
declare
  v_listed  integer;
  v_live    integer;
  v_pending integer;
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema='public' and table_name='players'
       and column_name='loan_listed') then
    raise notice '112 is not applied -- players.loan_listed is not there. '
                 'Nothing to roll back.';
    return;
  end if;

  execute 'select count(*)::int from players where loan_listed' into v_listed;
  select count(*)::int into v_live
    from players where owner_club_id is not null;
  select count(*)::int into v_pending
    from loans where status = 'pending' and expires_at > now();

  raise notice '112 ROLLBACK: % advert(s) will be lost. % loan(s) are running '
               'and % request(s) are pending -- NEITHER is affected by this '
               'file.', v_listed, v_live, v_pending;
end $$;

-- ===========================================================================
-- 2. THE DROPS, in the reverse of the order 112 created them
--
-- The triggers first, so nothing fires while the functions behind them are
-- going. Then the functions, then the index, then the columns. `if exists`
-- throughout, so a half-applied 112 rolls back as cleanly as a whole one.
-- ===========================================================================

drop trigger if exists clubs_manager_clears_listings on public.clubs;
drop trigger if exists players_loan_listing_clears on public.players;

drop function if exists public.clubs_manager_clears_listings();
drop function if exists public.players_loan_listing_clears();
drop function if exists public.set_loan_listed(uuid, uuid, boolean);
/* the window and the batched state before the one they are built on */
drop function if exists public.loan_window_count(uuid);
/* both shapes: 112 carried an OFFSET one before the cursor replaced it, and
   a bench that ran an earlier copy of the file may still have it */
drop function if exists public.loan_window(uuid, integer, timestamptz, uuid);
drop function if exists public.loan_window(uuid, integer, integer);
drop function if exists public.loan_listing_states(uuid[]);
drop function if exists public.loan_listing_state(uuid);

drop index if exists public.players_loan_listed_idx;

alter table public.players drop column if exists loan_listed_at;
alter table public.players drop column if exists loan_listed;

-- ===========================================================================
-- 3. PROOF
--
-- Everything 112 added is gone, and -- the half that matters more --
-- everything it did NOT add is still here. 108's not-for-sale rules, 110's
-- ten spliced markers and 111's five functions are all untouched, because
-- 112 never re-created any of them.
-- ===========================================================================

do $$
declare
  v_left text := '';
  v_gone text := '';
  v_fn   text;
begin
  if exists (select 1 from information_schema.columns
              where table_schema='public' and table_name='players'
                and column_name in ('loan_listed','loan_listed_at')) then
    v_left := v_left || ' a column';
  end if;
  if exists (select 1 from pg_proc
              where pronamespace='public'::regnamespace
                and proname in ('loan_listing_state','loan_listing_states',
                                'loan_window','loan_window_count',
                                'set_loan_listed',
                                'players_loan_listing_clears',
                                'clubs_manager_clears_listings')) then
    v_left := v_left || ' a function';
  end if;
  if exists (select 1 from pg_trigger
              where tgname in ('players_loan_listing_clears',
                               'clubs_manager_clears_listings')
                and not tgisinternal) then
    v_left := v_left || ' a trigger';
  end if;
  if v_left <> '' then
    raise exception '112 rollback did not finish --%', v_left;
  end if;

  /* 108's not-for-sale rules, and 110 and 111's loan path: all of it must
     still be here, because 112 never re-created any of it */
  for v_fn in
    select x from unnest(array[
      'set_not_for_sale','players_not_for_sale_guard','offers_not_for_sale',
      'clubs_manager_changed','player_state',
      'propose_loan','answer_loan','loan_accept','decide_loan_ai','loan_close',
      'loan_fee_cap','loan_min_fee','loan_cover_ok','line_need','loan_lock',
      'playable','squad_load']) x
  loop
    if not exists (select 1 from pg_proc
                    where proname = v_fn
                      and pronamespace='public'::regnamespace) then
      v_gone := v_gone || ' ' || v_fn;
    end if;
  end loop;
  if v_gone <> '' then
    raise exception '112 rollback removed something it must not have --%', v_gone;
  end if;

  if (select count(*) from pg_proc
       where pronamespace='public'::regnamespace
         and prosrc like '%/* 110-%') <> 10 then
    raise exception '110''s ten markers are not intact after the 112 rollback';
  end if;

  if not exists (select 1 from information_schema.columns
                  where table_schema='public' and table_name='players'
                    and column_name='not_for_sale') then
    raise exception 'players.not_for_sale is gone -- STOP';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema='public' and table_name='loans'
                    and column_name='decision_note') then
    raise exception 'loans.decision_note (111) is gone -- STOP';
  end if;

  raise notice '112 rolled back. The loan list is gone; 108, 110 and 111 are '
               'exactly as they were, and every running loan is untouched.';
end $$;

commit;
