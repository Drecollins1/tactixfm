-- 043_swap_news.sql
--
-- A SWAP SHOULD READ LIKE A SWAP (chat 42, Ola: "it says i bought a player for
-- 20k coins, whereas i swapped him with one of my big players and topped it
-- with 20k").
--
-- complete_offer wrote two rows into transfers, one for each man, and gave
-- BOTH of them the balance as the price. So the news made two claims and got
-- both wrong: it never mentioned the exchange, and it billed 20,000 to each
-- club when 20,000 changed hands once.
--
-- Two changes here.
--
-- swap_with names the man going the other way, so a transfer row carries the
-- whole deal rather than half of it and the news can say what actually
-- happened without having to guess which two rows belong together.
--
-- And price becomes what THAT club actually paid: the balance falls on one
-- side only. A buyer topping up 20,000 has 20,000 against his row and nothing
-- against theirs; if the balance runs the other way, so does the figure.
--
-- Nothing else about complete_offer changes -- the same players move, the same
-- coins move, the same roles are exchanged.
--
-- NOT TESTED ON A LOCAL POSTGRES.

alter table public.transfers
  add column if not exists swap_with uuid references public.players(id) on delete set null;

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
    select count(1) into v_left from players where club_id = v_seller.id;
    if v_left <= 18 then raise exception 'SQUAD_TOO_SMALL'; end if;

    select count(1) into v_keeps from players
     where club_id = v_seller.id and position = 'GK' and id <> v_p.id;
    if v_p.position = 'GK' and v_keeps < 2 then raise exception 'KEEPERS_NEEDED'; end if;
  end if;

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

  if v_o.swap_player_id is not null then
    -- the incoming man takes the outgoing man's place, so neither side is left
    -- a player short in its eleven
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

    -- the balance falls on ONE side. Whoever did not pay it has 0 on his row.
    insert into transfers (player_id, from_club_id, to_club_id, price, transfer_type, status, season_id, created_at, swap_with)
    values (v_o.player_id, v_seller.id, v_buyer.id, greatest(v_fee, 0), 'swap', 'completed',
            (select id from seasons where is_active limit 1), now(), v_o.swap_player_id);

    insert into transfers (player_id, from_club_id, to_club_id, price, transfer_type, status, season_id, created_at, swap_with)
    values (v_o.swap_player_id, v_buyer.id, v_seller.id, greatest(-v_fee, 0), 'swap', 'completed',
            (select id from seasons where is_active limit 1), now(), v_o.player_id);
  else
    update players
       set club_id = v_buyer.id, squad_role = 'Reserve', plays = null, push = 0,
           training_focus = false
     where id = v_o.player_id;

    insert into transfers (player_id, from_club_id, to_club_id, price, transfer_type, status, season_id, created_at)
    values (v_o.player_id, v_seller.id, v_buyer.id, v_fee, 'buy', 'completed',
            (select id from seasons where is_active limit 1), now());
  end if;

  update offers set status = 'accepted', decided_at = now() where id = p_offer;

  update offers set status = 'expired', decided_at = now()
   where player_id = v_o.player_id and id <> p_offer and status in ('pending', 'countered');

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
