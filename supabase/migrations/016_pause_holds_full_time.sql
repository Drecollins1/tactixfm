-- 016_pause_holds_full_time.sql
--
-- Club Empire: a pause near the end no longer loses the race with full time
-- (chat 40, found on Ola's phone).
--
-- What happened: a substitution asked for in the 91st minute started a 30
-- second pause, but nothing moved full time. finish_matches, which runs every
-- minute, completes any live match whose full time has passed. With full time
-- sixteen seconds away and a pause of thirty, the match ended underneath the
-- countdown and the substitution was lost.
--
-- A paused match must end later, and that has to be true the moment the pause
-- STARTS -- not when it ends, which is when resumeAfterPause recalculates it.
-- This trigger holds full time open until just after any pause that is still
-- ahead. It deliberately does nothing when a pause is being cleared, and
-- nothing to a mid-match pause whose full time is already far away.
--
-- Tested on a local Postgres against the exact situation from the phone:
-- full time 16 seconds away, a 30 second pause, and the match stayed live.

create or replace function public.hold_full_time() returns trigger
language plpgsql set search_path to 'public' as $hold$
begin
  if new.paused_until is not null
     and new.paused_until > now()
     and new.paused_until is distinct from old.paused_until
     and new.full_time_at is not null
     and new.full_time_at < new.paused_until + interval '3 seconds'
  then
    new.full_time_at := new.paused_until + interval '3 seconds';
  end if;
  return new;
end;
$hold$;

drop trigger if exists hold_full_time on public.matches;
create trigger hold_full_time before update on public.matches
for each row execute function public.hold_full_time();
