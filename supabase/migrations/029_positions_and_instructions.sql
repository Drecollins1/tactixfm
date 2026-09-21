-- 029_positions_and_instructions.sql
--
-- WHERE A MAN PLAYS, AND HOW (chat 41, Ola's decision).
--
-- players.plays  -- the slot a manager has put him in within his own line,
--                   when that is not his own position. Null: his own position.
-- players.push   -- his instruction: -1 hold back, 0 as normal, 1 push up.
--
-- Both are read by the engine (lib/engine: slotFit, onTheDay, pushOf). A man
-- out of his own position gives a little less, the way a tired one does; an
-- instruction moves strength between attack and defence and never adds any.
-- Both are cleared whenever a man leaves or joins the Starting XI.

alter table players add column if not exists plays text
  check (plays is null or plays in ('GK','CB','LB','RB','LWB','RWB','CDM','CM','CAM','LM','RM','ST','CF','LW','RW'));

alter table players add column if not exists push smallint not null default 0
  check (push between -1 and 1);
