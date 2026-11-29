/*
  115_ROLLBACK.sql

  Tactix FM: put every renamed player back to the name he had.

  WHO RUNS IT: Ola, in the Supabase SQL editor.
  WHICH PROJECT: whichever one the renames were run on -- the bench
    (zmbyehqbmvbooxrhxhkw) or PRODUCTION (wsqkmdopnqsipteswngx).
  WHAT IT DOES: WRITES. It updates players.name and nothing else, for exactly
    the rows named in player_name_changes, and then reports what it did.

  It needs no plan file, no CSV and no knowledge of what the new names were:
  the mapping is in the table. Running it twice is harmless -- the second run
  finds every name already back and reports 0.

  SET THE BATCH FIRST, on the line below. One batch at a time, deliberately:
  undoing "everything that was ever renamed" is almost never what is wanted,
  and a typo should not be able to do it.
*/

begin;

create temporary table _undo on commit drop as
with target as (
  select c.player_id, c.old_name, c.new_name, c.batch
    from public.player_name_changes c
   where c.batch = 'repetition-cleanup-2026-11-29'   -- <<< the batch to undo
)
select t.player_id, t.old_name, t.new_name, p.name as name_now,
       case
         when p.id is null                then 'player is gone'
         when p.name = t.old_name         then 'already back'
         when p.name = t.new_name         then 'will be put back'
         else 'CHANGED SINCE -- left alone'
       end as verdict
  from target t
  left join public.players p on p.id = t.player_id;

/*
  ONLY THE ROWS THAT STILL CARRY THE NAME THIS RUN GAVE THEM.

  If a player has been renamed again since, by a later batch or by hand, his
  current name is neither the old nor the new one and this leaves him alone
  rather than guessing. That is the whole reason for the verdict column: an
  undo that quietly overwrote a later change would be worse than no undo.
*/
update public.players p
   set name = u.old_name
  from _undo u
 where p.id = u.player_id
   and u.verdict = 'will be put back';

select verdict, count(*) as players
  from _undo
 group by verdict
 order by 1;

/* the rows that were NOT put back, named, so nothing is silent */
select player_id, name_now, old_name, new_name, verdict
  from _undo
 where verdict in ('CHANGED SINCE -- left alone', 'player is gone')
 order by name_now;

commit;

/*
  The records in player_name_changes are LEFT IN PLACE. They are the history
  of what happened, including the undo; deleting them would make the next
  question -- "did we rename him and change our minds, or never rename him?"
  -- unanswerable.
*/
