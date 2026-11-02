-- Tactix FM — substitutions that wait for the whistle, not for a pause
--
-- APPLIED TO PRODUCTION 2 November 2026, on Ola's word, with no match live and
-- the next kick-off eleven hours off. Project wsqkmdopnqsipteswngx; verified
-- two columns and two functions in place. It was run against rollover-bench
-- (zmbyehqbmvbooxrhxhkw) first. The rollback is at the foot of this file.
--
-- WHY IT EXISTS. A manager could already PLAN substitutions at any moment --
-- lib/subQueue has done that since chat 81 -- but making them still cost a
-- pause, because make_sub refuses unless paused_until is in the future:
--
--     if v_m.paused_until is null or v_m.paused_until <= now() then
--       raise exception 'NOT_PAUSED';
--
-- and pause_now charges one of the three the moment a pause STARTS. Thirty
-- seconds later the window is gone whether or not a substitution landed.
-- Ola, chat 92, having lost one that way: "Execute automatically at the next
-- genuine eligible ball-out event, exactly once, without requiring a manual
-- pause."
--
-- WHAT CHANGES. Nothing about pauses. make_sub is untouched, pause_now is
-- untouched, and the three windows still belong to the manager who wants to
-- stop play and think. This adds a second road to the same place: a queue
-- that lives on the match row, and a function that empties it at a stoppage
-- the engine has actually written, spending no window at all.
--
-- The queue is on the MATCH, not the club, so it dies with the match like
-- every other in-play decision -- and so it survives a refresh, a new phone
-- and a reconnection, which a plan living in the page never did.

-- ---------------------------------------------------------------- the queue

alter table public.matches
  add column if not exists home_queue jsonb not null default '{}'::jsonb;
alter table public.matches
  add column if not exists away_queue jsonb not null default '{}'::jsonb;

comment on column public.matches.home_queue is
  'Changes the home manager has confirmed and the engine has not yet made: '
  '{"subs":[{"off":uuid,"on":uuid,"slot":"CM"}],"formation":"4-5-1"|null}. '
  'Emptied by flush_sub_queue at the next stoppage. Never a record of what '
  'HAS happened -- that is subs_used.';
comment on column public.matches.away_queue is 'As home_queue, for the away side.';

-- ------------------------------------------------------------ writing to it

/**
 * Replace a side's queue. The manager owns it, so he may add to it, edit it
 * or empty it as often as he likes while play goes on; nothing here changes
 * a player or a counter.
 *
 * It is deliberately a REPLACE rather than an append: the page always holds
 * the whole plan, and two tabs disagreeing about a list is a worse problem
 * than the last one to speak winning.
 */
