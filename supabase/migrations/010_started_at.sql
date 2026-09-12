-- 010_started_at.sql
--
-- Club Empire: when a live match's clock actually started.
-- Run in the Supabase SQL Editor on 12 September 2026 (chat 39).
-- This file is a RECORD of what is in the database.
--
-- Why: the scheduler runs once a minute, so a match can be played up to a
-- minute after its scheduled kickoff. The live clock used to count from the
-- SCHEDULED time, so a viewer opening the page at once could already be
-- several match minutes in (at 4 seconds a minute, a 50-second delay is 12
-- minutes of football). lib/playMatch.ts now records started_at when the
-- engine actually plays the match, and the clock runs from there.

alter table public.matches add column if not exists started_at timestamptz;
