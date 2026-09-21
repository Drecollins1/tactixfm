-- 035_sunday_window.sql
--
-- THE MARKET OPENS ON SUNDAY (chat 41, from Dare: "market to open after the
-- first game on Sunday, so new players can be tested early").
--
-- Open Sunday from 09:15 WAT -- once the staggered 08:00 round (last kickoff
-- 08:54) is over -- and all of Monday and Tuesday. Locked Wednesday to
-- Saturday. A signing made on Sunday morning can play in the 14:00 match.

create or replace function public.transfer_window_open()
returns boolean language sql stable as $$
  select extract(isodow from (now() at time zone 'Africa/Lagos')) between 1 and 2
      or (extract(isodow from (now() at time zone 'Africa/Lagos')) = 7
          and (now() at time zone 'Africa/Lagos')::time >= time '09:15')
$$;
