-- 105_a_forward_can_be_told_something.sql
--
-- WHAT A FORWARD HAS BEEN TOLD TO DO (chat 95, Ola).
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
