-- live-complete-offer.sql
--
-- THE FUNCTION AS IT IS ACTUALLY INSTALLED, captured 22 October 2026 from the
-- Supabase SQL editor with
--
--   select pg_get_functiondef(oid) from pg_proc where proname = 'complete_offer';
--
-- Kept here so the tests in sim/offer-function.ts run against production's own
-- text rather than against a migration file that may or may not describe it.
-- Ignoring comments and whitespace it is character-for-character identical to
-- migration 066, which is how we know 066 is what is running.
--
-- It contains no MATCH_IN_PLAY, no swap_with, and greatest(v_fee, 0) twice.

CREATE OR REPLACE FUNCTION public.complete_offer(p_offer uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
begin
  select * into v_o from offers where id = p_offer for update;
  if not found then raise exception 'NO_OFFER'; end if;

  v_fee := coalesce(v_o.counter_fee, v_o.fee);

  select * into v_buyer from clubs where id = v_o.from_club_id;
  select * into v_seller from clubs where id = v_o.to_club_id;
  select * into v_p from players where id = v_o.player_id for update;

  if v_p.club_id is distinct from v_seller.id then raise exception 'ALREADY_GONE'; end if;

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

  -- the balance, either way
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

  /**
   * THE INCOMING MAN TAKES THE OUTGOING MAN'S PLACE.
   *
   * A straight sale drops a newcomer into the reserves, which is right when
   * nobody leaves. In a swap each club loses someone, and if he was in the
   * eleven the side would go out with ten -- which is exactly how Lusaka
   * Warriors ended up unable to kick off. So the roles are exchanged with the
   * players.
   */
  if v_o.swap_player_id is not null then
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

    insert into transfers (player_id, from_club_id, to_club_id, price, transfer_type, status, season_id, created_at)
    values (v_o.swap_player_id, v_buyer.id, v_seller.id, greatest(v_fee, 0), 'swap', 'completed',
            (select id from seasons where is_active limit 1), now());
  else
    update players
       set club_id = v_buyer.id, squad_role = 'Reserve', plays = null, push = 0,
           training_focus = false
     where id = v_o.player_id;

    /**
     * AND THE SELLER DOES NOT GO DOWN TO TEN (chat 45).
     *
     * The swap branch above already understood this -- it exchanges the
     * roles so neither side loses a place. A straight sale did not, and
     * Ola found out the hard way: he sold a man out of his Starting XI,
     * the side dropped to ten, and there is NO WAY BACK through the game.
     * The squad page offers only swap, which is one out and one in and so
     * can never change the count; the one-time picker refuses with "You
     * have already picked your squad"; and every save is then rejected
     * with "Pick exactly 11 different players". It took a hand-written
     * update to the database to get his eleventh man back.
     *
     * So the place is filled here, from the bench, preferring a man of
     * the same line -- a midfielder for a midfielder -- and falling back
     * to the best fit substitute if that line has nobody left. The
     * manager can change it at leisure afterwards; what matters is that
     * he is never left with a side he cannot legally field.
     *
     * The bench may drop to six and that is allowed: the squad page
     * checks "at most 7 substitutes", never "exactly 7".
     *
     * If the bench is empty or everyone on it is hurt, nothing is
     * promoted and the side stays short -- which is why the squad page
     * now also lets a manager add a man to a short eleven.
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
  end if;

  insert into transfers (player_id, from_club_id, to_club_id, price, transfer_type, status, season_id, created_at)
  values (v_o.player_id, v_seller.id, v_buyer.id, greatest(v_fee, 0),
          case when v_o.swap_player_id is null then 'buy' else 'swap' end,
          'completed', (select id from seasons where is_active limit 1), now());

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
$function$

;
