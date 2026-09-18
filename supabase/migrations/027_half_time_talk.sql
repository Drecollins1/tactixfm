-- 027_half_time_talk.sql
--
-- A FREE TEAM TALK AT HALF TIME (chat 41, Ola's decision: free, "since it is
-- half time").
--
-- A manager can already pause three times at a stoppage. Half time is not a
-- stoppage he chose, it is a break the game gives everyone, so it costs none of
-- the three. Sides listed in pause_requests.freeSides are not charged by
-- pause_now; freeSides is cleared when the break starts, because pause_now
-- rebuilds pause_requests from scratch.
--
-- Cost in real time: the same 30 seconds a pause takes, once. The match itself
-- is untouched -- 90 minutes plus stoppage, same result, same engine.
--
-- request_pause gains a third argument, so the two-argument version is dropped
-- first: leaving both would make every existing call ambiguous.

drop function if exists public.request_pause(uuid, uuid);

create or replace function public.request_pause(
  p_manager uuid, p_match uuid, p_free boolean default false
) returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_club uuid; v_side text; v_m matches%rowtype;
  v_used integer; v_want jsonb; v_free jsonb;
begin
  select id into v_club from clubs where claimed_by = p_manager;
  if v_club is null then raise exception 'NO_CLUB'; end if;

  select * into v_m from matches where id = p_match for update;
  if not found then raise exception 'NO_MATCH'; end if;
  if v_m.status <> 'live' then raise exception 'NOT_LIVE'; end if;

  v_side := case when v_m.home_club_id = v_club then 'home'
                 when v_m.away_club_id = v_club then 'away' end;
  if v_side is null then raise exception 'NOT_YOUR_MATCH'; end if;

  v_used := coalesce((v_m.pause_requests -> 'used' ->> v_side)::integer, 0);
  v_want := coalesce(v_m.pause_requests -> 'waiting', '{}'::jsonb);
  v_free := coalesce(v_m.pause_requests -> 'freeSides', '{}'::jsonb);

  if v_m.paused_until is not null and v_m.paused_until > now() then
    return jsonb_build_object('paused', true, 'pausedUntil', v_m.paused_until,
                              'pausesLeft', 3 - v_used);
  end if;

  if coalesce((v_want ->> v_side)::boolean, false) then
    return jsonb_build_object('waiting', true, 'pausesLeft', 3 - v_used);
  end if;

  if not p_free and v_used >= 3 then raise exception 'NO_PAUSES_LEFT'; end if;

  if p_free then v_free := v_free || jsonb_build_object(v_side, true); end if;

  update matches
     set pause_requests = coalesce(pause_requests, '{}'::jsonb)
                          || jsonb_build_object(
                               'waiting', v_want || jsonb_build_object(v_side, true),
                               'freeSides', v_free)
   where id = p_match;

  return jsonb_build_object('waiting', true, 'free', p_free, 'pausesLeft', 3 - v_used);
end;
$function$;

create or replace function public.pause_now(
  p_match uuid, p_minute integer, p_seconds integer
) returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_m matches%rowtype; v_want jsonb; v_used jsonb; v_free jsonb; v_side text;
begin
  select * into v_m from matches where id = p_match for update;
  if not found then raise exception 'NO_MATCH'; end if;
  if v_m.status <> 'live' then raise exception 'NOT_LIVE'; end if;
  if v_m.paused_until is not null and v_m.paused_until > now() then
    return jsonb_build_object('already', true, 'pausedUntil', v_m.paused_until);
  end if;

  v_want := coalesce(v_m.pause_requests -> 'waiting', '{}'::jsonb);
  if v_want = '{}'::jsonb then raise exception 'NOBODY_ASKED'; end if;

  v_used := coalesce(v_m.pause_requests -> 'used', '{}'::jsonb);
  v_free := coalesce(v_m.pause_requests -> 'freeSides', '{}'::jsonb);

  for v_side in select jsonb_object_keys(v_want) loop
    if not coalesce((v_free ->> v_side)::boolean, false) then
      v_used := v_used || jsonb_build_object(
        v_side, coalesce((v_used ->> v_side)::integer, 0) + 1);
    end if;
  end loop;

  update matches
     set paused_until     = now() + make_interval(secs => p_seconds),
         pause_started_at = now(),
         pause_minute     = p_minute,
         pause_requests = jsonb_build_object('used', v_used, 'waiting', '{}'::jsonb,
                                             'sides', v_want, 'announce', '[]'::jsonb),
         ready          = '{}'::jsonb
   where id = p_match;

  return jsonb_build_object('paused', true, 'minute', p_minute,
                            'pausedUntil', (select paused_until from matches where id = p_match),
                            'sides', v_want);
end;
$function$;
