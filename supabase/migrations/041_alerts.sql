-- 041_alerts.sql
--
-- WHEN SOMETHING BREAKS, SOMEBODY SHOULD BE TOLD (chat 42, Ola).
--
-- WHY
--
-- Season 7 would not roll over. /api/rollover answered HTTP 400 every five
-- minutes for the best part of a day and, in Ola's words, the error went
-- nowhere. It was found by noticing the season had not turned over. With
-- fourteen managers that is embarrassing; with a hundred and fifty it is the
-- whole product stopped for a day while nobody knows.
--
-- The app can now send push notifications, so the fix is to point one at the
-- owner: when the rollover or the match scheduler fails, his phone says so.
--
-- WHY A TABLE AND NOT JUST A SEND
--
-- /api/simulate-due runs EVERY MINUTE. A fault that lasts a day would be 1,440
-- notifications, which is not an alert, it is a reason to turn alerts off. So
-- an alert is CLAIMED before it is sent, once per kind per window, by the same
-- insert-first pattern push_sent uses: the claim is the guard, not a check
-- before it, so two runs at once cannot both get through.
--
-- claim_alert returns true at most once per window and false every other time.
-- The caller sends only on true.
--
-- NOT TESTED ON A LOCAL POSTGRES -- no Postgres or Docker here. One new table
-- and one new function; nothing existing is touched.

create table if not exists public.alerts (
  kind       text primary key,
  last_sent  timestamptz not null default now(),
  times      integer not null default 1
);

alter table public.alerts enable row level security;

/**
 * Claim the right to send one alert of this kind.
 *
 * True the first time, and again once `p_every` has passed since the last one.
 * False in between. The update is conditional and returns rows only when it
 * actually fired, so concurrent callers cannot both win.
 */
create or replace function public.claim_alert(p_kind text, p_every interval)
returns boolean language plpgsql set search_path to 'public' as $function$
declare
  v_claimed boolean := false;
begin
  -- one statement: inserts if this kind has never fired, otherwise moves the
  -- clock on only if the window has passed. ON CONFLICT ... WHERE is what
  -- makes the two cases a single race-free decision.
  insert into alerts (kind, last_sent, times)
  values (p_kind, now(), 1)
  on conflict (kind) do update
    set last_sent = now(),
        times = alerts.times + 1
    where alerts.last_sent < now() - p_every
  returning true into v_claimed;

  return coalesce(v_claimed, false);
end
$function$;

revoke all on function public.claim_alert(text, interval) from public, anon, authenticated;
grant execute on function public.claim_alert(text, interval) to service_role;
