/*
  NAME_REFERENCES.sql  --  READ ONLY. Nothing is written, created, altered or
  deleted. One SELECT, one exportable result.

  WHO RUNS IT: Ola, in the Supabase SQL editor.
  WHICH PROJECT: PRODUCTION, wsqkmdopnqsipteswngx. (It is also run on the
    bench first, by sim/read-sql-on-bench.ts, inside a read-only transaction.)
  WHAT IT DOES: reads only, and answers one question --

      IF A PLAYER'S NAME CHANGES, WHAT ELSE IN THE DATABASE NOTICES?

  There are three kinds of answer and they want different things.

  1. HISTORY -- a name copied into a row when it was written, so that the row
     still reads correctly after the player is gone: loans.player_name,
     market_log.player_name, transfers.swap_with_name, the `player` field
     inside matches.commentary, and the wording of notifications. All of it
     MUST be left exactly as it is. A rename does not rewrite the past.

  2. AN ACTIVE ACTION -- something in flight that has to go on meaning the
     same man tomorrow: a pending offer, a shortlist entry, a live loan, the
     lineup of a match being played. Every one of these must identify him by
     ID rather than by name, or a rename would break it.

  3. A TRIGGER -- anything the database itself runs when players is updated.
     A rename is the first UPDATE to players.name this game has ever done, so
     what fires on it has never been exercised.

  The counts below are the evidence for 1 and 2. The last section lists every
  trigger on players, which is the evidence for 3, and it is read from the
  catalogue rather than from the migrations -- some database objects here were
  made by hand and have no migration file.
*/

