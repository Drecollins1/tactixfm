-- 049_book_half_time_early.sql
--
-- THE HALF-TIME TALK HARDLY EVER HAPPENS (chat 43, Ola: "the half time team
-- talk still not there, though the one before the team talk is still very
-- much active").
--
-- Twenty-two pre-match talks have been given and exactly one half-time talk,
-- and that one was luck.
--
-- WHY
--
-- The break is booked by the page, at the 44th minute, because booking it any
-- earlier puts the panel into "waiting" and takes the substitutions button
-- away for the whole first half. A match minute is four seconds, so that is a
-- window of eight to sixteen real seconds.
--
-- And the engine does not run smoothly through it. A match nobody is watching
-- is advanced by the scheduler once a minute, which plays fifteen match
-- minutes in one go; a manager opening the page sees the clock jump from the
-- thirties into the fifties. The booking has to exist BEFORE that stretch is
-- played, because playOn only stops at the whistle when it already knows a
-- break is wanted. Booked afterwards, there is nothing left to stop for.
--
-- So the window is not merely narrow: for most matches it never opens.
--
-- THE FIX
--
-- Book it at kickoff instead, in a place of its own. `atHalfTime` says a side
-- wants the whistle break without touching `waiting`, so the panel carries on
-- as normal and the subs button stays where it is -- which was the only reason
-- the booking was late in the first place.
--
-- pause_now then treats atHalfTime as the asking set when nobody is in
-- `waiting`, and never charges it against the three pauses. It rebuilds
-- pause_requests from scratch, so the booking is spent by the break it caused
-- and a match still gets one.

create or replace function public.book_half_time(p_manager uuid, p_match uuid)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_m    matches%rowtype;
  v_club uuid;
  v_side text;
  v_at   jsonb;
begin
  select * into v_m from matches where id = p_match for update;
  if not found then raise exception 'NO_MATCH'; end if;
  if v_m.status <> 'live' then raise exception 'NOT_LIVE'; end if;

  select id into v_club from clubs where claimed_by = p_manager;
  if v_club is null then raise exception 'NO_CLUB'; end if;

  v_side := case when v_m.home_club_id = v_club then 'home'
                 when v_m.away_club_id = v_club then 'away' end;
  if v_side is null then raise exception 'NOT_YOUR_MATCH'; end if;

  -- the whistle has already gone: nothing left to book
  if exists (
    select 1 from jsonb_array_elements(coalesce(v_m.commentary, '[]'::jsonb)) e
     where e ->> 'type' = 'half_time'
  ) then
    return jsonb_build_object('booked', false, 'reason', 'HALF_TIME_GONE');
  end if;

  v_at := coalesce(v_m.pause_requests -> 'atHalfTime', '{}'::jsonb);
  if coalesce((v_at ->> v_side)::boolean, false) then
    return jsonb_build_object('booked', true, 'already', true);
  end if;

  update matches
     set pause_requests = coalesce(pause_requests, '{}'::jsonb)
                          || jsonb_build_object('atHalfTime',
                               v_at || jsonb_build_object(v_side, true))
   where id = p_match;

  return jsonb_build_object('booked', true);
end;
$function$;

revoke all on function public.book_half_time(uuid, uuid) from public, anon, authenticated;
grant execute on function public.book_half_time(uuid, uuid) to service_role;

create or replace function public.pause_now(
  p_match uuid, p_minute integer, p_seconds integer
) returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_m matches%rowtype; v_want jsonb; v_used jsonb; v_free jsonb; v_side text;
  v_at jsonb;
begin
  select * into v_m from matches where id = p_match for update;
  if not found then raise exception 'NO_MATCH'; end if;
  if v_m.status <> 'live' then raise exception 'NOT_LIVE'; end if;
  if v_m.paused_until is not null and v_m.paused_until > now() then
    return jsonb_build_object('already', true, 'pausedUntil', v_m.paused_until);
  end if;

  v_want := coalesce(v_m.pause_requests -> 'waiting', '{}'::jsonb);
  v_free := coalesce(v_m.pause_requests -> 'freeSides', '{}'::jsonb);
  v_at   := coalesce(v_m.pause_requests -> 'atHalfTime', '{}'::jsonb);

  -- nobody asked for an ordinary pause, but somebody booked the whistle (049)
  if v_want = '{}'::jsonb and v_at <> '{}'::jsonb then
    v_want := v_at;
    v_free := v_free || v_at;
  end if;

  if v_want = '{}'::jsonb then raise exception 'NOBODY_ASKED'; end if;

  v_used := coalesce(v_m.pause_requests -> 'used', '{}'::jsonb);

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
         -- atHalfTime is deliberately not carried over: the booking is spent
         -- by the break it caused, so a match gets one whistle break
         pause_requests = jsonb_build_object('used', v_used, 'waiting', '{}'::jsonb,
                                             'sides', v_want, 'announce', '[]'::jsonb),
         ready          = '{}'::jsonb
   where id = p_match;

  return jsonb_build_object('paused', true, 'minute', p_minute,
                            'pausedUntil', (select paused_until from matches where id = p_match),
                            'sides', v_want);
end;
$function$;
