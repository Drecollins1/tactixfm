-- 014_player_profiles.sql
--
-- Club Empire: player attributes that mean something (chat 40).
-- Run in the Supabase SQL Editor on 14 September 2026.
-- This file is a RECORD of what is in the database.
--
-- Why (decided by Ola): pace, shooting, passing and the rest were stored and
-- ignored by the engine. Worse, they carried nothing to read -- every
-- attribute was the overall rating times a fixed figure for the position plus
-- a few points of noise, so every 60-rated striker was the same striker.
--
-- Each player now has a named PROFILE (Poacher, Target Man, Ball-Winner,
-- Sweeper Keeper and so on) that swings his attributes 10-18 points around his
-- rating. It is zero-sum: a profile decides what he is good at, never how good
-- he is, so a 66 is a 66 whatever he is and the market -- which prices players
-- by rating -- stays honest.
--
-- Goalkeepers had no goalkeeping attributes at all, so handling, reflexes and
-- kicking are added here. Without them a Shot-Stopper and a Sweeper Keeper had
-- nowhere to differ.
--
-- Safe to run twice, and existing rows keep everything they had.

alter table public.players
  add column if not exists profile  text,
  add column if not exists handling int,
  add column if not exists reflexes int,
  add column if not exists kicking  int;