with
active as (
  select 1 as ord, 'ACTIVE' as sect, 'pending offers' as item,
         (select count(*)::text from public.offers where status = 'pending') as value,
         'offers.player_id is a uuid and there is no name column: a rename '
         'cannot touch them' as note
  union all
  select 2, 'ACTIVE', 'shortlist entries',
         (select count(*)::text from public.shortlists),
         'shortlists.player_id, a uuid. No name stored.'
  union all
  select 3, 'ACTIVE', 'loans not yet finished',
         (select count(*)::text from public.loans
           where status in ('pending', 'accepted')),
         'the LOAN is followed by loans.player_id. loans.player_name beside '
         'it is the history copy and is left alone.'
  union all
  select 4, 'ACTIVE', 'players out on loan right now',
         (select count(*)::text from public.players
           where club_id is not null and owner_club_id is not null
             and owner_club_id <> club_id),
         'NEVER RENAMED. Counted in the squad he is at AND the squad he goes '
         'back to, so neither gets a new name that clashes with his.'
  union all
  select 5, 'ACTIVE', 'matches in play',
         (select count(*)::text from public.matches
           where status in ('live', 'in_progress')),
         'lineup_before holds uuids (jsonb_array_elements_text -> took_part'
         '(jsonb, text, uuid)), so a lineup is by id'
  union all
  select 6, 'ACTIVE', 'matches with a lineup stored at all',
         (select count(*)::text from public.matches where lineup_before is not null),
         'same answer, for the ones already played'

  union all
  select 10, 'HISTORY -- LEAVE ALONE', 'loans.player_name',
         (select count(*)::text from public.loans where player_name is not null),
         'the name as it was on the day'
  union all
  select 11, 'HISTORY -- LEAVE ALONE', 'market_log.player_name',
         (select count(*)::text from public.market_log), ''
  union all
  select 12, 'HISTORY -- LEAVE ALONE', 'transfers.swap_with_name',
         (select count(*)::text from public.transfers where swap_with_name is not null),
         'added by 071 for exactly this reason'
  union all
  select 13, 'HISTORY -- LEAVE ALONE', 'notifications',
         (select count(*)::text from public.notifications),
         'title and body are sentences written on the day'
  union all
  select 14, 'HISTORY -- LEAVE ALONE', 'matches carrying commentary',
         (select count(*)::text from public.matches where commentary is not null),
         'each event has playerId AND player (the name then). 083/100 credit '
         'by id and fall back to the name only where no id was recorded.'
  union all
  select 15, 'HISTORY -- LEAVE ALONE', 'commentary events with NO playerId',
         (select coalesce(sum(n), 0)::text from (
            select count(*) as n
              from public.matches m,
                   lateral jsonb_array_elements(coalesce(m.commentary, '[]'::jsonb)) e
             where m.commentary is not null
               and e ? 'player'
               and coalesce(nullif(e->>'playerId', ''), '') = ''
          ) x),
         'credited by name where no id was recorded. In a match that has '
         'ALREADY been settled this is history and is never read again.'

  /* ---- the one thing that is not history yet --------------------------
     READ FROM THE SETTLEMENT FUNCTION, not from a guess about it.

     apply_match_fatigue claims a match with
         update matches set fatigue_applied = true where fatigue_applied = false
     and returns early if that found nothing. So the flag that says whether
     the goals have been awarded is fatigue_applied -- NOT the status. A
     match can be 'completed' with the tick still to run, and an earlier
     version of this query filtered on status and would have missed exactly
     that case.

     Then it credits:
         goals    where e->>'type' in ('goal','penalty_goal')
                  by nullif(e->>'playerId','') or else by e->>'player'
         assists  where e->>'type' = 'goal' and e->>'assist' <> ''
                  by nullif(e->>'assistId','') or else by e->>'assist'

     So each NAME is at risk against its OWN id, independently. An event
     with a named scorer and no playerId is at risk even when it carries an
     assistId, and the other way round. Requiring both ids to be absent --
     which this query used to do -- misses both of those. Nor does any
     other event type matter: an offside or a foul names a man and credits
     nobody. */
  union all
  select 20, 'NOT SETTLED YET', 'matches not yet credited (fatigue_applied false)',
         (select count(*)::text from public.matches
           where coalesce(fatigue_applied, false) = false),
         'the flag apply_match_fatigue itself claims the match with'
  union all
  select 21, 'NOT SETTLED YET', 'of those, carrying commentary',
         (select count(*)::text from public.matches
           where coalesce(fatigue_applied, false) = false and commentary is not null), ''
  union all
  select 22, 'NOT SETTLED YET', 'PENDING name-credited events in them',
         (select coalesce(count(*), 0)::text
            from public.matches m,
                 lateral jsonb_array_elements(coalesce(m.commentary, '[]'::jsonb)) e,
                 lateral (values
                   (case when e->>'type' in ('goal', 'penalty_goal')
                          and coalesce(nullif(e->>'playerId', ''), '') = ''
                         then nullif(e->>'player', '') end),
                   (case when e->>'type' = 'goal'
                          and coalesce(e->>'assist', '') <> ''
                          and coalesce(nullif(e->>'assistId', ''), '') = ''
                         then nullif(e->>'assist', '') end)
                 ) x(who)
           where coalesce(m.fatigue_applied, false) = false
             and m.commentary is not null
             and x.who is not null),
         'THIS IS THE NUMBER THAT MATTERS. A goal not yet credited that names '
         'its scorer, or an assist that names its provider, with no id of its '
         'own, would be awarded BY NAME when the tick runs. Rename that man '
         'first and the credit misses him. If this is 0, no attribution is '
         'pending on a name at all. The rename file refuses to run if any of '
         'these names a player it is about to rename.'
  union all
  select 23, 'NOT SETTLED YET', 'completed but not yet credited',
         (select count(*)::text from public.matches
           where status = 'completed' and coalesce(fatigue_applied, false) = false),
         'the case a status filter would have missed entirely'
)
select ord, sect, item, value, note from active
union all
select 100 + row_number() over (order by t.tgname),
       'TRIGGERS ON players',
       t.tgname,
       case when t.tgenabled = 'D' then 'DISABLED' else 'enabled' end,
       pg_get_triggerdef(t.oid)
  from pg_trigger t
 where t.tgrelid = 'public.players'::regclass
   and not t.tgisinternal
 order by 1;
