-- 069_the_offer_function_forgets_nothing.sql
--
-- Approved by Ola and RUN in the Supabase SQL Editor on 22 October 2026.
-- This file is a RECORD of what is in the database.
--
-- Verified afterwards: MATCH_IN_PLAY, swap_with, greatest(-v_fee, 0) and
-- position_line all present in the installed body, which is now 7,635
-- characters.
--
-- THIS IS A DIFF AGAINST WHAT IS RUNNING, NOT AGAINST A FILE.
--
-- The installed body was read on 22 October with
--
--   select pg_get_functiondef(oid) from pg_proc where proname = 'complete_offer';
--
-- and is kept at sim/live-complete-offer.sql. Ignoring comments and
-- whitespace it is character-for-character identical to migration 066 --
-- 4,365 characters either way -- so 066 is what is running, and the tests
-- below run against that captured text rather than against the migration.
--
-- WHAT HAPPENED
--
-- Migration 066 fixed a real trap -- selling a starter left a side of ten with
-- no way back -- but it was written on top of the 042 body of complete_offer
-- rather than the one that was running. 043 and 050 had both edited that
-- function since, and `create or replace` is whole-function, so both of their
-- corrections were silently undone:
--
--   043  a swap writes swap_with, and the balance is charged to ONE side.
--        066 dropped swap_with entirely and wrote greatest(v_fee, 0) on both
--        rows, so a 298,600 top-up is recorded as 298,600 paid by each club.
--        This is the exact complaint from chat 42: "it says i bought a player
--        for 20k coins, whereas i swapped him and topped it with 20k."
--
--   050  no transfer completes while either club has a live match. 050 put
--        the guard in complete_offer on purpose -- "every route reaches it,
--        so there is one guard rather than three that must each be
--        remembered" -- and 066 removed the only copy. respond_offer (063)
--        has none of its own, and app/api/offers/route.ts only translates
--        MATCH_IN_PLAY for display; it never checks.
--
-- The coins were never wrong. The payment block survived 066 untouched: the
-- balance still moves once, from one manager to the other. It is the RECORD
-- that is wrong, and the record is what the news feed and the new career
-- history read.
--
-- WHAT THIS FILE DOES
--
-- One function, redefined once, carrying all three behaviours:
--
--   1. 050's MATCH_IN_PLAY guard, back where 050 put it.
--   2. 043's swap_with and one-sided balance, back as they were.
--   3. 066's bench promotion after a straight sale, kept exactly as 066
--      wrote it -- including position_line(), which 066 added and which
--      nothing else here touches.
--
-- Everything else -- the locks, the squad-size and keeper checks, the coin
-- movement, the expiry of competing offers, the return value -- is 066's,
-- character for character.
--
-- ONE DELIBERATE CHANGE BEYOND RESTORING THE THREE
--
-- A straight sale records `v_fee`, as 043 wrote it, not 066's
-- greatest(v_fee, 0). A fee can be negative -- the coin block above handles
-- exactly that case, a seller paying a club to take a man off his hands --
-- and clamping it to zero records a deal that did not happen. If you would
-- rather keep 066's clamp, say so and it comes out; it is one word.
--
-- TESTED before being offered, on PostgreSQL 18.6 (PGlite, in process):
-- see sim/offer-function.ts. Every scenario is run twice, once against the
-- function as installed in Supabase today and once against this one, so the
-- tests show the fault as well as the fix. Installed: 17 checks pass, 9 fail.
-- This file: 26 pass, 0 fail.

create or replace function public.complete_offer(p_offer uuid)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_o       offers%rowtype;
  v_buyer   clubs%rowtype;
  v_seller  clubs%rowtype;
  v_p       players%rowtype;
  v_swap    players%rowtype;
  v_fee     integer;
  v_coins   integer;
  v_left    integer;
  v_keeps   integer;
  v_p_role  text;
  v_s_role  text;
  v_season  uuid;
