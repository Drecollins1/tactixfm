-- ============================================================================
--  102  THE SQUAD PAGE WAITS FOR THE WHISTLE, AND FULL TIME IS ONE ACT
-- ============================================================================
--
--  TWO THINGS, and they are the same defect seen from both ends.
--
--  THE DEFECT. The full-time pass is two separate calls --
--  restore_lineups(), then apply_match_fatigue() -- made one after the other
--  from /api/simulate-due. Two calls are two transactions, and nothing held
--  the squad between them. Demonstrated on the bench in
--  sim/completion-waits.ts: restore_lineups returns 2, a complete and honest
--  success, a side is saved from the Squad page in the gap, and the man who
--  actually played gets no appearance while the man who did not is tired,
--  credited and injury-rolled. Reading restore_lineups' count protects
--  against a STALE SHEET. It was never going to protect against this.
--
--  And the door was open at all because set_lineup had no live-match guard,
--  while replace_squad (084) and complete_offer (050) both refuse outright.
--  084's reasoning applies here word for word -- the live engine re-reads the
--  Starting XI from `players` on every tick -- and was simply never applied
--  to this door.
--
--  SO: close the door, and make full time one act.
--
--  1. set_lineup REFUSES while that club has a match live, raising
--     MATCH_IN_PLAY exactly as replace_squad does. It locks the live rows
--     with `for update` first, so a save arriving while the whistle is being
--     processed WAITS for that pass and is then allowed, rather than racing
--     it or being refused. The guard is inside the function, in the same
--     transaction as the write it protects: a check in the API route would
--     be a different transaction and could go stale between the asking and
--     the writing. The route checks too, but only so the manager gets a
--     sentence instead of an error code.
--
--     THE PERMANENT ELEVEN AND BENCH ONLY. Tactics, positions, instructions
--     and substitutions keep working during a match, through their own
--     doors: make_sub, set_pitch_slots, set_sub_queue, and the formation and
--     tactic columns. Nothing below touches any of them.
--
--  2. apply_full_time(p_match) does the restoration and the fatigue IN ONE
--     TRANSACTION, and requires restore_lineups to report back every side
--     that has an eleven recorded. If the restoration is short, or either
--     step raises, the whole thing rolls back: no half-restored squad, no
--     fatigue on the wrong men, and the fixture stays live with
--     fatigue_applied still false, to be retried on the next tick. Because
--     it is one transaction, the row locks restore_lineups takes on those
--     players are still held when the fatigue statement reads them -- which
--     is what actually closes the gap, rather than hoping nothing arrives in
--     the middle.
--
--  WHAT IS NOT CHANGED. restore_lineups and apply_match_fatigue are called,
--  not rewritten; both keep their own guards and their own once-only claims.
--  finish_matches is 101's business and is not touched here. No history is
--  altered: this decides what may happen from now on, and NOTHING here
--  discards a selection a manager has already saved.
--
--  PRODUCTION'S OWN TEXT. The capture of 13 November 2026 13:31:20 UTC
--  (.release/wsqkmdopnqsipteswngx-finish-matches-before.sql) confirmed that
--  production's restore_lineups is 082's to the executable line, so the
--  per-side count this relies on means there what it means on paper. The
--  bench runs a pre-082 copy with no squad checks at all, which is a fact
--  about the bench and not about production; sim/completion-waits.ts
--  installs 082's and puts the bench's own back.
--
--  set_lineup's body below is 095's, taken from that file rather than
--  retyped, with the declare block gaining one variable and the body gaining
--  one guard. The suspension policy 095 settled -- a banned man may be
--  picked, because he may play a friendly, and the fixture is what keeps him
--  out of a league match -- is carried over untouched.
--
--  ACTIVATION. In a settled match-free window, with nothing live and nothing
--  scheduled that is already due. Round 25 ran in 6-minute batches from
--  09:00 to 09:54 UTC and round 26 from 11:00, so the window is between
--  rounds and not inside one.
-- ============================================================================

