-- 046_old_swap_news.sql
--
-- THE SWAP THAT HAPPENED BEFORE 043 (chat 42).
--
-- 043 fixed complete_offer, so swaps from now on record themselves properly.
-- It could not reach backwards: the one swap already played out -- Da Newbreed
-- FC taking C. Chukwu from Enugu Wanderers, with O. Mensah and 20,000 coins
-- going the other way -- left two rows that each claimed 20,000 and neither of
-- which mentioned the exchange. So the news told the story twice and billed
-- the balance twice.
--
-- Da Newbreed paid, so Chukwu's row keeps the 20,000 and Mensah's drops to
-- nothing, which is what 043 would have written at the time. The figures come
-- from the offer itself (fee 20000, accepted), not from assumption.

-- C. Chukwu joining Da Newbreed: the balance was paid on this side
update public.transfers
   set swap_with = (
     select player_id from public.transfers
      where id = 'c085c9af-c6fd-4888-a5b2-c9d6f6973764'
   )
 where id = '85c9184a-d923-4f27-a542-d3ab9ad7e85d';

-- O. Mensah going the other way: Enugu paid no balance, so his row carries none
update public.transfers
   set swap_with = (
     select player_id from public.transfers
      where id = '85c9184a-d923-4f27-a542-d3ab9ad7e85d'
   ),
       price = 0
 where id = 'c085c9af-c6fd-4888-a5b2-c9d6f6973764';
