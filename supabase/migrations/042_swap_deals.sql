-- 042_swap_deals.sql
--
-- PLAYER-PLUS-CASH SWAPS (chat 42, Ola: "let managers swap players and add
-- the balance difference during transfers transactions").
--
-- AND: THE OFFERS SYSTEM FINALLY WRITTEN DOWN.
--
-- offers, make_offer, respond_offer, complete_offer and expire_offers have
-- only ever existed inside the database -- install-club-offers.js shipped the
-- TypeScript and the SQL was pasted in by hand. Nothing in the repository
-- described them, so a rebuilt database would have had a working app with no
-- transfer market at all. The table is recreated here exactly as it stands
-- (create table IF NOT EXISTS, so the live one is untouched) and the functions
-- are replaced with versions that also understand swaps.
--
-- HOW A SWAP WORKS
--
-- An offer may now carry swap_player_id: a man from the BUYING club, offered
-- along with the money. `fee` becomes the BALANCE, and it may be negative --
-- if the man you are offering is worth more than the one you want, the other
-- club pays you the difference. Without a swap, fee behaves exactly as before
-- and must still be at least 1.
--
-- Two things fall out that make a swap simpler than a sale:
--
--   - neither squad changes size, so the 18-man floor cannot be crossed and
--     that check is skipped for swaps
--   - each club loses a man and gains one, so the incoming player TAKES THE
--     OUTGOING MAN'S PLACE in the side. A straight sale drops the newcomer
--     into the reserves, which would leave a hole in the eleven of whoever
--     sold a starter -- the exact fault that left Lusaka Warriors with ten men
--     this evening
--
-- Keepers are counted on both sides afterwards: give up your second keeper for
-- an outfielder and the deal is refused.
--
-- A computer club answers a swap the way it answers money, by the rule its own
-- route documents: yes above 110% of the man's worth, a counter above 80%,
-- otherwise no -- counting the offered player at his price plus the balance.
--
-- NOT TESTED ON A LOCAL POSTGRES. There is still no Postgres or Docker on this
-- machine, and this one is bigger than the others: it replaces three live
-- functions that move players and coins. Read it before running it.

-- ---------------------------------------------------------------- the table

create table if not exists public.offers (
  id           uuid primary key default gen_random_uuid(),
  player_id    uuid not null,
  from_club_id uuid not null,
  to_club_id   uuid not null,
  fee          integer not null,
  status       text not null default 'pending',
  counter_fee  integer,
  message      text,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null default (now() + interval '24 hours'),
  decided_at   timestamptz,
  rounds       integer not null default 0
);

-- The table above was created by hand when offers shipped and never had RLS
-- switched on; this recorded it without noticing. Migration 044 fixes that.
alter table public.offers enable row level security;

-- the man offered in exchange, from the buying club. Null for a cash deal.
alter table public.offers
  add column if not exists swap_player_id uuid references public.players(id) on delete cascade;

-- ------------------------------------------------- how a computer club judges

/**
 * A computer club's answer to a swap, by the same rule its route documents for
 * money: what is on the table is the offered man's price plus the balance.
 * Above 110% of the target's worth it says yes, above 80% it counters at 110%,
 * otherwise no.
 *
 * Its own function because two paths need it -- an offer arriving, and a buyer
 * raising his balance after a counter. decide_offer_ai is left exactly as it
 * is: it values cash only, which is all a cash offer has.
 */
create or replace function public.judge_swap_offer(p_offer uuid)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_o      offers%rowtype;
  v_p      players%rowtype;
  v_swap   players%rowtype;
  v_value  integer;
  v_worth  integer;
  v_want   integer;
begin
  select * into v_o from offers where id = p_offer for update;
  if not found then raise exception 'NO_OFFER'; end if;

  select * into v_p from players where id = v_o.player_id;
  select * into v_swap from players where id = v_o.swap_player_id;

  v_value := player_price(v_p.overall_rating, v_p.age);
  v_worth := player_price(v_swap.overall_rating, v_swap.age) + coalesce(v_o.fee, 0);
  v_want  := round(v_value * 1.1) - player_price(v_swap.overall_rating, v_swap.age);

  if v_worth >= round(v_value * 1.1) then
    update offers set message = 'Agreed. He is ours.' where id = p_offer;
    return complete_offer(p_offer);
  elsif v_worth >= round(v_value * 0.8) then
    update offers
       set status = 'countered', counter_fee = v_want,
           rounds = coalesce(v_o.rounds, 0) + 1, decided_at = now(),
           message = 'We like him, but the balance is light.'
     where id = p_offer;
    return jsonb_build_object('ok', true, 'id', p_offer, 'status', 'countered', 'counter', v_want);
  end if;

  update offers set status = 'rejected', decided_at = now(),
         message = 'Not for that. We will keep him.'
   where id = p_offer;
  return jsonb_build_object('ok', true, 'id', p_offer, 'status', 'rejected');
end;
$function$;

revoke all on function public.judge_swap_offer(uuid) from public, anon, authenticated;
grant execute on function public.judge_swap_offer(uuid) to service_role;

-- ---------------------------------------------------------------- make

drop function if exists public.make_offer(uuid, uuid, integer);

create or replace function public.make_offer(
  p_manager uuid,
  p_player  uuid,
  p_fee     integer,
  p_swap_player uuid default null
)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_buyer   clubs%rowtype;
  v_seller  clubs%rowtype;
  v_player  players%rowtype;
  v_swap    players%rowtype;
  v_coins   integer;
  v_value   integer;
  v_swapval integer;
  v_left    integer;
  v_keepers integer;
  v_id      uuid;
begin
  if not transfer_window_open() then raise exception 'WINDOW_SHUT'; end if;

  select * into v_buyer from clubs where claimed_by = p_manager;
  if not found then raise exception 'NO_CLUB'; end if;

  select * into v_player from players where id = p_player for update;
  if not found then raise exception 'NO_PLAYER'; end if;
  if v_player.club_id is null then raise exception 'NOT_AT_A_CLUB'; end if;
  if v_player.club_id = v_buyer.id then raise exception 'ALREADY_YOURS'; end if;
  if coalesce(v_player.no_fee, false) then raise exception 'FREE_AGENT'; end if;

  select * into v_seller from clubs where id = v_player.club_id;

  -- A cash offer must still be a real amount. With a man in the deal the
  -- balance may be nothing, or negative when he is worth more than the target.
  if p_swap_player is null then
    if p_fee is null or p_fee < 1 then raise exception 'BAD_FEE'; end if;
  elsif p_fee is null then
    raise exception 'BAD_FEE';
  end if;

  if p_swap_player is not null then
    select * into v_swap from players where id = p_swap_player for update;
    if not found then raise exception 'NO_SWAP_PLAYER'; end if;
    if v_swap.club_id is distinct from v_buyer.id then raise exception 'SWAP_NOT_YOURS'; end if;
    if v_swap.id = v_player.id then raise exception 'SAME_PLAYER'; end if;

    -- neither side may be left short of keepers once they have changed places
    if v_swap.position = 'GK' and v_player.position <> 'GK' then
      select count(1) into v_keepers from players
       where club_id = v_buyer.id and position = 'GK' and id <> v_swap.id;
      if v_keepers < 2 then raise exception 'KEEPERS_NEEDED'; end if;
    end if;
    if v_player.position = 'GK' and v_swap.position <> 'GK' then
      select count(1) into v_keepers from players
       where club_id = v_seller.id and position = 'GK' and id <> v_player.id;
      if v_keepers < 2 then raise exception 'KEEPERS_NEEDED'; end if;
    end if;
  end if;

  -- whoever ends up paying must have it
  if p_fee > 0 and v_buyer.claimed_by is not null then
    select coalesce(coins, 0) into v_coins from managers where id = p_manager;
    if v_coins < p_fee then raise exception 'NOT_ENOUGH_COINS'; end if;
  end if;
  if p_fee < 0 and v_seller.claimed_by is not null then
    select coalesce(coins, 0) into v_coins from managers where id = v_seller.claimed_by;
    if v_coins < -p_fee then raise exception 'THEY_CANNOT_AFFORD_IT'; end if;
  end if;

  if exists (
    select 1 from matches
     where status = 'live'
       and (home_club_id in (v_buyer.id, v_seller.id) or away_club_id in (v_buyer.id, v_seller.id))
  ) then
    raise exception 'MATCH_IN_PLAY';
  end if;

  -- a swap leaves both squads the same size, so the floor cannot be crossed
  if p_swap_player is null then
    select count(1) into v_left from players where club_id = v_seller.id;
    if v_left <= 18 then raise exception 'SQUAD_TOO_SMALL'; end if;

    select count(1) into v_keepers from players
     where club_id = v_seller.id and position = 'GK' and id <> p_player;
    if v_player.position = 'GK' and v_keepers < 2 then raise exception 'KEEPERS_NEEDED'; end if;
  end if;

  if exists (
    select 1 from offers
     where player_id = p_player and from_club_id = v_buyer.id
       and status in ('pending', 'countered') and expires_at > now()
  ) then
    raise exception 'ALREADY_OFFERED';
  end if;

  v_value := player_price(v_player.overall_rating, v_player.age);

  insert into offers (player_id, from_club_id, to_club_id, fee, swap_player_id)
  values (p_player, v_buyer.id, v_seller.id, p_fee, p_swap_player)
  returning id into v_id;

  if v_seller.claimed_by is null then
    if p_swap_player is null then
      return decide_offer_ai(v_id);
    end if;

    return judge_swap_offer(v_id);
  end if;

  return jsonb_build_object('ok', true, 'id', v_id, 'status', 'pending',
                            'value', v_value, 'seller', v_seller.name);
end;
$function$;

-- ---------------------------------------------------------------- complete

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
$function$;

revoke all on function public.make_offer(uuid, uuid, integer, uuid) from public, anon, authenticated;
grant execute on function public.make_offer(uuid, uuid, integer, uuid) to service_role;
revoke all on function public.complete_offer(uuid) from public, anon, authenticated;
grant execute on function public.complete_offer(uuid) to service_role;

-- ---------------------------------------------------------------- respond

/**
 * Unchanged except where a swap makes a balance of nothing -- or less than
 * nothing -- a sensible thing to name. A cash offer must still be at least 1;
 * with a man in the deal, zero and negative are both real answers, and a
 * computer club raised against uses judge_swap_offer rather than
 * decide_offer_ai, which can only see money.
 */
create or replace function public.respond_offer(
  p_manager uuid,
  p_offer   uuid,
  p_action  text,
  p_counter integer
)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_o      offers%rowtype;
  v_club   clubs%rowtype;
  v_p      players%rowtype;
  v_value  integer;
  v_swapped boolean;
begin
  if not transfer_window_open() then raise exception 'WINDOW_SHUT'; end if;

  select * into v_o from offers where id = p_offer for update;
  if not found then raise exception 'NO_OFFER'; end if;
  if v_o.expires_at <= now() then raise exception 'OFFER_EXPIRED'; end if;

  v_swapped := v_o.swap_player_id is not null;

  select * into v_club from clubs where claimed_by = p_manager;
  if not found then raise exception 'NO_CLUB'; end if;

  if p_action in ('accept', 'reject', 'counter') then
    if v_o.to_club_id <> v_club.id then raise exception 'NOT_YOUR_OFFER'; end if;
    if v_o.status <> 'pending' then raise exception 'ALREADY_DECIDED'; end if;
  elsif p_action in ('pay', 'withdraw', 'raise') then
    if v_o.from_club_id <> v_club.id then raise exception 'NOT_YOUR_OFFER'; end if;
  else
    raise exception 'BAD_ACTION';
  end if;

  if p_action = 'reject' then
    update offers set status = 'rejected', decided_at = now() where id = p_offer;
    return jsonb_build_object('ok', true, 'status', 'rejected');
  end if;

  if p_action = 'withdraw' then
    update offers set status = 'withdrawn', decided_at = now() where id = p_offer;
    return jsonb_build_object('ok', true, 'status', 'withdrawn');
  end if;

  if p_action = 'counter' then
    if p_counter is null then raise exception 'BAD_FEE'; end if;
    if not v_swapped and p_counter < 1 then raise exception 'BAD_FEE'; end if;
    if v_o.rounds >= 3 then raise exception 'HAGGLED_OUT'; end if;

    update offers
       set status = 'countered', counter_fee = p_counter,
           rounds = v_o.rounds + 1, decided_at = now()
     where id = p_offer;

    if (select claimed_by from clubs where id = v_o.from_club_id) is null then
      select * into v_p from players where id = v_o.player_id;
      v_value := player_price(v_p.overall_rating, v_p.age);

      if p_counter <= round(v_value * 1.25) then
        update offers set message = 'Agreed. He is ours.' where id = p_offer;
        perform complete_offer(p_offer);
        return jsonb_build_object('ok', true, 'status', 'accepted', 'fee', p_counter);
      end if;

      update offers set status = 'rejected', decided_at = now(),
             message = 'Too rich for us. We will look elsewhere.'
       where id = p_offer;
      return jsonb_build_object('ok', true, 'status', 'rejected');
    end if;

    return jsonb_build_object('ok', true, 'status', 'countered', 'counter', p_counter,
                              'rounds', v_o.rounds + 1);
  end if;

  if p_action = 'raise' then
    if v_o.status <> 'countered' then raise exception 'NOT_COUNTERED'; end if;
    if p_counter is null then raise exception 'BAD_FEE'; end if;
    if not v_swapped and p_counter < 1 then raise exception 'BAD_FEE'; end if;
    if v_o.rounds >= 3 then raise exception 'HAGGLED_OUT'; end if;

    update offers
       set fee = p_counter, counter_fee = null, status = 'pending',
           rounds = v_o.rounds + 1, decided_at = null, message = null
     where id = p_offer;

    if (select claimed_by from clubs where id = v_o.to_club_id) is null then
      if v_swapped then return judge_swap_offer(p_offer); end if;
      return decide_offer_ai(p_offer);
    end if;

    return jsonb_build_object('ok', true, 'status', 'pending', 'fee', p_counter,
                              'rounds', v_o.rounds + 1);
  end if;

  if p_action = 'pay' then
    if v_o.status <> 'countered' then raise exception 'NOT_COUNTERED'; end if;
    return complete_offer(p_offer);
  end if;

  return complete_offer(p_offer);
end;
$function$;

revoke all on function public.respond_offer(uuid, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.respond_offer(uuid, uuid, text, integer) to service_role;
