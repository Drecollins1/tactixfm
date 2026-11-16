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
-- IT REPLACES ONE NAMED CONSTRAINT, AND ONLY IF IT IS THE ONE 106 LEFT.
-- An earlier draft dropped every check constraint on players whose
-- definition mentioned the column. That is a migration that quietly removes
-- validation nobody told it about: a later rule on the same column -- "not
-- blank", "only a man in the eleven", anything a hotfix adds by hand -- would
-- disappear without a line of output. So this one reads the definition of
-- `players_instruction_check` first and compares it to 106's, character for
-- character:
--
--   found 106's constraint    replace it (the only case that changes anything)
--   found this one already    say so and stop; re-running is harmless
--   found something else      RAISE, change nothing, and let a person look
--   found nothing at all      RAISE, change nothing
--
-- Refusing is the point. An unexpected definition means the database is not
-- in the state this migration was written against, and the safe move is to
-- stop with the column still guarded rather than to guess.
--
-- IT IS ONE STATEMENT. The read, the drop and the add are inside a single DO
-- block, so they are one atomic unit however the file is run: there is no
-- moment at which `players.instruction` is unguarded, and a failure in the
-- add leaves 106's constraint exactly where it was.

do $$
declare
  found text;
  -- 106: alter table players add column if not exists instruction text
  --        check (instruction is null or instruction in ('behind', 'hold'));
  -- as pg_get_constraintdef renders it:
  was constant text :=
    'CHECK (((instruction IS NULL) OR (instruction = ANY (ARRAY[''behind''::text, ''hold''::text]))))';
  -- what this migration leaves behind, in the same rendering:
  wanted constant text :=
    'CHECK (((instruction IS NULL) OR (instruction = ANY (ARRAY[''behind''::text, ''hold''::text, ''press''::text, ''bringout''::text]))))';
begin
  select pg_get_constraintdef(oid) into found
    from pg_constraint
   where conrelid = 'public.players'::regclass
     and contype = 'c'
     and conname = 'players_instruction_check';

  if found is null then
    raise exception
      'players_instruction_check is not on public.players. 107 widens the '
      'constraint 106 created and will not invent one. Nothing changed.';
  end if;

  if found = wanted then
    raise notice '107 has already been applied; the constraint is as it should be. Nothing changed.';
    return;
  end if;

  if found <> was then
    raise exception
      'players_instruction_check is not what 106 left. Expected %, found %. '
      'Refusing to replace validation this migration does not recognise. '
      'Nothing changed.', was, found;
  end if;

  alter table players drop constraint players_instruction_check;

  alter table players add constraint players_instruction_check
    check (instruction is null or instruction in ('behind', 'hold', 'press', 'bringout'));
end $$;

-- READ IT BACK (both lines should be true):
--   select pg_get_constraintdef(oid) like '%bringout%' as widened
--     from pg_constraint where conname = 'players_instruction_check';
--   select count(*) = 0 as none_set from players where instruction is not null;
