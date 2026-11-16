-- 106_a_forward_can_be_told_something.sql
--
-- WHAT A FORWARD HAS BEEN TOLD TO DO (chat 95, Ola).
--
-- IT WAS 105, AND 105 WAS ALREADY TAKEN. The rollover review branch
-- (rollover-definitions-in-line) wrote 105_the_rollover_keeps_the_plan.sql
-- first -- the record of the apply_rollover production is actually running --
-- and a shared audit note already cites it by that number. Two files called
-- 105 would be a coin toss over which one a reader means, so this one moved
-- up. Numbers in this repository are reserved by branch and gaps are normal:
-- 099 belongs to the cards branch and main jumps from 098 to 100.
--
-- NOTHING DEPENDS ON THE ORDER. This adds a column to players; 105 replaces
-- a function. Either may be applied first, or on its own, and neither reads
-- the other.
--
-- players.instruction -- null (the default, and what every row starts as),
--                        'behind' to run beyond the defence, or 'hold' to
--                        wait with his back to goal while support arrives.
--
-- It sits beside `plays` and `push` from 029 and is governed by the same
-- rules: only a man in the Starting XI may hold one, it is cleared when he
-- leaves the eleven, and an in-match change is written to the MATCH
-- (matches.home_orders / away_orders from 030) and never to the player.
--
-- The column is deliberately permissive about WHICH forward may hold WHICH
-- instruction: 'hold' is for a centre-forward and 'behind' for anyone across
-- the front, but that depends on the slot he is playing at the time, which is
-- `plays` and can change without this column being written. The server
-- enforces it on every write (lib/instructions.ts, allows()); the constraint
-- here only keeps nonsense out of the column.
--
-- NOTHING IS BACKFILLED. Every existing row is null, which is "no
-- instruction", which is exactly how the game plays today.

alter table players add column if not exists instruction text
  check (instruction is null or instruction in ('behind', 'hold'));

-- the squad page and the live match both read a man by his club and his role;
-- no new index is needed for one more column on a row already being read.
