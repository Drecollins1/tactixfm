-- 030_match_orders.sql
--
-- WHERE A MAN PLAYS AND WHAT HE IS TOLD, DURING A MATCH (chat 41).
--
-- Ola, seeing slots and instructions on the squad page: "I expect that this
-- function would work during the match too." It does now, by the same rule as
-- a shape or tactic changed during play: for THIS MATCH ONLY.
--
-- matches.home_orders / away_orders: { playerId: { plays, push } }, laid over
-- each player's standing settings from the squad page. Empty means nothing
-- has been changed during the match.
--
-- The 028 trigger is extended so a match can never be created with orders in
-- it, whatever any writer does.

alter table matches add column if not exists home_orders jsonb not null default '{}'::jsonb;
alter table matches add column if not exists away_orders jsonb not null default '{}'::jsonb;

create or replace function public.matches_start_with_no_override()
returns trigger language plpgsql set search_path to 'public' as $$
begin
  new.home_formation := null;
  new.away_formation := null;
  new.home_tactic    := null;
  new.away_tactic    := null;
  new.home_orders    := '{}'::jsonb;
  new.away_orders    := '{}'::jsonb;
  return new;
end;
$$;
