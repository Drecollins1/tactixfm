-- 075_a_frozen_plan_is_the_only_plan.sql
--
-- WHILE A ROLLOVER IS FROZEN, NO OTHER VERDICT MAY BE RECORDED.
--
-- Ola, reviewing the Stage 1 rollback plan: "The old rollover logic derives
-- promotion eligibility from the original match schedule. If those matches
-- have been partially deleted, reverting to the old code could produce
-- incorrect results. Do not treat a normal application revert as safe
-- mid-drain until that is proven."
--
-- He was right, and it is worse than a wrong answer -- it is a wrong answer
-- that commits. Reproduced in sim/partial-rollback.ts:
--
--   buildRolloverPlan judges a club eligible if its squad was picked before
--   the season's FIRST KICKOFF, which it reads from the matches the
--   rollover is deleting. Drain the first nineteen rounds and the earliest
--   surviving match is thirty-seven hours later, so a club that picked its
--   squad fifteen hours into the season -- ineligible, and not promoted --
--   reads as eligible and goes up. apply_rollover then commits it without
--   an error, the matches it would have been judged on are gone, and
--   season_results says eligible for good.
--
--   Sneakier still: with no matches deleted the first kickoff is right, and
--   with ALL of them deleted it falls back to season.start_date and comes
--   out right again. Only the PARTIAL case is wrong, which is exactly the
--   state a mid-drain revert leaves behind.
--
-- A written procedure is not enough, because the thing that would run is a
-- cron tick five minutes later and no human is involved. So the guard goes
-- where an application revert cannot reach it: the database.
--
-- WHAT THIS DOES. While rollover_plan holds a row for a season -- which is
-- to say while a rollover is in progress for it -- every season_results row
-- written for that season must match the frozen plan: same club, same
-- position, same outcome, same eligibility. Anything else aborts the
-- transaction, and apply_rollover is atomic, so a rollover built on deleted
-- evidence cannot commit at all.
--
-- WHY A TRIGGER AND NOT A CHANGE TO apply_rollover. apply_rollover is 230
-- lines; replacing it to add four would mean a second copy of it in the
-- repository, drifting from 004. This is thirty lines that touch nothing
-- else, and it guards the exact thing worth guarding: the recorded verdict.
--
-- WHEN IT DOES NOTHING. With no frozen plan there is no check, so the
-- Sunday contingency, a hand-run apply_rollover and every rollover before
-- 073 behave exactly as they always did. It engages only in the window it
-- exists for.

create or replace function public.season_results_match_frozen_plan()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare
  v_frozen jsonb;
begin
  select plan into v_frozen from rollover_plan where season_id = new.season_id;

  -- no rollover in progress for this season: nothing to disagree with
  if v_frozen is null then
    return new;
  end if;

  if not exists (
    select 1
      from jsonb_to_recordset(coalesce(v_frozen->'results', '[]'::jsonb))
        as r(club_id uuid, position integer, outcome text, eligible boolean)
     where r.club_id  = new.club_id
       and r.position = new.position
       and r.outcome  = new.outcome
       and r.eligible = new.eligible
  ) then
    /**
     * The message names the club and what was being claimed for it,
     * because the one thing that answered 25 October was a column with the
     * error text in it. Whoever reads this needs to know which verdict was
     * refused, not merely that one was.
     */
    raise exception
      'PLAN_DISAGREES_WITH_FROZEN: % claimed position % / % / eligible %, '
      'which is not what the frozen plan for this season decided. A rollover '
      'is in progress: apply the frozen plan instead of rebuilding one.',
      new.club_name, new.position, new.outcome, new.eligible;
  end if;

  return new;
end
$function$;

drop trigger if exists season_results_match_frozen_plan on public.season_results;

create trigger season_results_match_frozen_plan
  before insert on public.season_results
  for each row execute function public.season_results_match_frozen_plan();

revoke all on function public.season_results_match_frozen_plan() from public, anon, authenticated;