begin
  select * into v_o from offers where id = p_offer for update;
  if not found then raise exception 'NO_OFFER'; end if;

  v_fee := coalesce(v_o.counter_fee, v_o.fee);

  select * into v_buyer from clubs where id = v_o.from_club_id;
  select * into v_seller from clubs where id = v_o.to_club_id;
  select * into v_p from players where id = v_o.player_id for update;

  if v_p.club_id is distinct from v_seller.id then raise exception 'ALREADY_GONE'; end if;

  /**
   * NOBODY LEAVES THE PITCH MID-MATCH (050).
   *
   * Every route into a completed deal -- a human accepting, a computer club
   * answering at once, a counter being paid -- comes through this function,
   * so the guard lives here and cannot be walked round. The engine reads the
   * eleven out of the players table every time it advances a match, so a
   * player who changes clubs at minute 60 simply vanishes from the side he
   * was playing for.
   *
   * Deliberately NOT a check on the Starting XI. Bidding for a club's best
   * player is what a transfer market IS, and he is in their eleven by
   * definition.
   */
  if exists (
    select 1 from matches
     where status = 'live'
       and (home_club_id in (v_buyer.id, v_seller.id)
            or away_club_id in (v_buyer.id, v_seller.id))
  ) then
    raise exception 'MATCH_IN_PLAY';
  end if;

  if v_o.swap_player_id is not null then
    select * into v_swap from players where id = v_o.swap_player_id for update;
    if not found then raise exception 'NO_SWAP_PLAYER'; end if;
    if v_swap.club_id is distinct from v_buyer.id then raise exception 'SWAP_ALREADY_GONE'; end if;
  else
    -- only a straight sale can shrink a squad
    select count(1) into v_left from players where club_id = v_seller.id;
    if v_left <= 18 then raise exception 'SQUAD_TOO_SMALL'; end if;

    select count(1) into v_keeps from players
     where club_id = v_seller.id and position = 'GK' and id <> v_p.id;
    if v_p.position = 'GK' and v_keeps < 2 then raise exception 'KEEPERS_NEEDED'; end if;
  end if;

  -- the balance, either way. It changes hands ONCE.
  if v_fee > 0 then
    if v_buyer.claimed_by is not null then
      select coalesce(coins, 0) into v_coins from managers where id = v_buyer.claimed_by;
      if v_coins < v_fee then raise exception 'NOT_ENOUGH_COINS'; end if;
      update managers set coins = coins - v_fee where id = v_buyer.claimed_by;
    end if;
    if v_seller.claimed_by is not null then
      update managers set coins = coalesce(coins, 0) + v_fee where id = v_seller.claimed_by;
    end if;
  elsif v_fee < 0 then
    if v_seller.claimed_by is not null then
      select coalesce(coins, 0) into v_coins from managers where id = v_seller.claimed_by;
      if v_coins < -v_fee then raise exception 'THEY_CANNOT_AFFORD_IT'; end if;
      update managers set coins = coins + v_fee where id = v_seller.claimed_by;
    end if;
    if v_buyer.claimed_by is not null then
      update managers set coins = coalesce(coins, 0) - v_fee where id = v_buyer.claimed_by;
    end if;
  end if;

  select id into v_season from seasons where is_active limit 1;

  if v_o.swap_player_id is not null then
    /**
     * THE INCOMING MAN TAKES THE OUTGOING MAN'S PLACE (066).
     *
     * In a swap each club loses someone, and if he was in the eleven the side
     * would go out with ten -- which is exactly how Lusaka Warriors ended up
     * unable to kick off. So the roles are exchanged with the players.
     */
    v_p_role := coalesce(v_p.squad_role, 'Reserve');
    v_s_role := coalesce(v_swap.squad_role, 'Reserve');

    update players
       set club_id = v_buyer.id, squad_role = v_s_role, plays = null, push = 0,
           training_focus = false
     where id = v_o.player_id;

    update players
       set club_id = v_seller.id, squad_role = v_p_role, plays = null, push = 0,
           training_focus = false
     where id = v_o.swap_player_id;

    /**
     * AND THE DEAL IS WRITTEN DOWN ONCE (043).
     *
     * swap_with names the man going the other way, so one row carries the
     * whole deal and the news can say what happened instead of guessing
     * which two rows belong together.
     *
     * The balance falls on ONE side. Whoever did not pay it has 0 against his
     * row; if the balance runs the other way, so does the figure. It changes
     * hands once, so it is recorded once.
     */
    insert into transfers (player_id, from_club_id, to_club_id, price, transfer_type, status, season_id, created_at, swap_with)
    values (v_o.player_id, v_seller.id, v_buyer.id, greatest(v_fee, 0), 'swap', 'completed',
            v_season, now(), v_o.swap_player_id);

    insert into transfers (player_id, from_club_id, to_club_id, price, transfer_type, status, season_id, created_at, swap_with)
    values (v_o.swap_player_id, v_buyer.id, v_seller.id, greatest(-v_fee, 0), 'swap', 'completed',
            v_season, now(), v_o.player_id);
  else
    update players
       set club_id = v_buyer.id, squad_role = 'Reserve', plays = null, push = 0,
           training_focus = false
     where id = v_o.player_id;

    /**
     * AND THE SELLER DOES NOT GO DOWN TO TEN (066, chat 45).
     *
     * The place is filled from the bench, preferring a man of the same line
     * -- a midfielder for a midfielder -- and falling back to the best fit
     * substitute if that line has nobody left. The bench may drop to six and
     * that is allowed. If the bench is empty or everyone on it is hurt,
     * nothing is promoted and the side stays short, which is why the squad
     * page also lets a manager add a man to a short eleven.
     */
    if coalesce(v_p.squad_role, 'Reserve') = 'Starting XI' then
      update players set squad_role = 'Starting XI'
       where id = (
         select id from players
          where club_id = v_seller.id
            and squad_role = 'Bench'
            and coalesce(injured_for, 0) = 0
          order by case when position_line(position) = position_line(v_p.position)
                        then 0 else 1 end,
                   overall_rating desc
          limit 1
       );
    end if;

    insert into transfers (player_id, from_club_id, to_club_id, price, transfer_type, status, season_id, created_at)
    values (v_o.player_id, v_seller.id, v_buyer.id, v_fee, 'buy', 'completed',
            v_season, now());
  end if;

  update offers set status = 'accepted', decided_at = now() where id = p_offer;

  update offers set status = 'expired', decided_at = now()
   where player_id = v_o.player_id and id <> p_offer and status in ('pending', 'countered');

  -- any other deal involving the man who has just moved the other way is off
  if v_o.swap_player_id is not null then
    update offers set status = 'expired', decided_at = now()
     where (player_id = v_o.swap_player_id or swap_player_id = v_o.swap_player_id)
       and id <> p_offer and status in ('pending', 'countered');
  end if;

  return jsonb_build_object('ok', true, 'fee', v_fee, 'swapped', v_o.swap_player_id is not null);
end;
$function$;

revoke all on function public.complete_offer(uuid) from public, anon, authenticated;
grant execute on function public.complete_offer(uuid) to service_role;

-- position_line(text) is 066's and is NOT redefined here: this file depends on
-- it and must not quietly replace it, which is the mistake being corrected.
--
-- NOTHING IS DELETED OR CHANGED BY THIS FILE. It redefines one function and
-- touches no row. The six swap pairs 066 mis-recorded are repaired separately,
-- from the accepted offers that hold the agreed fee -- see
-- sim/repair-swap-fees.ts, which prints the repair and does not run it.
--
-- Check afterwards, read-only:
--
--   select pg_get_functiondef('public.complete_offer(uuid)'::regprocedure);
