-- 022_transfer_window_two_days.sql
--
-- Club Empire: the transfer window is Monday and Tuesday (chat 40).
-- Run in the Supabase SQL Editor on 17 September 2026.
-- This file is a RECORD of what is in the database.
--
-- It used to be Monday to Friday. Five days out of seven is not a window; it
-- is a shop that happens to shut at weekends, and it meant any bad week could
-- be bought out of on the Thursday. Two days out of a seven-day season is
-- about what a summer window is inside a ten-month one, and it gives the week
-- a deadline -- build your squad, then live with it.
--
-- Coins earned late in the week now sit unspent until Monday, which is fine
-- since the stadium exists to take them.
--
-- Checked across a full week: Monday and Tuesday open, the other five locked.

create or replace function public.transfer_window_open()
returns boolean language sql stable as $win$
  select extract(isodow from (now() at time zone 'Africa/Lagos')) between 1 and 2
$win$;
