-- 012_stars_and_offers.sql
--
-- Club Empire: stars in the transfer market, signed by negotiation.
-- Run in the Supabase SQL Editor on 14 September 2026 (chat 39).
-- This file is a RECORD of what is in the database.
--
-- Why (decided by Ola): every Bronze player was 50-65, so no amount of saving
-- bought anything special and coins had nowhere to go. A star is rated a band
-- above his tier -- a Bronze star is 66-73 -- so a 4-3-3 with one 73-rated
-- striker can trouble a well-organised 3-5-2 of 58s. Squad building now
-- competes with management, which is the tension a manager game wants.
--
-- A star is NOT simply bought. He has a hidden asking price, 90-130% of the
-- guide shown, and the manager makes an offer:
--   - at or above it, he signs at the offered price
--   - below it, he stays on the market and the manager is told how close he
--     was ("so close", "not far off", "well short")
-- The risk is the point: bid low and save coins, or bid low and lose him to
-- another manager. When a star is signed another appears, so there is always
-- something to chase. Ordinary players are still bought at the price shown --
-- haggling over a 55-rated squad filler would be tedious.
--
-- Stars never appear in a generated squad. The only way into a club is
-- through the market, which means a human paid for him.
--
-- Used by: app/api/market/route.ts, lib/playerGenerator.ts (generateStar).
--
-- Tested before running (local Postgres): a low offer is turned down "well
-- short", a near miss "so close", meeting the price signs him at the OFFERED
-- amount (120,000, not the 105,500 guide), a second offer finds him gone,
-- the guide is shown but the asking price never leaves the database, stars
-- sort to the top of the market, and anon is refused.

-- Stars: a few players a band above their tier, in the market only.
-- A manager makes an OFFER rather than paying the list price: the asking
-- price is hidden, somewhere between 90% and 130% of the guide, so the
-- decision is bid high and be sure, or bid low and risk losing him.
alter table public.players add column if not exists is_star boolean not null default false;
alter table public.players add column if not exists asking_price integer;

create index if not exists players_star_idx
  on public.players (market_tier) where club_id is null and is_star;

-- Offer for a star. All-or-nothing: he is locked while the offer is judged,
-- so two managers cannot both sign him.
create or replace function public.offer_for_star(
  p_manager uuid, p_player uuid, p_offer integer)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_club   clubs%rowtype;
  v_player players%rowtype;
  v_size   integer;
  v_coins  integer;
  v_guide  integer;
  v_gap    numeric;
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

  select count(*) into v_size from players where club_id = v_club.id;
  if v_size >= 28 then raise exception 'SQUAD_FULL'; end if;

  select coins into v_coins from managers where id = p_manager for update;
  if coalesce(v_coins, 0) < p_offer then raise exception 'NOT_ENOUGH_COINS'; end if;

  v_guide := player_price(v_player.overall_rating);

  -- too low: he stays on the market, and the manager is told how close he was
  if p_offer < coalesce(v_player.asking_price, v_guide) then
    v_gap := p_offer::numeric / coalesce(v_player.asking_price, v_guide);
    return jsonb_build_object(
      'signed', false,
      'hint', case when v_gap >= 0.93 then 'so close'
                   when v_gap >= 0.80 then 'not far off'
                   else 'well short' end,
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

  insert into market_log (manager_id, club_id, player_id, player_name, rating, action, coins)
  values (p_manager, v_club.id, v_player.id, v_player.name,
          v_player.overall_rating, 'buy', p_offer);

  return jsonb_build_object('signed', true, 'paid', p_offer, 'coins', v_coins,
                            'player', v_player.name, 'guide', v_guide);
end;
$$;

-- The market for one tier: stars show their GUIDE price, never the asking price.
-- (Dropped first: it now returns an extra column, and Postgres will not change
-- the shape of an existing function in place.)
drop function if exists public.market_pool(text);

create or replace function public.market_pool(p_tier text)
returns table (id uuid, name text, age integer, "position" text,
               overall_rating integer, potential_rating integer,
               price integer, is_star boolean)
language sql
stable
set search_path = public
as $$
  select p.id, p.name, p.age, p.position, p.overall_rating, p.potential_rating,
         player_price(p.overall_rating), p.is_star
    from players p
   where p.club_id is null and p.market_tier = p_tier
   order by p.is_star desc, p.overall_rating desc, p.name
$$;

revoke all on function public.offer_for_star(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.offer_for_star(uuid, uuid, integer) to service_role;
revoke all on function public.market_pool(text) from public, anon, authenticated;
grant execute on function public.market_pool(text) to service_role;
