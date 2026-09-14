-- 017_transfers_for_news.sql
--
-- Club Empire: the transfers table starts being used (chat 40).
-- Run in the Supabase SQL Editor on 14 September 2026.
-- This file is a RECORD of what is in the database.
--
-- The table has been there since the Bubble days and had never held a single
-- row: buy_player and sell_player moved the player and the coins and wrote
-- nothing down. It is now filled by /api/market after a transfer has actually
-- happened, and it is what the news feed on the club page reads.
--
-- created_at was `timestamp without time zone`, which is how a signing ends up
-- reported an hour out. It is now timestamptz with a default of now().
--
-- Tested on a local Postgres: an existing row survives the conversion, and it
-- is safe to run twice.

alter table public.transfers
  alter column created_at type timestamptz using created_at at time zone 'UTC',
  alter column created_at set default now();

create index if not exists transfers_to_club_idx on public.transfers (to_club_id, created_at desc);
create index if not exists transfers_from_club_idx on public.transfers (from_club_id, created_at desc);
