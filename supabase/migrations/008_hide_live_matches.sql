-- 008_hide_live_matches.sql
--
-- Club Empire: live matches are hidden from the public database key.
-- Run in the Supabase SQL Editor on 11 September 2026 (chat 39), AFTER the
-- app update that makes the match page read through /api/match.
-- This file is a RECORD of what is in the database.
--
-- Why: a live match's whole result is stored at kickoff. With the old
-- "public read matches" policy anyone could read it through the public key
-- before it had been shown. Now the browser key can only read upcoming
-- ('scheduled') and finished ('completed') matches; live and in-progress
-- matches are only reachable through /api/match, which hands out moments as
-- their time comes. Required before managers can make changes mid-match.

drop policy if exists "public read matches" on public.matches;

create policy "public read upcoming and finished matches"
  on public.matches for select to public
  using (status in ('scheduled', 'completed'));
