-- 013_offer_limit.sql
--
-- Club Empire: three offers per star per day.
-- Run in the Supabase SQL Editor on 14 September 2026 (chat 39).
-- This file is a RECORD of what is in the database.
--
-- Why (decided by Ola): a rejection cost nothing, so a manager could climb a
-- thousand coins at a time until a star said yes. That is a slow puzzle, not
-- a decision. Three offers a day, per manager per star, means each bid has to
-- be a judgement. The count resets at midnight Lagos time.
--
-- Also replaces offer_for_star to record every offer and return how many are
-- left, and adds offers_left() so the market page can show it.
--
-- The asking range moved to 85-120% of the price shown (it was 90-130%, which
-- put every star above the figure and made it a floor rather than a guide).
-- That lives in app/api/market/route.ts, not here.
--
-- Tested before running (local Postgres): three offers with the count shown
-- each time, a fourth refused, a different star unaffected, and the hints
-- escalating correctly (well short, not far off, so close).

-- Three offers per star per day. Without a limit a manager could climb a
-- thousand coins at a time until a star accepted, which is a slow puzzle
-- rather than a decision. (chat 39)
create table if not exists public.star_offers (
  id uuid primary key default gen_random_uuid(),
  manager_id uuid not null,
  player_id uuid not null,
  offered integer not null,
  accepted boolean not null,
  made_on date not null default (now() at time zone 'Africa/Lagos')::date,
  created_at timestamptz not null default now()
);
alter table public.star_offers enable row level security;

create index if not exists star_offers_today_idx
  on public.star_offers (manager_id, player_id, made_on);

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

  -- three a day, per manager, per player
  select count(*) into v_made from star_offers
   where manager_id = p_manager and player_id = p_player and made_on = v_today;
  if v_made >= 3 then raise exception 'NO_OFFERS_LEFT'; end if;

  select count(*) into v_size from players where club_id = v_club.id;
  if v_size >= 28 then raise exception 'SQUAD_FULL'; end if;

  select coins into v_coins from managers where id = p_manager for update;
  if coalesce(v_coins, 0) < p_offer then raise exception 'NOT_ENOUGH_COINS'; end if;

  v_guide := player_price(v_player.overall_rating);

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
$$;

-- how many offers a manager has left today, for each star
create or replace function public.offers_left(p_manager uuid)
returns table (player_id uuid, made integer)
language sql
stable
set search_path = public
as $$
  select o.player_id, count(*)::integer
    from star_offers o
   where o.manager_id = p_manager
     and o.made_on = (now() at time zone 'Africa/Lagos')::date
   group by o.player_id
$$;

revoke all on function public.offer_for_star(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.offers_left(uuid) from public, anon, authenticated;
grant execute on function public.offer_for_star(uuid, uuid, integer) to service_role;
grant execute on function public.offers_left(uuid) to service_role;