create or replace function public.set_lineup(p_club_id uuid, p_xi uuid[], p_bench uuid[])
returns integer
language plpgsql
set search_path = public
as $$
declare
  v_count integer;
  v_n     integer;
  v_sus   text;
  v_live  integer;
begin
  /**
   * NOT WHILE THEY ARE PLAYING (102).
   *
   * This is the permanent eleven and the permanent bench. The live engine
   * re-reads the Starting XI from `players` on every tick, so writing a new
   * one in the middle of a match is an uncontrolled substitution -- which is
   * exactly why 084 refuses replace_squad while a match is live. The same
   * reasoning was never applied to this door, and that is the hole: a side
   * saved here between full time and the fatigue pass moved the appearance,
   * the tired legs and the injury roll onto men who never played.
   *
   * LOCKED, NOT MERELY LOOKED AT. `for update` makes this wait for a
   * full-time pass that is already running rather than race it, and the
   * count is re-read afterwards -- so a save arriving while the whistle is
   * being processed is held for a moment and then ALLOWED, not refused, and
   * not let through in front of it. A check in the API route could not do
   * this: it would be a different transaction, and the answer could go stale
   * between the asking and the writing.
   *
   * Tactics, positions, instructions and substitutions are untouched. They
   * are the manager's business DURING a match and go through their own
   * doors: make_sub, set_pitch_slots, set_sub_queue, and the formation and
   * tactic columns.
   */
  perform 1 from matches
   where status in ('live', 'in_progress')
     and (home_club_id = p_club_id or away_club_id = p_club_id)
   for update;

  select count(*) into v_live
    from matches
   where status in ('live', 'in_progress')
     and (home_club_id = p_club_id or away_club_id = p_club_id);

  if v_live > 0 then
    raise exception 'MATCH_IN_PLAY';
  end if;

  -- exactly 11, no repeats
  if coalesce(array_length(p_xi, 1), 0) <> 11
     or (select count(distinct x) from unnest(p_xi) as x) <> 11 then
    raise exception 'BAD_LINEUP: the Starting XI must be 11 different players';
  end if;

  -- all 11 must belong to this club
  select count(*) into v_count from players where club_id = p_club_id and id = any(p_xi);
  if v_count <> 11 then
    raise exception 'BAD_LINEUP: a Starting XI player is not in this club';
  end if;

  -- exactly one goalkeeper
  select count(*) into v_count from players
   where club_id = p_club_id and id = any(p_xi) and position = 'GK';
  if v_count <> 1 then
    raise exception 'BAD_LINEUP: the Starting XI needs exactly one goalkeeper';
  end if;

  -- bench: at most 7, all in this club, none also in the XI
  if coalesce(array_length(p_bench, 1), 0) > 7
     or exists (select 1 from unnest(p_bench) as b where b = any(p_xi)) then
    raise exception 'BAD_LINEUP: bad bench';
  end if;

  select count(*) into v_count from players where club_id = p_club_id and id = any(p_bench);
  if v_count <> coalesce(array_length(p_bench, 1), 0) then
    raise exception 'BAD_LINEUP: a bench player is not in this club';
  end if;

  /**
   * A SUSPENDED MAN MAY NOW BE PICKED, because he may play a FRIENDLY.
   *
   * 091 refused any eleven or bench containing him. That was my reading of
   * a policy that only ever said friendlies neither generate nor serve a
   * ban, and Ola has now decided the other way: a league suspension keeps
   * him out of LEAGUE matches, not out of football.
   *
   * This function cannot tell the difference, because it is squad-wide:
   * one squad_role per player, no fixture to ask about. So the refusal
   * cannot live here at all. What enforces the ban is the fixture itself:
   *
   *   cover_suspensions   takes him out before a LEAGUE kickoff, and
   *                       playMatch's backstop skips a friendly
   *   make_sub etc.       refuse to bring him on in a LEAGUE match only
   *   apply_match_discipline  serves and imposes nothing for a friendly
   *
   * So his saved side stands, and the game corrects it for him on league
   * day -- announced by the usual notice. The squad screen says
   * "Suspended -- league matches only" so the correction is not a
   * surprise.
   *
   * v_sus is kept in the declarations: it costs nothing and the next
   * person to read this will want to know the variable was not the thing
   * that was removed.
   */

  -- one statement: every player's role changes together or not at all
  update players
     set squad_role = case
                        when id = any(p_xi)    then 'Starting XI'
                        when id = any(p_bench) then 'Bench'
                        else 'Reserve'
                      end
   where club_id = p_club_id;
  get diagnostics v_n = row_count;

  return v_n;
