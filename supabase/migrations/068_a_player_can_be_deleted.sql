-- 068_a_player_can_be_deleted.sql
--
-- A CLUB COULD NOT BE CLAIMED IF ANY OF ITS PLAYERS HAD EVER BEEN SOLD.
--
-- Ola, 18 Oct, with a screenshot from somebody trying to sign up:
--
--   Could not save your squad: update or delete on table "players"
--   violates foreign key constraint "transfers_player_id_fkey" on
--   table "transfers".
--
-- replace_squad throws away the club's generated squad and inserts the
-- 25 the new manager picked:
--
--   delete from players where club_id = p_club_id;
--
-- Computer clubs trade players in every transfer window, so any of those
-- 25 who has ever been bought or sold has a row in transfers, and
-- transfers_player_id_fkey -- NO ACTION -- refuses the delete. The whole
-- signup rolls back and the manager cannot start.
--
-- IT GETS WORSE WITH TIME, which is what makes it worth fixing properly
-- rather than working around. Every window moves more players, so more
-- clubs become unclaimable. Measured tonight: 8 of the 64 free clubs,
-- 13%, already cannot be claimed by anyone. 313 players carry transfer
-- history.
--
-- AND IT IS NOT ONLY SIGNUPS. The rollover drops the computer clubs a
-- shrinking league no longer needs, players first:
--
--   delete from players where club_id = any(v_delete_clubs);   -- 004
--
-- which hits the same constraint. It has not bitten yet because the
-- clubs dropped so far happened to hold nobody who had been transferred.
-- That is luck, not design, and it fails the first time the luck runs
-- out -- in the middle of the one job that must not fail.
--
-- THE CONSTRAINT STATES A RULE THAT IS NOT TRUE HERE. "A player who has
-- been transferred may never be deleted" would be right for an audit
-- ledger. transfers is not one: app/api/dashboard reads it for signings
-- and retirements in a FORTY-EIGHT HOUR window and nothing else reads it
-- at all. When a player ceases to exist -- thrown away at signup, or
-- dropped with his club at the rollover -- the news that he once moved
-- ceases to mean anything, and keeping it only to block the delete is
-- the tail wagging the dog.
--
-- So the rule becomes: delete a player, and the record of his moves goes
-- with him. One statement, both paths, and nothing has to remember to
-- tidy up first.
--
-- transfers.swap_with is already ON DELETE SET NULL and offers.swap_player_id
-- is already CASCADE; this is the one that was left on NO ACTION. The
-- three were listed from information_schema before this was written, so
-- the set is complete and not a guess.

alter table public.transfers
  drop constraint transfers_player_id_fkey;

alter table public.transfers
  add constraint transfers_player_id_fkey
  foreign key (player_id) references public.players(id)
  on delete cascade;

-- NOTHING IS DELETED BY THIS FILE. It changes what happens on a FUTURE
-- delete and touches no row today.
--
-- Check afterwards -- player_id should now read CASCADE:
--
--   select tc.table_name, kcu.column_name, rc.delete_rule
--     from information_schema.table_constraints tc
--     join information_schema.key_column_usage kcu
--       on kcu.constraint_name = tc.constraint_name
--     join information_schema.referential_constraints rc
--       on rc.constraint_name = tc.constraint_name
--     join information_schema.constraint_column_usage ccu
--       on ccu.constraint_name = tc.constraint_name
--    where tc.constraint_type = 'FOREIGN KEY' and ccu.table_name = 'players';
