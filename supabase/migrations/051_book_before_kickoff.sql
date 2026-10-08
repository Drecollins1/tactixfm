-- 051_book_before_kickoff.sql
--
-- THE HALF-TIME BREAK STILL DID NOT HAPPEN (chat 43, Ola: "Half time did not
-- take me to the substitutions, the free sub, no half time team talk").
--
-- 049 moved the booking from the 44th minute to the moment the match page
-- opens, which was the right direction and not far enough.
--
-- A match minute is four seconds. A half is about three minutes of real time.
-- And the page only has a `control` object -- the thing the booking effect
-- waited for -- once the match is LIVE. So a manager who opens the page four
-- minutes after kickoff arrives to find the whistle already blown and nothing
-- left to book. Oshogbo City v Da Newbreed FC: whistle at the 48th, and the
-- only pause on the record was charged against his three, which is what an
-- ordinary pause looks like. No atHalfTime booking exists on any match in the
-- database, so this has never once worked.
--
-- The booking has to be made BEFORE kickoff, and a manager waiting for his
-- match to start is exactly who is sitting on that page.
--
-- So book_half_time accepts a match that has not kicked off. Nothing else
-- changes: the engine still only stops at the whistle, the break is still
-- free, and a match nobody has opened is still never held up.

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

  -- scheduled as well as live (051). Waiting for kickoff is the commonest
  -- moment for a manager to have the page open, and the only moment that
  -- reliably comes before the whistle.
  if v_m.status not in ('live', 'scheduled', 'in_progress') then
    raise exception 'NOT_LIVE';
  end if;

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
