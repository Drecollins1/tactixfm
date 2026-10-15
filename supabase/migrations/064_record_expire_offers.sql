-- 064_record_expire_offers.sql
--
-- RECORDING A FUNCTION THAT WAS ONLY EVER IN PRODUCTION.
--
-- expire_offers() has been called from app/api/offers since chat 42 and
-- is defined in no migration: like daily_rest and apply_overnight_rest
-- before it (061), it was created by hand in the SQL Editor. Grepping
-- supabase/migrations for it comes back empty, which reads as "this does
-- not exist" when it means "its source is only in the database".
--
-- This file changes nothing. The body below was read out of pg_proc on
-- 15 Oct 2026 and is reproduced verbatim, so that the repository and the
-- database finally say the same thing and the next person to look can
-- read the rule without asking Postgres.
--
-- WHAT IT DOES, now that it can be read: one update of the rows already
-- past their deadline, returning how many it moved. It is not gated on
-- the transfer window -- which was the guess, and the guess was wrong.
-- An offer that has run out has run out whether the window is open or
-- not, and that is the right rule.
--
-- WHY IT MATTERED. The sixteen computer-club offers that sat at
-- 'pending' for thirteen hours did so for no cleverer reason than that
-- nobody opened the offers page overnight: this was the only caller.
-- 063 puts it on the minute cron as well. And because the sweep runs
-- BEFORE the list on every page load, no manager can ever have been
-- looking at an already-expired offer -- which is what rules out the
-- easy explanation and leaves the real one, the twenty-one hours between
-- the window shutting and the offer dying. That gap is what 063 closes.

create or replace function public.expire_offers()
returns integer
language plpgsql
set search_path to 'public'
as $function$
declare v_n integer;
begin
  with gone as (
    update offers set status = 'expired', decided_at = now()
     where status in ('pending', 'countered') and expires_at <= now()
    returning 1
  )
  select count(1) into v_n from gone;
  return v_n;
end;
$function$;

-- The same lockdown every other function in this project has. Harmless
-- if it is already in place; a no-op revoke costs nothing, and leaving a
-- hand-made function on Postgres's default of EXECUTE to PUBLIC is the
-- exact hole 061 was written to close.
--
-- Nothing is lost by shutting it: the only caller is the server, through
-- the service key. Running it from the publishable key could do no real
-- damage either -- it only applies a deadline that has already passed --
-- but "closed unless the server asks" is the rule here, not an argument
-- about how much each open door is worth.

revoke all on function public.expire_offers() from public, anon, authenticated;
grant execute on function public.expire_offers() to service_role;