end;
$$;

revoke all on function public.set_lineup(uuid, uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.set_lineup(uuid, uuid[], uuid[]) to service_role;

-- ------------------------------------------------- full time, as a single act
--
-- The caller hands over one match and gets back one answer. Everything in
-- here is one transaction, so either the squads go back AND the minutes are
-- counted, or neither happens and the fixture is exactly as it was.
--
-- WHY THE COUNT IS CHECKED RATHER THAN THE ERROR. restore_lineups does not
-- raise when a side's snapshot has gone stale -- it SKIPS that side, returns
-- normally, and leaves the squad standing as it is. A skipped side would mean
-- tiring and crediting whoever is in the XI now. So the test is not "did it
-- fail" but "did it put back every side that has an eleven recorded".
--
-- A FIXTURE WITH NO SHEET AT ALL is not held up by this: v_sides is 0, there
-- is nothing to restore, and the fatigue runs on its own exactly as it did
-- before. That is the pre-009 shape, and 100's own fallbacks cover it.
create or replace function public.apply_full_time(p_match uuid)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_m        matches%rowtype;
  v_sides    integer := 0;
  v_restored integer := 0;
  v_fatigue  jsonb;
begin
  -- the match row is taken first and held, so two ticks cannot both do this
  select * into v_m from matches where id = p_match for update;
  if not found then
    raise exception 'NO_MATCH';
  end if;

  -- How many sides actually have an eleven recorded. jsonb_array_length
  -- raises on anything that is not an array, so the type is asked first --
  -- SQL does not promise to stop evaluating an AND once it is false.
  --
  -- Counted in ONE select rather than two IFs, and that is not a flourish:
  -- `if case when ... then ... end then` does not parse, because plpgsql
  -- ends the IF's condition at the first THEN it sees and finds the CASE's
  -- own. Caught by the bench refusing to create the function.
  -- The CASEs are NESTED, not joined with AND, for the reason 100's header
  -- sets out: an AND does not promise to stop once it is false, so
  -- jsonb_array_length could still be handed a thing that is not an array.
  select (case when jsonb_typeof(v_m.lineup_before -> 'home' -> 'xi') = 'array'
               then case when jsonb_array_length(v_m.lineup_before -> 'home' -> 'xi') > 0
                         then 1 else 0 end
               else 0 end)
       + (case when jsonb_typeof(v_m.lineup_before -> 'away' -> 'xi') = 'array'
               then case when jsonb_array_length(v_m.lineup_before -> 'away' -> 'xi') > 0
                         then 1 else 0 end
               else 0 end)
    into v_sides;

  if v_sides > 0 then
    v_restored := restore_lineups(p_match);
    if v_restored < v_sides then
      -- rolls back the restoration as well: a half-restored squad is worse
      -- than an unrestored one, because it looks finished
      raise exception 'LINEUP_NOT_RESTORED: % of % side(s) went back',
        v_restored, v_sides;
    end if;
  end if;

  v_fatigue := apply_match_fatigue(p_match);

  return jsonb_build_object(
    'ok', true,
    'sides', v_sides,
    'restored', v_restored,
    'fatigue', v_fatigue);
end;
$$;

revoke all on function public.apply_full_time(uuid) from public, anon, authenticated;
grant execute on function public.apply_full_time(uuid) to service_role;

comment on function public.apply_full_time(uuid) is
  'Full time as one transaction: put the kickoff elevens back, require every '
  'sheeted side to have gone back, then count the minutes. Either both or '
  'neither; a fixture that fails stays live for the next tick.';