create or replace function public.set_sub_queue(
  p_manager uuid,
  p_match   uuid,
  p_queue   jsonb
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_club uuid;
  v_side text;
  v_m    matches%rowtype;
  v_subs jsonb := coalesce(p_queue -> 'subs', '[]'::jsonb);
begin
  select id into v_club from clubs where claimed_by = p_manager;
  if v_club is null then raise exception 'NO_CLUB'; end if;

  select * into v_m from matches where id = p_match for update;
  if not found then raise exception 'NO_MATCH'; end if;
  if v_m.status <> 'live' then raise exception 'NOT_LIVE'; end if;

  v_side := case when v_m.home_club_id = v_club then 'home'
                 when v_m.away_club_id = v_club then 'away' end;
  if v_side is null then raise exception 'NOT_YOUR_MATCH'; end if;

  -- five is five, whether made or merely intended
  if jsonb_array_length(v_subs)
     + coalesce((v_m.subs_used ->> v_side)::integer, 0) > 5 then
    raise exception 'NO_SUBS_LEFT';
  end if;

  if v_side = 'home' then
    update matches set home_queue = coalesce(p_queue, '{}'::jsonb) where id = p_match;
  else
    update matches set away_queue = coalesce(p_queue, '{}'::jsonb) where id = p_match;
  end if;

  return jsonb_build_object('ok', true, 'side', v_side,
                            'queued', jsonb_array_length(v_subs));
end;
$fn$;

-- ------------------------------------------------------------- emptying it

/**
 * Make every change a side has waiting, at a stoppage the engine has
 * actually written.
 *
 * EXACTLY ONCE. The row is locked, the queue is read, and the queue is
 * cleared in the same transaction, so the scheduler and two watching
 * browsers racing each other produce one set of substitutions between them.
 * A second call finds nothing to do and says so.
 *
 * A GENUINE BALL-OUT EVENT. The minute is not taken on trust: the stoppage
 * has to be in the match's own commentary, with one of the ten types the
 * engine writes when the ball is dead. A caller cannot ask for
 * substitutions in the 3rd minute of open play.
 *
 * NO WINDOW IS SPENT. pause_requests is not read and not written. The three
 * pauses are for stopping play to think, and this does not stop play.
 *
 * EVERY RULE make_sub HAS. On the pitch, on the bench, not already used, not
 * injured, exactly one keeper left standing, and never a sixth. A change
 * that fails is dropped with its reason and the others still go -- a man can
 * be injured between queueing and the whistle, and that is not a reason to
 * abandon the rest.
 *
 * THE FORMATION GOES ON WHOLE OR NOT AT ALL. A shape queued alongside
 * substitutes is only applied if every one of those substitutes arrived;
 * otherwise the side would stand in a shape built around a man who is not
 * on the pitch. Ola: "never partially".
 */
create or replace function public.flush_sub_queue(
  p_match  uuid,
  p_minute integer
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_m        matches%rowtype;
  v_side     text;
  v_queue    jsonb;
  v_subs     jsonb;
  v_one      jsonb;
  v_club     uuid;
  v_used     integer;
  v_off      players%rowtype;
  v_on       players%rowtype;
  v_keep     integer;
  v_done     jsonb := '[]'::jsonb;
  v_failed   jsonb := '[]'::jsonb;
  v_orders   jsonb;
  v_made     integer;
  v_all      boolean;
  v_report   jsonb := '{}'::jsonb;
  v_stop     boolean;
begin
  select * into v_m from matches where id = p_match for update;
  if not found then raise exception 'NO_MATCH'; end if;

  -- a finished match makes no more changes, and says so rather than failing
  if v_m.status <> 'live' then
    update matches set home_queue = '{}'::jsonb, away_queue = '{}'::jsonb
     where id = p_match;
    return jsonb_build_object('ok', true, 'reason', 'NOT_LIVE', 'home', '[]'::jsonb,
                              'away', '[]'::jsonb);
  end if;

  -- the stoppage has to be real
  select exists (
    select 1 from jsonb_array_elements(coalesce(v_m.commentary, '[]'::jsonb)) e
     where (e ->> 'minute')::numeric = p_minute
       and e ->> 'type' in ('foul', 'yellow_card', 'red_card', 'corner', 'offside',
                            'goal', 'own_goal', 'penalty_goal', 'penalty_missed',
                            'half_time')
  ) into v_stop;
  if not v_stop then
    return jsonb_build_object('ok', false, 'reason', 'NO_STOPPAGE', 'minute', p_minute);
  end if;

  foreach v_side in array array['home', 'away'] loop
    v_queue := case when v_side = 'home' then v_m.home_queue else v_m.away_queue end;
    v_subs  := coalesce(v_queue -> 'subs', '[]'::jsonb);
    v_done  := '[]'::jsonb;
    v_failed := '[]'::jsonb;

    if jsonb_array_length(v_subs) > 0 then
      v_club := case when v_side = 'home' then v_m.home_club_id else v_m.away_club_id end;
      v_orders := coalesce(
        case when v_side = 'home' then v_m.home_orders else v_m.away_orders end,
        '{}'::jsonb);

      for v_one in select * from jsonb_array_elements(v_subs) loop
        v_used := coalesce((select (subs_used ->> v_side)::integer from matches where id = p_match), 0);

        if v_used >= 5 then
          v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'why', 'NO_SUBS_LEFT');
          continue;
        end if;

        select * into v_off from players
         where id = (v_one ->> 'off')::uuid and club_id = v_club for update;
        if not found or v_off.squad_role <> 'Starting XI' then
          v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'why', 'NOT_ON_PITCH');
          continue;
        end if;

        select * into v_on from players
         where id = (v_one ->> 'on')::uuid and club_id = v_club for update;
        if not found then
          v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'why', 'NOT_YOURS');
          continue;
        end if;
        if v_on.squad_role = 'Starting XI' then
          v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'why', 'ALREADY_ON');
          continue;
        end if;
        if v_on.squad_role = 'Used' then
          v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'why', 'ALREADY_USED');
          continue;
        end if;
        if v_on.squad_role <> 'Bench' then
          v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'why', 'NOT_A_SUBSTITUTE');
          continue;
        end if;
        if coalesce(v_on.injured_for, 0) > 0 then
          v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'why', 'INJURED');
          continue;
        end if;

        select count(*) into v_keep from players
         where club_id = v_club and squad_role = 'Starting XI' and position = 'GK'
           and id <> v_off.id;
        if v_on.position = 'GK' then v_keep := v_keep + 1; end if;
        if v_keep <> 1 then
          v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'why', 'NEED_ONE_KEEPER');
          continue;
        end if;

        update players set squad_role = 'Starting XI' where id = v_on.id;
        update players set squad_role = 'Used'        where id = v_off.id;
        update matches
           set subs_used = coalesce(subs_used, '{}'::jsonb)
                           || jsonb_build_object(v_side, v_used + 1)
         where id = p_match;

        -- the man coming on stands where the plan wanted him
        if coalesce(v_one ->> 'slot', '') <> ''
           and (v_one ->> 'slot') <> v_on.position then
          v_orders := v_orders || jsonb_build_object(
            v_on.id::text,
            coalesce(v_orders -> v_on.id::text, '{}'::jsonb)
              || jsonb_build_object('plays', v_one ->> 'slot'));
        end if;

        v_done := v_done || jsonb_build_object(
          'off', v_off.name, 'on', v_on.name, 'slot', v_one ->> 'slot');
      end loop;

      v_made := jsonb_array_length(v_done);
      v_all  := jsonb_array_length(v_failed) = 0;

      -- whole or not at all: a shape built round a man who never arrived
      -- is not the shape that was confirmed
      if v_side = 'home' then
        update matches
           set home_orders = v_orders,
               home_queue  = '{}'::jsonb,
               home_formation = case
                 when v_all and coalesce(v_queue ->> 'formation', '') <> ''
                   then v_queue ->> 'formation'
                 else home_formation end
         where id = p_match;
      else
        update matches
           set away_orders = v_orders,
               away_queue  = '{}'::jsonb,
               away_formation = case
                 when v_all and coalesce(v_queue ->> 'formation', '') <> ''
                   then v_queue ->> 'formation'
                 else away_formation end
         where id = p_match;
      end if;
    end if;

    v_report := v_report || jsonb_build_object(
      v_side, jsonb_build_object('made', v_done, 'failed', v_failed));
  end loop;

  return jsonb_build_object('ok', true, 'minute', p_minute) || v_report;
