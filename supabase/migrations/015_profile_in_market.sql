-- 015_profile_in_market.sql
--
-- Club Empire: the profile reaches the market and the squad screens (chat 40).
-- Run in the Supabase SQL Editor on 14 September 2026.
-- This file is a RECORD of what is in the database.
--
-- Both functions are DROPPED first. Postgres refuses to change what columns a
-- function returns with create or replace, which bit us on market_pool in
-- chat 39.
--
-- Tested on a local Postgres first: both rebuild, return the profile, survive
-- a second run, and stay service_role only.

drop function if exists public.market_pool(text);
drop function if exists public.squad_values(uuid);

create function public.market_pool(p_tier text)
returns table(id uuid, name text, age integer, "position" text, overall_rating integer,
              potential_rating integer, price integer, is_star boolean, profile text)
language sql stable set search_path to 'public' as $function$
  select p.id, p.name, p.age, p.position, p.overall_rating, p.potential_rating,
         player_price(p.overall_rating), p.is_star, p.profile
    from players p
   where p.club_id is null and p.market_tier = p_tier
   order by p.is_star desc, p.overall_rating desc, p.name
$function$;

create function public.squad_values(p_club uuid)
returns table(id uuid, name text, age integer, "position" text, overall_rating integer,
              potential_rating integer, squad_role text, value integer, profile text)
language sql stable set search_path to 'public' as $function$
  select p.id, p.name, p.age, p.position, p.overall_rating, p.potential_rating,
         p.squad_role, sell_value(p.overall_rating), p.profile
    from players p
   where p.club_id = p_club
   order by p.overall_rating desc, p.name
$function$;

revoke all on function public.market_pool(text) from public, anon, authenticated;
revoke all on function public.squad_values(uuid) from public, anon, authenticated;
grant execute on function public.market_pool(text) to service_role;
grant execute on function public.squad_values(uuid) to service_role;
