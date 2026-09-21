-- 032_prices_by_age.sql
--
-- PRICES BY AGE, AND FREE VETERANS (chat 41).
--
-- A 35-year-old cost what a 22-year-old of the same rating cost. Now every
-- price -- buying, selling, a star's guide and asking price, a squad's values
-- -- goes through age_factor(): 1.15 up to 21 (room to grow), 1.00 to 29,
-- then 10 per cent less a year to 0.40 at 35 and over. A 65-rated player:
-- 56,500 at 20, 49,000 at 26 (as before), 39,000 at 31, 29,500 at 33.
--
-- players.no_fee marks a player who costs nothing to sign and so sells for
-- nothing, wherever he goes -- otherwise free players are a money tap.
-- Three free veterans per tier, listed once a season (veteran_listings), and
-- one free signing per manager per season (free_signings), both Ola's rules:
-- "otherwise a manager online can sign all 5 veterans."
--
-- Tested on a real Postgres: a free veteran signed for 0, valued at 0, sold
-- for 0, back on the market still free, coins untouched; a second free
-- signing in the same season refused with ONE_FREE_A_SEASON.

alter table players add column if not exists no_fee boolean not null default false;

create or replace function public.age_factor(p_age integer)
returns numeric language sql immutable as $$
  select case
    when p_age is null then 1.0
    when p_age <= 21 then 1.15
    when p_age <= 29 then 1.0
    when p_age >= 35 then 0.4
    else 1.0 - (p_age - 29) * 0.1
  end
$$;

create or replace function public.player_price(p_rating integer, p_age integer)
returns integer language sql immutable as $$
  select greatest(500, (round(public.player_price(p_rating) * public.age_factor(p_age) / 500.0) * 500)::integer)
$$;

create or replace function public.sell_value(p_rating integer, p_age integer)
returns integer language sql immutable as $$
  select greatest(500, (round(public.player_price(p_rating, p_age) * 0.7 / 500.0) * 500)::integer)
$$;

create or replace function public.market_pool(p_tier text)
 returns table(id uuid, name text, age integer, "position" text, overall_rating integer, potential_rating integer, price integer, is_star boolean, profile text)
 language sql stable set search_path to 'public' as $function$
  select p.id, p.name, p.age, p.position, p.overall_rating, p.potential_rating,
         case when p.no_fee then 0 else player_price(p.overall_rating, p.age) end,
         p.is_star, p.profile
    from players p
   where p.club_id is null and p.market_tier = p_tier
   order by p.is_star desc, p.no_fee desc, p.overall_rating desc, p.name
$function$;

create or replace function public.squad_values(p_club uuid)
 returns table(id uuid, name text, age integer, "position" text, overall_rating integer, potential_rating integer, squad_role text, value integer, profile text)
 language sql stable set search_path to 'public' as $function$
  select p.id, p.name, p.age, p.position, p.overall_rating, p.potential_rating,
         p.squad_role,
         case when p.no_fee then 0 else sell_value(p.overall_rating, p.age) end,
         p.profile
    from players p
   where p.club_id = p_club
   order by p.overall_rating desc, p.name
$function$;
create table if not exists free_signings (
  manager_id uuid not null,
  season_id uuid not null,
  player_id uuid not null,
  signed_at timestamptz not null default now(),
  primary key (manager_id, season_id)
);
alter table free_signings enable row level security;

create table if not exists veteran_listings (
  season_id uuid not null,
  tier text not null,
  listed_at timestamptz not null default now(),
  primary key (season_id, tier)
);
alter table veteran_listings enable row level security;

create or replace function public.buy_player(p_manager uuid, p_player uuid, p_expected integer)
 returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_club    clubs%rowtype;
  v_player  players%rowtype;
  v_price   integer;
  v_size    integer;
  v_coins   integer;
begin
  if not transfer_window_open() then raise exception 'WINDOW_CLOSED'; end if;

  select * into v_club from clubs where claimed_by = p_manager for update;
  if not found then raise exception 'NO_CLUB'; end if;
  if v_club.squad_selected_at is null then raise exception 'SQUAD_NOT_PICKED'; end if;

  select * into v_player from players
   where id = p_player and club_id is null and market_tier = v_club.league_tier
   for update;
  if not found then raise exception 'NOT_AVAILABLE'; end if;

  select count(*) into v_size from players where club_id = v_club.id;
  if v_size >= 28 then raise exception 'SQUAD_FULL'; end if;

  v_price := case when v_player.no_fee then 0
                  else player_price(v_player.overall_rating, v_player.age) end;
  if v_price <> p_expected then raise exception 'PRICE_CHANGED'; end if;

  if v_player.no_fee then
    begin
      insert into free_signings (manager_id, season_id, player_id)
      values (p_manager, (select id from seasons where is_active limit 1), v_player.id);
    exception when unique_violation then
      raise exception 'ONE_FREE_A_SEASON';
    end;
  end if;

  update managers set coins = coins - v_price
   where id = p_manager and coins >= v_price
  returning coins into v_coins;
  if not found then raise exception 'NOT_ENOUGH_COINS'; end if;

  update players
     set club_id = v_club.id, market_tier = null, squad_role = 'Reserve'
   where id = v_player.id;

  insert into market_log (manager_id, club_id, player_id, player_name, rating, action, coins)
  values (p_manager, v_club.id, v_player.id, v_player.name, v_player.overall_rating, 'buy', v_price);

  return jsonb_build_object('price', v_price, 'coins', v_coins, 'player', v_player.name);
