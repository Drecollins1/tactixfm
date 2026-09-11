-- 007_transfer_market.sql
--
-- Club Empire: coins-only transfer market (no real money).
-- Run in the Supabase SQL Editor on 11 September 2026 (chat 39).
-- This file is a RECORD of what is in the database. Running it again is safe,
-- but nothing runs it automatically.
--
-- Used by: app/api/market/route.ts
--
-- Rules (decided by Ola, chat 39):
--   - Free agents are players with no club (club_id null), tagged with the
--     tier market they sit in (market_tier). The app tops each pool up to 30.
--     Sold players go back into the seller's tier pool.
--   - player_price(rating): 50=10,000 60=30,000 70=80,000 80=200,000
--     90=500,000, smooth in between, nearest 500. sell_value = 70% of price.
--     The database is the only place prices are calculated.
--   - Squad between 18 and 28, at least 2 goalkeepers, Starting XI players
--     cannot be sold.
--   - Window by Lagos day: open Monday-Friday, locked Saturday-Sunday.
--   - buy_player / sell_player lock the club and the player, so two managers
--     cannot buy the same player and coins cannot go negative. Each is one
--     all-or-nothing step. Every trade is written to market_log (private).
--
-- All functions locked so only the server (service_role) can run them.
--
-- Tested before running (local Postgres): prices at every anchor point;
-- wrong expected price refused; not enough coins refused; a player already
-- sold refused; another tier's player refused; selling a Starting XI player,
-- the 2nd-last keeper, or going below 18 refused; coins and market_log
-- correct after a buy and two sales; anon refused.

-- Free agents: players with no club, sitting in one tier's market.
alter table public.players add column if not exists market_tier text;
create index if not exists players_market_tier_idx
  on public.players (market_tier) where club_id is null;

-- A private record of every purchase and sale.
create table if not exists public.market_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  manager_id uuid not null,
  club_id uuid,
  player_id uuid,
  player_name text not null,
  rating integer not null,
  action text not null check (action in ('buy', 'sell')),
  coins integer not null
);
alter table public.market_log enable row level security;

-- Price by rating: 50=10,000  60=30,000  70=80,000  80=200,000  90=500,000,
-- smooth in between, rounded to the nearest 500.
create or replace function public.player_price(p_rating integer)
returns integer
language sql
immutable
as $$
  select greatest(500, (round(
    case
      when p_rating < 60 then 10000 * power(3.0, (p_rating - 50) / 10.0)
      when p_rating < 70 then 30000 * power(80000 / 30000.0, (p_rating - 60) / 10.0)
      when p_rating < 80 then 80000 * power(2.5, (p_rating - 70) / 10.0)
      else 200000 * power(2.5, (p_rating - 80) / 10.0)
    end / 500.0) * 500)::integer)
$$;

-- What a club gets for selling: 70% of the price, to the nearest 500.
create or replace function public.sell_value(p_rating integer)
returns integer
language sql
immutable
as $$
  select greatest(500, (round(public.player_price(p_rating) * 0.7 / 500.0) * 500)::integer)
$$;

-- Transfer windows by day in Lagos: open Monday to Friday, locked Sat and Sun.
create or replace function public.transfer_window_open()
returns boolean
language sql
stable
as $$
  select extract(isodow from (now() at time zone 'Africa/Lagos')) between 1 and 5
$$;

create or replace function public.buy_player(p_manager uuid, p_player uuid, p_expected integer)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_club    clubs%rowtype;
  v_player  players%rowtype;
  v_price   integer;
  v_size    integer;
  v_coins   integer;
begin
  if not transfer_window_open() then raise exception 'WINDOW_CLOSED'; end if;

  -- lock the buyer's club: one purchase or sale at a time per club
  select * into v_club from clubs where claimed_by = p_manager for update;
  if not found then raise exception 'NO_CLUB'; end if;
  if v_club.squad_selected_at is null then raise exception 'SQUAD_NOT_PICKED'; end if;

  -- lock the player: two buyers cannot both get him
  select * into v_player from players
   where id = p_player and club_id is null and market_tier = v_club.league_tier
   for update;
  if not found then raise exception 'NOT_AVAILABLE'; end if;

  select count(*) into v_size from players where club_id = v_club.id;
  if v_size >= 28 then raise exception 'SQUAD_FULL'; end if;

  v_price := player_price(v_player.overall_rating);
  if v_price <> p_expected then raise exception 'PRICE_CHANGED'; end if;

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
$$;

create or replace function public.sell_player(p_manager uuid, p_player uuid, p_expected integer)
returns jsonb
language plpgsql
set search_path = public
as $$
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

  v_value := sell_value(v_player.overall_rating);
  if v_value <> p_expected then raise exception 'PRICE_CHANGED'; end if;

  update managers set coins = coalesce(coins, 0) + v_value
   where id = p_manager
  returning coins into v_coins;

  update players
     set club_id = null, market_tier = v_club.league_tier, squad_role = 'Reserve'
   where id = v_player.id;

  insert into market_log (manager_id, club_id, player_id, player_name, rating, action, coins)
  values (p_manager, v_club.id, v_player.id, v_player.name, v_player.overall_rating, 'sell', v_value);

  return jsonb_build_object('value', v_value, 'coins', v_coins, 'player', v_player.name);
end;
$$;

-- The market for one tier, priced by the database (the single source of prices).
create or replace function public.market_pool(p_tier text)
returns table (id uuid, name text, age integer, "position" text,
               overall_rating integer, potential_rating integer, price integer)
language sql
stable
set search_path = public
as $$
  select p.id, p.name, p.age, p.position, p.overall_rating, p.potential_rating,
         player_price(p.overall_rating)
    from players p
   where p.club_id is null and p.market_tier = p_tier
   order by p.overall_rating desc, p.name
$$;

-- A club's own players with what each would sell for.
create or replace function public.squad_values(p_club uuid)
returns table (id uuid, name text, age integer, "position" text,
               overall_rating integer, potential_rating integer,
               squad_role text, value integer)
language sql
stable
set search_path = public
as $$
  select p.id, p.name, p.age, p.position, p.overall_rating, p.potential_rating,
         p.squad_role, sell_value(p.overall_rating)
    from players p
   where p.club_id = p_club
   order by p.overall_rating desc, p.name
$$;

revoke all on function public.buy_player(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.sell_player(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.market_pool(text) from public, anon, authenticated;
revoke all on function public.squad_values(uuid) from public, anon, authenticated;
grant execute on function public.buy_player(uuid, uuid, integer) to service_role;
grant execute on function public.sell_player(uuid, uuid, integer) to service_role;
grant execute on function public.market_pool(text) to service_role;
grant execute on function public.squad_values(uuid) to service_role;
