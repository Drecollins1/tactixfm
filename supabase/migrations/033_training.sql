-- 033_training.sql
--
-- THE TRAINING HUB (chat 41, from Dare: "training hub, for developing players").
--
-- clubs.training_facilities_level had existed since the first league was made
-- and was never read. Now it decides how many players a manager may put on
-- TRAINING FOCUS: one at level 1, up to five at level 5 (20,000 / 50,000 /
-- 100,000 / 180,000 coins for levels 2 to 5).
--
-- At the rollover a focused player aged up to 23 gains 1-2 more, even from the
-- bench; 24-29 one more; 30 and over declines a point less. Never past his
-- potential -- money buys a faster road to a player's limit, not a higher one.
--
-- upgrade_training() moves coins and level together; set_training_focus()
-- locks the club, so two taps can never put more players on focus than the hub
-- allows. sell_player() clears focus so a sold player cannot carry it to a new
-- club. Tested on a real Postgres before it was run.

alter table players add column if not exists training_focus boolean not null default false;
alter table clubs add column if not exists training_facilities_level integer not null default 1;

create or replace function public.training_cost(p_level integer)
returns integer language sql immutable as $$
  select case p_level when 2 then 20000 when 3 then 50000 when 4 then 100000 when 5 then 180000 else null end
$$;

create or replace function public.upgrade_training(p_manager uuid)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_club  clubs%rowtype;
  v_next  integer;
  v_cost  integer;
  v_coins integer;
begin
  select * into v_club from clubs where claimed_by = p_manager for update;
  if not found then raise exception 'NO_CLUB'; end if;

  v_next := coalesce(v_club.training_facilities_level, 1) + 1;
  v_cost := training_cost(v_next);
  if v_cost is null then raise exception 'CAPPED'; end if;

  update managers set coins = coins - v_cost
   where id = p_manager and coins >= v_cost
  returning coins into v_coins;
  if v_coins is null then raise exception 'NOT_ENOUGH'; end if;

  update clubs set training_facilities_level = v_next
   where id = v_club.id and coalesce(training_facilities_level, 1) = v_next - 1;
  if not found then raise exception 'RACED'; end if;

  return jsonb_build_object('ok', true, 'level', v_next, 'paid', v_cost, 'coins', v_coins);
end;
$function$;

create or replace function public.set_training_focus(p_manager uuid, p_player uuid, p_on boolean)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_club  clubs%rowtype;
  v_used  integer;
  v_level integer;
begin
  select * into v_club from clubs where claimed_by = p_manager for update;
  if not found then raise exception 'NO_CLUB'; end if;

  perform 1 from players where id = p_player and club_id = v_club.id;
  if not found then raise exception 'NOT_YOURS'; end if;

  v_level := coalesce(v_club.training_facilities_level, 1);
  if p_on then
    select count(*) into v_used from players
     where club_id = v_club.id and training_focus and id <> p_player;
    if v_used >= v_level then raise exception 'FOCUS_FULL'; end if;
  end if;

  update players set training_focus = p_on where id = p_player;

  select count(*) into v_used from players where club_id = v_club.id and training_focus;
  return jsonb_build_object('ok', true, 'focus', p_on, 'used', v_used, 'slots', v_level);
end;
$function$;

do $$
declare v text; n int;
begin
  select pg_get_functiondef('public.sell_player'::regproc) into v;
  if position('training_focus = false' in v) > 0 then return; end if;
  n := (length(v) - length(replace(v, 'plays = null, push = 0', ''))) / length('plays = null, push = 0');
  if n <> 1 then raise exception 'expected the line once in sell_player, found %', n; end if;
  v := replace(v, 'plays = null, push = 0', 'plays = null, push = 0, training_focus = false');
  execute v;
end $$;
