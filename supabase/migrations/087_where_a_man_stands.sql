-- Tactix FM — where a man stands on the pitch
--
-- READS NOTHING, CHANGES NOBODY. One nullable column with no default and no
-- backfill, and one function. Every existing row keeps a NULL, and every
-- club's pitch is drawn exactly as it is drawn today until its manager
-- rearranges one himself.
--
-- WHY IT IS NEEDED. A manager picked his 83-rated centre-back and his
-- 70-rated centre-back, pressed Swap Players, and neither of them moved
-- (Ola, 9 November, with a recording). The only thing the game stored about
-- a man's place was players.plays -- what he PLAYS -- and two centre-backs
-- both play CB. There was nothing in the database that could tell the two
-- apart, so the swap had nothing to write and the pitch, drawn from what
-- they play, came back identical. The same was true of two strikers, two
-- full-backs, and any other pair of the same position.
--
-- IT IS A DRAWING, NOT A TEAM SHEET. The match engine never reads this
-- column and never will: it reads `plays`, through slotFit and through
-- which line a man is counted in. A swap of two centre-backs changes
-- neither, so it cannot change a result -- left against right is worth
-- exactly nothing in a match, as it has always been.

alter table players add column if not exists pitch_slot smallint
  check (pitch_slot is null or (pitch_slot >= 0 and pitch_slot <= 10));

comment on column players.pitch_slot is
  'Which place in the formation he is drawn in, 0-10. Presentation only: '
  'the match engine reads plays, never this. NULL means "work it out".';

-- ---------------------------------------------------------------------------

-- WHY THE WRITE IS A FUNCTION AND NOT A LOOP OF UPDATES (Ola, 9 November,
-- reviewing the first version: "Save the complete arrangement atomically, so
-- either all requested locations are stored or none are").
--
-- It was eleven separate updates from the route, each unchecked, after a
-- validation the route did itself. Any one of them could fail and leave a
-- side half-arranged -- two men in one place, or one man in two -- with the
-- page reporting "Saved". One statement in one function is one transaction:
-- all eleven move or none do.
--
-- IT CHECKS BEFORE IT WRITES, and the checks are the ones that make an
-- arrangement meaningful rather than merely well-formed:
--
--   * every player named is in THIS club's Starting XI
--   * every man in that eleven is named -- a partial arrangement is not a
--     drawing, and placeOnPitch would discard it anyway
--   * no player named twice, no place used twice
--   * every place is a real one, 0 to 10
--
-- Each failure raises a BAD_PLACES exception with its own wording, so the
-- route can tell the manager which rule he broke rather than "could not
-- save". The route checks the same things first, so these are a backstop
-- against a caller that does not -- but they are the ones that hold.

create or replace function set_pitch_slots(p_club_id uuid, p_places jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_xi      integer;
  v_rows    integer;
  v_players integer;
  v_slots   integer;
  v_offpitch integer;
  v_mine    integer;
  v_written integer;
begin
  if p_places is null or jsonb_typeof(p_places) <> 'array' then
    raise exception 'BAD_PLACES: that is not an arrangement.';
  end if;

  select count(*) into v_xi
    from players
   where club_id = p_club_id
     and squad_role = 'Starting XI';

  with given as (
    select (e->>'playerId')::uuid as player_id, (e->>'slot')::int as slot
      from jsonb_array_elements(p_places) e
  )
  select count(*),
         count(distinct player_id),
         count(distinct slot),
         count(*) filter (where slot is null or slot < 0 or slot > 10),
         count(*) filter (
           where player_id in (select id from players
                                where club_id = p_club_id
                                  and squad_role = 'Starting XI'))
    into v_rows, v_players, v_slots, v_offpitch, v_mine
    from given;

  if v_offpitch > 0 then
    raise exception 'BAD_PLACES: that is not a place on the pitch.';
  end if;
  if v_rows <> v_players then
    raise exception 'BAD_PLACES: a player was given two places.';
  end if;
  if v_rows <> v_slots then
    raise exception 'BAD_PLACES: two players cannot stand in the same place.';
  end if;
  if v_mine <> v_rows then
    raise exception 'BAD_PLACES: one of those players is not in your Starting XI.';
  end if;
  if v_rows <> v_xi then
    raise exception 'BAD_PLACES: an arrangement must place all % of your eleven, not %.',
      v_xi, v_rows;
  end if;

  -- One statement, so eleven men move together or not at all.
  update players p
     set pitch_slot = g.slot
    from (
      select (e->>'playerId')::uuid as player_id, (e->>'slot')::int as slot
        from jsonb_array_elements(p_places) e
    ) g
   where p.id = g.player_id
     and p.club_id = p_club_id;
  get diagnostics v_written = row_count;

  -- And nobody outside the eleven holds a place. A man dropped to the bench
  -- with a place still against his name would be pinned to it the next time
  -- he was picked; this is the same blanket clear the route already does for
  -- `plays` and `push`, in the same transaction as the write above.
  update players
     set pitch_slot = null
   where club_id = p_club_id
     and squad_role <> 'Starting XI'
     and pitch_slot is not null;

  return v_written;
end;
$$;

revoke all on function public.set_pitch_slots(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.set_pitch_slots(uuid, jsonb) to service_role;

comment on function public.set_pitch_slots(uuid, jsonb) is
  'Store a club''s whole pitch arrangement in one transaction, or none of it. '
  'Presentation only: the match engine never reads pitch_slot.';
