-- RELEASE DAY FOR 110 -- read-only. Run this on PRODUCTION on the day, and
-- read it before you paste anything that writes.
--
-- NOT A MIGRATION. One statement, one grid, every row a select.
--
-- =====================================================================
-- WHY THIS EXISTS SEPARATELY FROM 110_PREFLIGHT.sql
--
-- The preflight of 20 November is a CAPTURE: it took production's ten
-- function bodies so the rollback could be built from them, and that file is
-- preserved as 110_CAPTURE_PRODUCTION.csv. It also happened to read three
-- things that are TRUE ONLY AT THE MOMENT IT RAN:
--
--     which squads were at 28          (three were)
--     whether any pending cash offer would be refused  (none would)
--     what was live                    (six matches were)
--
-- Those are not facts about the migration. They are facts about a Friday
-- afternoon. Reusing them on release day would be reporting a reading as a
-- measurement -- exactly the mistake this project keeps finding, most
-- recently in a release note that claimed a rollback had been run end to end
-- when only its drops had.
--
-- So: this file re-reads them, and nothing else. It does NOT re-capture the
-- function bodies, because that is a separate decision (see the last section).
--
-- WHAT TO DO WITH THE ANSWERS
--
--   live_or_in_progress must be 0.  110 takes locks on match rows, scheduled
--                                   ones included. Applying it mid-round makes
--                                   kickoffs wait on the transaction. Matches
--                                   run in 6-minute batches; wait for the gap.
--
--   squads_at_28        tell those managers. They lose the straight cash
--                       purchase the moment 110 lands. Lending somebody out
--                       does NOT make room -- squad_load counts a lent player
--                       at his parent throughout, which is the reserved
--                       return place -- so the way down from 28 is to sell or
--                       release.
--
--   offers_now_refused  expect 0. If it is not 0, those offers were made
--                       under the old rule and will fail after the new one.
--                       Tell those managers, or let the offers settle first.
--
--   bodies_changed      THE ONE THAT STOPS THE RELEASE. If any of the ten
--                       differs from the capture, the rollback in
--                       110_ROLLBACK_PRODUCTION.sql is a rollback to the
--                       wrong body. Re-run 110_PREFLIGHT.sql, regenerate with
--                       sim/capture-verify.ts --write, and re-rehearse before
--                       going any further.

with
/* ---------------------------------------------------------------------
   THE SETTLED WINDOW, computed once.

   Three conditions, not one. An earlier version of this file asked only
   whether anything was live, which passes in the SIX-MINUTE GAP BETWEEN
   BATCHES -- a round plays five matches every six minutes, so "nothing
   live" is true for a few seconds roughly ten times an hour, with the next
   five kickoffs moments away. Applying 110 there takes locks on match rows
   that the next batch's kickoff claim needs.

   So:
     live_or_in_progress   0. 'in_progress' is the moment between the claim
                           and the save, which is just as much men on a
                           pitch -- replace_squad has counted both since
                           chat 59.
     overdue_unplayed      0. `status='scheduled'` with `match_date` in the
                           past, which is sim/match-health.ts's definition.
                           A fixture that should have kicked off and did not
                           means the scheduler is behind, and the round is
                           not over however quiet it looks.
     minutes_to_next       25 or more. Long enough to paste, read, and stop
                           if the reading is wrong.

   The cards-and-suspensions release used 45 minutes for the same rule,
   because that was a staged activation across two sittings. This is one
   paste in one transaction. 25 is what Ola set for it.
   --------------------------------------------------------------------- */
