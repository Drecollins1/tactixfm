-- Tactix FM — where a man stands on the pitch
--
-- READS NOTHING, CHANGES NOBODY. One nullable column, no default, no
-- backfill: every existing row keeps a NULL and every club's pitch is drawn
-- exactly as it is drawn today until its manager rearranges one himself.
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
--
-- 0 to 10, because a side has eleven places. Which place each number means
-- depends on the formation, and the shape a side is stored with is the one
-- the page draws, so the two cannot come apart; an arrangement that does
-- not fit the eleven being drawn is ignored wholesale rather than patched
-- (lib/squadShape.ts, validSpots).

alter table players add column if not exists pitch_slot smallint
  check (pitch_slot is null or (pitch_slot >= 0 and pitch_slot <= 10));

comment on column players.pitch_slot is
  'Which place in the formation he is drawn in, 0-10. Presentation only: '
  'the match engine reads plays, never this. NULL means "work it out".';
