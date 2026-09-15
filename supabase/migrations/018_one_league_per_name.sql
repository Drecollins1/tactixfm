-- 018_one_league_per_name.sql
--
-- Club Empire: two signups can no longer build the same league (chat 40).
-- Run in the Supabase SQL Editor on 15 September 2026.
-- This file is a RECORD of what is in the database.
--
-- Signup looks for a free club, and builds a whole new league if the tier is
-- full. Two people signing up in the same second both saw a full tier and both
-- built one: two leagues, forty clubs, a thousand players and 760 fixtures,
-- each holding a single human. Inviting several friends at once is exactly how
-- that happens.
--
-- Both would have called their league the same thing, so the name is the
-- natural thing to make unique. The loser's insert is refused, it recognises
-- the refusal, and it uses the league the winner just built.
--
-- Checked for existing duplicates first; there were none.

create unique index if not exists leagues_name_key on public.leagues (name);