w as (
  select
    (select count(*) from matches
      where status in ('live','in_progress'))::int as live_now,
    (select count(*) from matches
      where status = 'scheduled' and match_date < now())::int as overdue,
    (select min(match_date) from matches
      where status = 'scheduled' and match_date > now()) as next_off
),
wv as (
  select w.*,
    case when w.next_off is null then null
         else floor(extract(epoch from (w.next_off - now())) / 60)::int
    end as mins
    from w
),
spliced(name, md5_lf) as (values
  -- from 110_CAPTURE_PRODUCTION.csv, 2026-11-20 15:05:10.563492+00
  ('buy_player',       'e84de85257bae572f5b2eb1047e33aca'),
  ('complete_offer',   '897d093f08357c5d72a3971dfe505c82'),
  ('make_offer',       '14316b4ce73ced87640b64a300a47be1'),
  ('offer_for_star',   '1872d1a70da234324d76d94297e5e6b8'),
  ('player_state',     'fc88d2a3e4c05b0736cd0b2796cbddd9'),
  ('promote_prospect', '379def8b32f41ea6394ead167f6c9cdb'),
  ('replace_squad',    '097ab82b2e8ea87795e4b4f2ec946cf5'),
  ('respond_offer',    'fc69c645134875e553a639c3048d832d'),
  ('sell_player',      '35991a0d25c32dfb606dfba24bac1628'),
  ('set_not_for_sale', 'f65ed1e955d2fa59ba6eab4b06999019')
),
rows_out as (
  select 1 as seq, 'read at (UTC)' as item, now()::text as value,
         'every row below is as of this instant' as what_to_do
  union all
  select 1, 'read at (WAT)',
         to_char(now() at time zone 'Africa/Lagos', 'Dy DD Mon HH24:MI:SS'),
         'the clock the managers are on'

  /* --------------------------------------------------------- the window */
  union all
  select 2, 'window: live or in_progress', wv.live_now::text,
         case when wv.live_now = 0 then 'clear'
              else 'HOLD -- men are on a pitch' end
    from wv
  union all
  select 2, 'window: overdue unplayed', wv.overdue::text,
         case when wv.overdue = 0 then 'clear'
              else 'HOLD -- a fixture that should have kicked off has not,'
                || ' so the round is not over however quiet it looks' end
    from wv
  union all
  select 2, 'window: next kickoff (UTC)',
         coalesce(wv.next_off::text, 'NO FUTURE FIXTURE SCHEDULED'),
         case when wv.next_off is null
              then 'a reported state, not a missing value: nothing is about'
                || ' to kick off. Check whether the season is played out and'
                || ' a rollover is due before reading this as clear air.'
              else 'the thing the 25 minutes is measured to' end
    from wv
  union all
  select 2, 'window: next kickoff (WAT)',
         coalesce(to_char(wv.next_off at time zone 'Africa/Lagos',
                          'Dy DD Mon HH24:MI'), 'none'),
         '' from wv
  union all
  select 2, 'window: minutes to next kickoff',
         coalesce(wv.mins::text, 'n/a -- no future fixture'),
         case when wv.next_off is null then 'nothing to wait for'
              when wv.mins >= 25 then 'clear -- 25 or more required'
              else 'HOLD -- 25 required. This is the gap between batches:'
                || ' a round plays five matches every six minutes, so'
                || ' "nothing live" is true for seconds at a time with the'
                || ' next five kickoffs moments away.' end
    from wv
  union all
  select 2, '>>> WINDOW VERDICT',
         case when wv.live_now > 0
                then 'HOLD -- ' || wv.live_now || ' live or in progress'
              when wv.overdue > 0
                then 'HOLD -- ' || wv.overdue || ' overdue unplayed'
              when wv.next_off is null
                then 'OPEN -- but NO FUTURE FIXTURE is scheduled; read that'
                  || ' row before treating this as clear air'
              when wv.mins < 25
                then 'HOLD -- only ' || wv.mins || ' min to the next kickoff'
              else 'OPEN -- ' || wv.mins || ' min of clear air'
         end,
         'nothing is pasted that writes unless this says OPEN'
    from wv
  union all
  select 3, 'squads_at_28', c.name || ' (' ||
         (select count(*) from players p where p.club_id = c.id)::text || ')',
         'tell this manager: no straight cash purchase after 110. Selling or'
         || ' releasing is the way down -- lending does NOT free a place.'
    from clubs c
   where (select count(*) from players p where p.club_id = c.id) >= 28
  union all
  select 3, 'squads_at_28', '(none)', 'nothing to tell anybody'
   where not exists (select 1 from clubs c
     where (select count(*) from players p where p.club_id = c.id) >= 28)
  union all
  select 4, 'offers_now_refused',
         o.id::text || ' ' || bc.name || ' <- ' || sc.name || ' for ' || o.fee,
         'this pending CASH offer would fail with SQUAD_FULL after 110'
    from offers o
    join clubs bc on bc.id = o.from_club_id
    join clubs sc on sc.id = o.to_club_id
   where o.status in ('pending','countered') and o.swap_player_id is null
     and (select count(*) from players p where p.club_id = o.from_club_id) >= 28
  union all
  select 4, 'offers_now_refused', '(none)',
         'nothing in flight breaks on the day'
   where not exists (select 1 from offers o
     where o.status in ('pending','countered') and o.swap_player_id is null
       and (select count(*) from players p
             where p.club_id = o.from_club_id) >= 28)
  union all
  /* THE GATE. Every one of the ten must read `unchanged since the capture`. */
  select 5, 'body: ' || s.name,
         case when p.oid is null then 'MISSING -- STOP'
              when md5(replace(p.prosrc, chr(13), '')) = s.md5_lf
                then 'unchanged since the capture'
              else 'CHANGED SINCE THE CAPTURE -- STOP' end,
         case when p.oid is not null
               and md5(replace(p.prosrc, chr(13), '')) = s.md5_lf
              then 'the captured rollback still matches what is running'
              else 'the rollback would restore the WRONG body. Re-run'
                || ' 110_PREFLIGHT.sql, regenerate with capture-verify'
                || ' --write, re-run rollback-rehearsal.' end
    from spliced s
    left join pg_proc p
      on p.proname = s.name and p.pronamespace = 'public'::regnamespace
  union all
  select 6, 'already_applied: 110 markers',
         (select count(*)::text from pg_proc
           where pronamespace='public'::regnamespace and prosrc like '%/* 110-%'),
         'MUST BE 0 before the apply, and 10 functions after it'
  union all
  select 6, 'already_applied: owner_club_id',
         (select count(*)::text from information_schema.columns
           where table_schema='public' and table_name='players'
             and column_name='owner_club_id'),
         'MUST BE 0 before the apply'
  union all
  select 7, 'for the record: transfer_window_open()',
         public.transfer_window_open()::text,
         'does not gate the apply -- 110 writes no game row'
  union all
  select 7, 'for the record: active season end_date',
         (select end_date::text from seasons where is_active),
         'loan_returns_at() will be 22:00 WAT on that week''s Sunday'
)
select seq, item, value, what_to_do from rows_out order by seq, item, value;

-- =====================================================================
-- ABOUT RE-CAPTURING THE BODIES
--
-- This file does not re-capture them; it only asks whether they have moved,
-- which is the cheaper question and the one that matters. If every row of
-- `bodies_changed` reads `unchanged since the capture`, then
-- 110_ROLLBACK_PRODUCTION.sql is still a rollback to what is running and the
-- rehearsal of 20 November still applies.
--
-- If any has changed, nothing below the capture is trustworthy any more:
-- re-run 110_PREFLIGHT.sql, regenerate the rollback with
-- sim/capture-verify.ts --write, and re-run sim/rollback-rehearsal.ts. The
-- anchors would need re-counting too -- capture-verify does that -- because a
-- hand-edited body is exactly how a splice anchor stops appearing once.