end;
$function$;

create or replace function public.sell_player(p_manager uuid, p_player uuid, p_expected integer)
 returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_club    clubs%rowtype;
  v_player  players%rowtype;
  v_value   integer;
  v_size    integer;
  v_keepers integer;
  v_coins   integer;
begin
  if not transfer_window_open() then raise exception 'WINDOW_CLOSED'; end if;

  select * into v_club from clubs where claimed_by = p_manager for update;
  if not found then raise exception 'NO_CLUB'; end if;

  select * into v_player from players
   where id = p_player and club_id = v_club.id
   for update;
  if not found then raise exception 'NOT_YOURS'; end if;

  if v_player.squad_role = 'Starting XI' then raise exception 'IN_XI'; end if;

  select count(*), count(*) filter (where position = 'GK')
    into v_size, v_keepers
    from players where club_id = v_club.id;
  if v_size <= 18 then raise exception 'SQUAD_TOO_SMALL'; end if;
  if v_player.position = 'GK' and v_keepers <= 2 then raise exception 'NEED_TWO_KEEPERS'; end if;

  v_value := case when v_player.no_fee then 0
                  else sell_value(v_player.overall_rating, v_player.age) end;
  if v_value <> p_expected then raise exception 'PRICE_CHANGED'; end if;

  update managers set coins = coalesce(coins, 0) + v_value
   where id = p_manager
  returning coins into v_coins;

  update players
     set club_id = null, market_tier = v_club.league_tier, squad_role = 'Reserve',
         plays = null, push = 0
   where id = v_player.id;

  insert into market_log (manager_id, club_id, player_id, player_name, rating, action, coins)
  values (p_manager, v_club.id, v_player.id, v_player.name, v_player.overall_rating, 'sell', v_value);

  return jsonb_build_object('value', v_value, 'coins', v_coins, 'player', v_player.name);
end;
$function$;
create or replace function public.offer_for_star(p_manager uuid, p_player uuid, p_offer integer)
 returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_club   clubs%rowtype;
  v_player players%rowtype;
  v_size   integer;
  v_coins  integer;
  v_guide  integer;
  v_gap    numeric;
  v_today  date := (now() at time zone 'Africa/Lagos')::date;
  v_made   integer;
begin
  if not transfer_window_open() then raise exception 'WINDOW_CLOSED'; end if;
  if p_offer is null or p_offer <= 0 then raise exception 'BAD_OFFER'; end if;

  select * into v_club from clubs where claimed_by = p_manager for update;
  if v_club is null then raise exception 'NO_CLUB'; end if;
  if v_club.squad_selected_at is null then raise exception 'SQUAD_NOT_PICKED'; end if;

  select * into v_player from players
   where id = p_player and club_id is null and is_star
     and market_tier = v_club.league_tier
   for update;
  if not found then raise exception 'NOT_AVAILABLE'; end if;

  select count(*) into v_made from star_offers
   where manager_id = p_manager and player_id = p_player and made_on = v_today;
  if v_made >= 3 then raise exception 'NO_OFFERS_LEFT'; end if;

  select count(*) into v_size from players where club_id = v_club.id;
  if v_size >= 28 then raise exception 'SQUAD_FULL'; end if;

  select coins into v_coins from managers where id = p_manager for update;
  if coalesce(v_coins, 0) < p_offer then raise exception 'NOT_ENOUGH_COINS'; end if;

  v_guide := player_price(v_player.overall_rating, v_player.age);

  if p_offer < coalesce(v_player.asking_price, v_guide) then
    insert into star_offers (manager_id, player_id, offered, accepted)
    values (p_manager, p_player, p_offer, false);

    v_gap := p_offer::numeric / coalesce(v_player.asking_price, v_guide);
    return jsonb_build_object(
      'signed', false,
      'hint', case when v_gap >= 0.93 then 'so close'
                   when v_gap >= 0.80 then 'not far off'
                   else 'well short' end,
      'left', 3 - (v_made + 1),
      'guide', v_guide);
  end if;

  update managers set coins = coins - p_offer
   where id = p_manager and coins >= p_offer
  returning coins into v_coins;
  if not found then raise exception 'NOT_ENOUGH_COINS'; end if;

  update players
     set club_id = v_club.id, market_tier = null, squad_role = 'Reserve',
         is_star = false, asking_price = null
   where id = v_player.id;

  insert into star_offers (manager_id, player_id, offered, accepted)
  values (p_manager, p_player, p_offer, true);

  insert into market_log (manager_id, club_id, player_id, player_name, rating, action, coins)
  values (p_manager, v_club.id, v_player.id, v_player.name,
          v_player.overall_rating, 'buy', p_offer);

  return jsonb_build_object('signed', true, 'paid', p_offer, 'coins', v_coins,
                            'player', v_player.name, 'guide', v_guide);
end;
$function$;

update players
   set asking_price = round(player_price(overall_rating, age) * (0.95 + random() * 0.15) / 500) * 500
 where club_id is null and is_star and asking_price is not null;
