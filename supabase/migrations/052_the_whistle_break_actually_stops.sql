-- 052_the_whistle_break_actually_stops.sql
--
-- THE HALF-TIME BREAK, FOR THE FOURTH TIME (chat 43).
--
-- Ola: "half time subs and team talk did not work!!!!"
--
-- The booking was there this time -- confirmed in the row before kickoff,
-- {"atHalfTime":{"away":true}} -- and the engine did stop at the whistle. It
-- was save_advance that threw it away:
--
--     if p_pause_minute is not null
--        and coalesce(v_m.pause_requests -> 'waiting', '{}') <> '{}' then
--       perform pause_now(...);
--     end if;
--
-- The pause only happens when somebody is in `waiting`, and 049 deliberately
-- kept the half-time booking OUT of `waiting` so the substitutions button
-- would not disappear for the whole first half. playOn found the whistle,
-- handed back the minute to stop at, and this said no.
--
-- WHY IT TOOK FOUR GOES
--
-- save_advance exists in no migration. It was written by hand in the SQL
-- editor, so the deciding line was not in the repository and could not be
-- read. Three fixes were reasoned out from the code that WAS visible and all
-- three were right about their own part. Its definition is written down here
-- so the next person does not have to guess at it.
--
-- AND THE SECOND FAULT, WHICH WOULD HAVE BITTEN NEXT
--
-- pause_now rebuilds pause_requests from scratch, so an ordinary pause taken
-- before half time ATE the booking -- which is exactly what happened in that
-- match: a pause at the 66th minute, charged, and the booking gone. The
-- booking now survives any pause taken before the whistle, and is spent only
-- by the break it was made for.

create or replace function public.save_advance(
  p_match uuid, p_from integer, p_count integer, p_home integer, p_away integer,
  p_commentary jsonb, p_stats jsonb, p_state jsonb,
  p_full_time_at timestamp with time zone, p_pause_minute integer, p_pause_seconds integer
)
returns boolean
language plpgsql
set search_path to 'public'
as $function$
declare
  v_m matches%rowtype;
begin
  select * into v_m from matches where id = p_match for update;
  if not found or v_m.status <> 'live' then return false; end if;
  if v_m.paused_until is not null then return false; end if;
  if (v_m.engine_state ->> 'fromMinute') is distinct from p_from::text
     or jsonb_array_length(coalesce(v_m.engine_state -> 'events', '[]'::jsonb)) <> p_count then
    return false;
  end if;

  update matches
     set home_score   = p_home,
         away_score   = p_away,
         commentary   = p_commentary,
         match_stats  = p_stats,
         engine_state = p_state,
         full_time_at = coalesce(p_full_time_at, full_time_at)
   where id = p_match;

  -- A break is due when somebody asked for an ordinary pause, OR when somebody
  -- booked the whistle (049). The second half of this condition is the fix:
  -- the booking lives in atHalfTime and never touches `waiting`, so the old
  -- test could not see it.
  if p_pause_minute is not null
     and (coalesce(v_m.pause_requests -> 'waiting', '{}'::jsonb) <> '{}'::jsonb
          or coalesce(v_m.pause_requests -> 'atHalfTime', '{}'::jsonb) <> '{}'::jsonb) then
    perform pause_now(p_match, p_pause_minute, p_pause_seconds);
  end if;

  return true;
end;
$function$;

create or replace function public.pause_now(
  p_match uuid, p_minute integer, p_seconds integer
) returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_m matches%rowtype; v_want jsonb; v_used jsonb; v_free jsonb; v_side text;
  v_at jsonb; v_keep jsonb; v_whistle boolean;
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

  /**
   * THE BOOKING SURVIVES AN EARLIER PAUSE (052).
   *
   * This function rebuilds pause_requests from nothing, so a pause taken
   * before half time used to wipe the whistle booking with it -- a manager
   * who paused at the 66th minute lost a break he had booked before kickoff.
   *
   * It is kept while the whistle is still to come, and dropped once it has
   * gone, which is the break it was for. save_advance writes the commentary
   * before calling this, so by the time the half-time break itself gets here
   * the whistle is already in the record and the booking is correctly spent.
   */
  select exists (
    select 1 from jsonb_array_elements(coalesce(v_m.commentary, '[]'::jsonb)) e
     where e ->> 'type' = 'half_time'
  ) into v_whistle;
  v_keep := case when v_whistle then '{}'::jsonb else v_at end;

  update matches
     set paused_until     = now() + make_interval(secs => p_seconds),
         pause_started_at = now(),
         pause_minute     = p_minute,
         pause_requests = jsonb_build_object('used', v_used, 'waiting', '{}'::jsonb,
                                             'sides', v_want, 'announce', '[]'::jsonb,
                                             'atHalfTime', v_keep),
         ready          = '{}'::jsonb
   where id = p_match;

  return jsonb_build_object('paused', true, 'minute', p_minute,
                            'pausedUntil', (select paused_until from matches where id = p_match),
                            'sides', v_want);
end;
$function$;

revoke all on function public.save_advance(uuid, integer, integer, integer, integer, jsonb, jsonb, jsonb, timestamptz, integer, integer) from public, anon, authenticated;
grant execute on function public.save_advance(uuid, integer, integer, integer, integer, jsonb, jsonb, jsonb, timestamptz, integer, integer) to service_role;
