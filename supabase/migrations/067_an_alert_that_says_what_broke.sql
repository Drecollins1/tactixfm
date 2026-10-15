-- 067_an_alert_that_says_what_broke.sql
--
-- AN ALERT THAT TELLS YOU SOMETHING BROKE AND NOTHING ELSE.
--
-- Ola, 15 Oct: "i got a notification that a match failed to play, want
-- to check?" -- and then, when we looked: "cant find it".
--
-- There was nothing to find. The alerts table holds one row per kind and
-- three columns:
--
--   kind: match-failed   last_sent: 18:15 WAT   times: 2
--
-- No match, no error, no round. The detail existed only inside the push
-- notification on his phone, and Vercel's runtime logs had already aged
-- out -- they reached back to 19:34 and the alert fired at 18:15. So
-- "what failed?" was unanswerable two hours later, and would have been
-- unanswerable every time after that too.
--
-- WHAT THIS ADDS. The same row now keeps the last title and body, when
-- it was last SEEN, and how many times it has happened. So
--
--   select * from alerts;
--
-- answers the question days later, with no logs and no notification.
--
-- SEEN IS NOT THE SAME AS SENT, and that distinction is the point.
-- claim_alert deliberately sends at most one alert per kind every two
-- hours, or a fault lasting a day is 1,440 notifications. Everything
-- suppressed in between used to vanish without trace. Now every
-- occurrence updates the detail and the seen count; only the sending is
-- rationed. A fault that fired 300 times and was notified twice says so.

alter table public.alerts add column if not exists last_title text;
alter table public.alerts add column if not exists last_body  text;
alter table public.alerts add column if not exists last_seen  timestamptz;
alter table public.alerts add column if not exists seen       integer not null default 0;

-- the one existing row has been seen at least as often as it was sent
update public.alerts set seen = greatest(seen, times), last_seen = coalesce(last_seen, last_sent);

/**
 * Claim the right to send one alert of this kind, and record it either way.
 *
 * True the first time, and again once `p_every` has passed since the last
 * one. False in between -- but the detail and the seen count are written on
 * EVERY call, because the thing we could not answer was what happened, not
 * when we were told.
 *
 * STILL RACE-FREE. The update now always runs, so it can no longer rely on
 * ON CONFLICT ... WHERE to pick a single winner. It does not need to: the
 * conflicting row is locked for the duration, so a second caller waits, then
 * re-reads a last_sent that the first has already moved to now() and fails
 * its own window test. Exactly one of them sets last_sent, and `last_sent =
 * now()` in the RETURNING is therefore true for exactly one.
 */
drop function if exists public.claim_alert(text, interval);

create or replace function public.claim_alert(
  p_kind  text,
  p_every interval,
  p_title text default null,
  p_body  text default null
)
returns boolean language plpgsql set search_path to 'public' as $function$
declare
  v_claimed boolean := false;
begin
  insert into alerts (kind, last_sent, times, last_title, last_body, last_seen, seen)
  values (p_kind, now(), 1, p_title, p_body, now(), 1)
  on conflict (kind) do update
    set last_title = coalesce(excluded.last_title, alerts.last_title),
        last_body  = coalesce(excluded.last_body,  alerts.last_body),
        last_seen  = now(),
        seen       = alerts.seen + 1,
        -- only these two move when the quiet window has passed
        last_sent  = case when alerts.last_sent < now() - p_every
                          then now() else alerts.last_sent end,
        times      = case when alerts.last_sent < now() - p_every
                          then alerts.times + 1 else alerts.times end
  returning (last_sent = now()) into v_claimed;

  return coalesce(v_claimed, false);
end
$function$;

revoke all on function public.claim_alert(text, interval, text, text) from public, anon, authenticated;
grant execute on function public.claim_alert(text, interval, text, text) to service_role;

-- Read it afterwards with:
--
--   select kind, last_title, last_body, last_seen, seen, last_sent, times
--     from alerts order by last_seen desc nulls last;