end;
$fn$;

revoke all on function public.set_sub_queue(uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.flush_sub_queue(uuid, integer) from public, anon, authenticated;
grant execute on function public.set_sub_queue(uuid, uuid, jsonb) to service_role;
grant execute on function public.flush_sub_queue(uuid, integer) to service_role;

-- ------------------------------------------------------------------ the way back
--
-- NOT A BARE DROP. Run sim/queue-rollback-check.ts first -- it lists every
-- change a manager has confirmed and the engine has not yet made, and exits
-- non-zero while any are waiting. Or ask the same question here:
--
--   select id, home_queue, away_queue from matches
--    where status = 'live'
--      and (jsonb_array_length(coalesce(home_queue -> 'subs', '[]'::jsonb)) > 0
--        or jsonb_array_length(coalesce(away_queue -> 'subs', '[]'::jsonb)) > 0);
--
-- No rows, and the drop below costs nobody anything. Rows, and those
-- managers are waiting for changes that will never happen and will never be
-- told why -- so wait for those matches to finish, which takes minutes, or
-- tell them.
--
--   drop function if exists public.flush_sub_queue(uuid, integer);
--   drop function if exists public.set_sub_queue(uuid, uuid, jsonb);
--   alter table public.matches drop column if exists home_queue;
--   alter table public.matches drop column if exists away_queue;
--
-- Dropping the columns loses any queue waiting at that moment, which is a
-- list of changes nobody has made yet -- no match result, no counter and no
-- player is touched by it. Everything else about a live match carries on,
-- because nothing above alters make_sub, pause_now or the engine.
