-- 107 — THE REST OF THE SIDE CAN BE TOLD SOMETHING
--
-- 106 added players.instruction and allowed two values, because two was all
-- a forward had. This widens the same column to the two instructions the
-- rest of the side can be given:
--
--   press      a midfielder (CDM/CM/CAM/LM/RM) told to get tight and win it
--   bringout   a defender (CB/LB/RB) told to step out and start the move
--
-- NO NEW COLUMN, NO BACKFILL, NO DEFAULT. One more value is allowed in a
-- column that already exists; every row stays exactly as it is, and null
-- still means "no instruction", which is how all 4,108 of them currently
-- read.
--
-- WHICH SLOTS MAY HOLD WHICH IS NOT IN HERE, deliberately, exactly as in
-- 106: a man's slot comes from `plays` and can change without this column
-- being written. The server enforces it on every write (lib/instructions.ts,
-- allows()); the constraint here only keeps nonsense out of the column.
--
-- THE CONSTRAINT IS DROPPED BY WHAT IT SAYS, NOT BY ITS NAME. 106 wrote the
-- check inline, so Postgres named it itself. The loop below drops every check
-- constraint on players that mentions the column, whatever it ended up
-- called, and the new one is named explicitly so 108 never has to guess.

do $$
declare c text;
begin
  for c in
    select conname
      from pg_constraint
     where conrelid = 'public.players'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%instruction%'
  loop
    execute format('alter table players drop constraint %I', c);
  end loop;
end $$;

alter table players add constraint players_instruction_check
  check (instruction is null or instruction in ('behind', 'hold', 'press', 'bringout'));

-- READ IT BACK (both lines should be true):
--   select pg_get_constraintdef(oid) like '%bringout%' as widened
--     from pg_constraint where conname = 'players_instruction_check';
--   select count(*) = 0 as none_set from players where instruction is not null;
