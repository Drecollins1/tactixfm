-- 045_repair_offer_fees.sql
--
-- REPAIRING DAMAGE I CAUSED (chat 42).
--
-- Verifying whether migration 044 had been applied, I probed the offers table
-- with the browser key. The read probe was fine. The write probe was not:
--
--   update offers set fee = 1 where id <> '00000000-...-0001'
--
-- An insert probe fails safely on a NOT NULL column, which is why the earlier
-- one did no harm. An update with a filter that matches every row does not
-- fail -- it writes. RLS was still off, so it wrote: fee = 1 on 137 of the
-- 139 offers, 22 of them still live.
--
-- WHAT THIS FIXES AND WHAT IT CANNOT
--
-- Accepted offers are recoverable exactly, because transfers recorded the
-- price that actually changed hands. Twelve of the thirteen match a single
-- transfer row one-for-one and are restored from it. The thirteenth
-- (C. Nwachukwu) has no matching transfer row and is left alone rather than
-- guessed at.
--
-- Live offers are not recoverable -- the fee was the only copy. So they are
-- expired rather than invented. All 22 were computer clubs bidding for
-- players at human clubs, and ai_offers_round makes two fresh bids per
-- simulation round, so correctly priced offers come back on their own within
-- a round or two. Expiring them also closes the real hazard: a manager
-- accepting one coin for a player.
--
-- The 102 rejected and expired rows keep fee = 1. Nothing reads them.
--
-- RUN 044 FIRST. This repairs the data; 044 closes the door that let me
-- through, and is the fix the security advisor actually asked for.

-- what was truly paid, where the transfer record is unambiguous
update public.offers o
   set fee = t.price
  from (
    select player_id, from_club_id, to_club_id, min(price) as price
      from public.transfers
     group by player_id, from_club_id, to_club_id
    having count(distinct price) = 1
  ) t
 where o.status = 'accepted'
   and o.fee = 1
   and t.player_id    = o.player_id
   and t.from_club_id = o.to_club_id      -- a transfer runs seller -> buyer,
   and t.to_club_id   = o.from_club_id;   -- an offer runs buyer -> seller

-- the live ones, which cannot be restored honestly
update public.offers
   set status = 'expired', decided_at = now()
 where status in ('pending', 'countered')
   and fee = 1;
