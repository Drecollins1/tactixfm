# Player loans — the specification

Approved by Ola, 19 November 2026. This file replaces every earlier loan
proposal and consolidates the superseded sections into one authoritative
description. Where an earlier note disagrees with this file, this file is
right.

Implementation and bench testing are approved. **Production writes, migration
application, merge and deployment are not.**

---

## 1. The approved rules

1. **All leagues, tiers and divisions, both directions.** Bronze to Elite,
   Elite to Bronze, and across the two Bronze divisions.
2. **An optional one-off fee, including zero, paid atomically at acceptance.**
3. **Fee cap: the lower of 25% of the player's value and 25,000 coins,
   rounded DOWN to the nearest 500.** Revalidated at acceptance.
4. **No refunds for early return.** Disclosed before acceptance.
5. **A player with `no_fee` set can be loaned only for zero coins.**
6. **At most two active loans in and two out per club.**
7. **One successful loan agreement per pair of clubs per season, in either
   direction.** Returning early does not reset the allowance.
8. **A borrowed player may play against the club that owns him.**
9. **No selling, swapping, releasing or onward lending of a borrowed player.**
10. **Human-managed clubs only** when a loan is agreed.
11. **Duration: the remainder of the current season.** The existing transfer
    windows apply, including short Sunday loans. No minimum length. The actual
    return date is shown before acceptance.
12. **No recall by the owner. The borrower may return him early.**
13. **Parent ownership is preserved through manager changes and takeovers.**
14. **Loans are returned before a parent club is deleted, and the deletion is
    blocked if they are not.** A player is never silently gifted to the
    borrower.
15. **Wages are a separate task, after loans.** Nothing here depends on a
    recurring payment.

---

## 2. The data model

### 2.1 Two columns on `players`

```sql
alter table players
  add column owner_club_id uuid references clubs(id),   -- NO on-delete action
  add column loan_until    timestamptz;
```

`club_id` keeps its single meaning — **where he plays**. Every squad, lineup,
match, discipline, cover, readiness and market reader goes on reading it and
none of them changes. `owner_club_id` is null for a man at his own club, and
holds the owning club while he is away.

**The absence of an `ON DELETE` action is load-bearing.** It copies
`players_club_id_fkey`, which is also plain `NO ACTION`, so deleting a club
while one of its players points at it fails. That is rule 14: a parent club
with a loan still open cannot be deleted, and the rollover stops rather than
losing a player. The two alternatives were both rejected on evidence —
`cascade` (the style of `players_academy_club_id_fkey`) would delete a
borrowed player mid-week at the borrowing club, and `set null` would silently
make him the borrower's permanent property.

### 2.2 One table for the agreement

```sql
create table loans (
  id uuid primary key default gen_random_uuid(),
  player_id      uuid references players(id) on delete set null,
  owner_club_id  uuid references clubs(id)   on delete set null,
  borrow_club_id uuid references clubs(id)   on delete set null,
  season_id      uuid references seasons(id) on delete set null,
  fee integer not null default 0 check (fee >= 0),
  status text not null default 'pending'
    check (status in ('pending','accepted','refused','withdrawn','expired','returned')),
  player_name text, owner_club_name text, borrow_club_name text,
  proposed_at timestamptz not null default now(),
  expires_at  timestamptz not null,
  decided_at  timestamptz, returned_at timestamptz
);
```

| state | meaning |
|---|---|
| `pending` | proposed, not yet answered. `expires_at` is capped at the window close |
| `accepted` | live, or finished — with `players.owner_club_id` set while it is live |
| `refused` / `withdrawn` | answered, no loan |
| `expired` | nobody answered before the window shut |
| `returned` | he is home; `returned_at` records when |

**Why this table and not `offers`.** Seven deployed functions read `offers` —
`respond_offer`, `complete_offer`, `expire_offers`, `offers_left`,
`decide_offer_ai`, `ai_offers_round`, `judge_swap_offer` — and three triggers
fire on it. `notify_offer_sent` has no `WHEN` clause and its wording
hardcoded, so every loan proposal would tell the other manager *"A club have
bid 0 coins for him"*. `offers_not_for_sale` would raise or silently drop the
row, and `offer_dies_with_the_window` would rewrite `expires_at`. Reusing
`offers` means a `kind <> 'loan'` filter in all seven functions and leaves
fingerprints across the live sale path, which is the most load-bearing thing
in the game.

### 2.3 History survives deletion

This is the one place the loan tables and the live guard pull in opposite
directions, and they are separated deliberately.

- **The live guard is on `players`.** `owner_club_id` with no on-delete action
  blocks a parent deletion while a loan is open.
- **The history is in `loans`, with `on delete set null` and the three name
  columns.** A `name_the_loan` trigger copies the player's and both clubs'
  names in before insert, exactly as `name_the_transfer` does for transfers.
  So when the rollover deletes a club or a player, the loan row keeps who,
  from whom, to whom, for how much and when — as text — and the delete is not
  blocked by old history.

Every finished loan is also written into `transfers`: `transfer_type = 'loan'`
with `price = fee` when it starts, and `loan_return` with price 0 when he
comes home. `transfers` already survives club deletion the same way
(`on delete set null` on both club columns, names filled by its own trigger).

### 2.4 The two indexes that enforce rules 6 and 7

```sql
create unique index loans_one_live_per_player
  on loans (player_id) where status = 'accepted' and returned_at is null;

create unique index loans_one_per_pair_per_season
  on loans (least(owner_club_id, borrow_club_id),
            greatest(owner_club_id, borrow_club_id), season_id)
  where status in ('accepted','returned');
```

The second is the pair rule, and `least`/`greatest` is what makes it
**direction-blind**: A lending to B and B lending to A are the same pair.
Including `returned` in the predicate is what stops an early return resetting
the allowance.

---

## 3. Capacity, and the net change

Two counts. `owner_club_id` is null for a man at his own club, which is what
makes both one-liners:

```sql
squad_load(c) = count(club_id = c) + count(owner_club_id = c)
playable(c)   = count(club_id = c and owner_club_id is null)
```

`squad_load` is everyone the club must find a place for: the men at the club,
borrowed men included, plus its own men who are away. `playable` is the men
who can be fielded next week and cannot be taken away.

| event | `squad_load(parent)` | `squad_load(borrower)` | `playable(parent)` | `playable(borrower)` |
|---|---|---|---|---|
| loan out | **unchanged** | +1 | −1 | unchanged |
| return | **unchanged** | −1 | +1 | unchanged |

**Lending frees no place, and a return can never breach the ceiling, because
the ceiling counted him the whole time.** That is the reserved capacity — it
is arithmetic, not a separate mechanism, and it needs no exception in the
return path.

### 3.1 The ceiling is a net check, not a count

Every acquisition door must ask whether the squad grows, not whether it is
full:

| door | net change | check |
|---|---|---|
| `buy_player`, `offer_for_star` | +1 | `squad_load(buyer) < 28` |
| `promote_prospect` | +1 | `squad_load(club) < 28` |
| `complete_offer`, straight deal | buyer +1, seller −1 | `squad_load(buyer) < 28` and `playable(seller) > 18` |
| `complete_offer`, **swap** | **0 both sides** | **no ceiling check, no floor check** |
| accepting a loan in | borrower +1 | `squad_load(borrower) < 28` |
| loaning out | parent 0 | no ceiling check; `playable(parent) ≥ 18` after it, and two keepers of his own |
| a return | parent 0, borrower −1 | **nothing may block it** |

The swap row is why this is stated as a net change. A one-for-one swap at a
full squad of 28 is legal and must stay legal: `complete_offer` already
reasons this way for the floor — *"a swap leaves both squads the same size, so
the floor cannot be crossed"* — and the ceiling goes in the same branch, next
to the floor check, not above it.

A squad already over 28 is possible, because `complete_offer` has never
enforced a ceiling at all. Adding it stops new ones; such a club can neither
buy, promote nor borrow until it is back under; and a return into it is still
safe, because he was already counted. The exception stays an exception.

---

## 4. Protecting someone else's player

### 4.1 One trigger, which is the real guard

```sql
create trigger players_on_loan_guard
  before update of club_id or delete on players
  for each row when (old.owner_club_id is not null)
  execute function players_on_loan_guard();
```

It raises `ON_LOAN` unless the loan functions have set
`tactix.loan_move` for the transaction. It is modelled on
`players_not_for_sale_guard`, which already works exactly this way.

One trigger covers every path that could move or remove a borrowed player,
and that breadth is the point:

| path | what it would otherwise do |
|---|---|
| `sell_player` | its only test is `club_id = v_club.id`, so a **borrower could sell someone else's player into the free-agent pool and keep the coins** |
| `complete_offer` | sell him, or use him as the swap man |
| `make_offer` | offer him for sale |
| `decide_offer_ai`, `ai_offers_round`, `judge_swap_offer`, `respond_offer` | the same, through the AI routes — **and the first two have no source in this repository at all** |
| `replace_squad` | `delete from players where club_id = p_club_id` deletes him permanently, with his `transfers` and `shortlists` rows |
| `apply_rollover` | the same delete, for a club being removed |
| a future path | whatever it does |

### 4.2 And explicit refusals, for messages a manager can read

A trigger gives a bare error code, so `ON_LOAN` is also raised by name in
`sell_player`, `make_offer`, `complete_offer` (for the player and the swap
player, after their locks), `buy_player`, `set_not_for_sale` and
`propose_loan`. Those are the good messages; the trigger is the safety.

### 4.3 Takeover, departure and rebuild

`replace_squad` is the one destructive path that fires mid-week: it refuses
anything but exactly 25 players and then deletes everyone at the club. Three
changes, and no gifting:

1. **Return every loan *into* the club first.** Those men have `club_id` =
   this club and would otherwise be deleted.
2. **`and owner_club_id is null` on the delete**, so a loaned-in player can
   never be caught by it even if step 1 is somehow skipped.
3. **Refuse unless `25 + loans owned out ≤ 28`.** With rule 6 capping
   outgoing loans at two, 25 + 2 = 27, so a takeover always fits.

Loans *out* are preserved and inherited: their men have `club_id` = the
borrowing club, so the delete never matched them, and the new manager owns
them. They are not recalled and not deleted because the parent picked a new
squad.

**A parent club can become an unclaimed AI club.** `lib/claimClub.ts` nulls
`claimed_by` on a departure, and `lib/rollover.ts` builds `deleteClubIds` from
`!x.human`, where `human` is `claimed_by !== null` — so that same club is then
eligible as "the AI club that finished lowest". The return-before-deletion
step is therefore load-bearing, not defensive, and the foreign key in 2.1 is
what makes a mistake fail loudly.

---

## 5. What the move writes, and what it must not touch

Both the outbound move and the return write exactly what a sale writes, which
is the deployed precedent in `complete_offer` and `sell_player`:

```sql
club_id = <destination>, squad_role = 'Reserve',
plays = null, push = 0, training_focus = false
```

Left alone, both ways: `bans`, `ban_matches`, `ban_since`, `ban_reason`,
`yellows_season`, `injured_for`, `freshness`, `apps`, `goals`, `assists`,
`clean_sheets`, `senior_apps_total`, `age`, every rating, `from_academy`,
`academy_promoted_season_id`, `no_fee`, `potential_rating`.

So **bans, bookings, injuries and development do not reset through a loan or a
return**, and training focus is released at both ends — the same thing
`sell_player` and `complete_offer` already do on a club change.

A loan out is **refused** if he is in the Starting XI (`IN_XI`), as
`sell_player` refuses: a voluntary disposal should not quietly rearrange the
eleven. A **return** cannot refuse, so it promotes a bench man of the
borrowing club's own, preferring the same line, exactly as `complete_offer`
does for a sale.

### 5.1 Not for sale

`players_not_for_sale_guard` raises on **any** club-to-club move of a marked
player, and a loan and a return are both club-to-club. So:

- A marked player cannot be loaned, and the mark is never cleared to get
  round it. The owner takes the mark off first, deliberately, which notifies
  watchers correctly.
- **`set_not_for_sale` refuses a player whose `owner_club_id` is not null**,
  so a borrowing manager cannot mark someone else's player and thereby block
  his own return.

With both, a loaned player's `not_for_sale` is always false, which also makes
`clubs_manager_changed` — *"update players set not_for_sale = false where
club_id = new.id"* — harmless, even though it keys on where he plays rather
than on who owns him.

**112 did not change any of this.** The loan list is a separate flag that
does not read `not_for_sale`, does not clear it and is not refused by it: a
marked man may be advertised, and his advert is simply dormant until the mark
comes off. The product question that follows — *"I will lend him but I will
not sell him"*, which the rule above makes unsayable — is written up as a
decision in `LOAN-LISTINGS.md` §3 and is deliberately not taken.

### 5.2 Academy graduates, and the resale hold

A graduate may be loaned. The hold is `players.no_fee = true`, and the
deployed code already says what it means — that he is worth zero coins to his
club: `make_offer` raises `FREE_AGENT` for him, `sell_player` values him at 0,
and `squad_values` and `market_pool` both show 0.

**So a player with `no_fee` set may be loaned only for a fee of zero**
(rule 5). Allowing a fee would let his club earn coins from a player it is
specifically forbidden to earn coins from. The rule is keyed on `no_fee`
rather than `from_academy`, so it also covers a signed free veteran —
`buy_player` does not clear the flag when one is signed.

It expires by itself. The unlock branch in the deployed `apply_ageing` is

```sql
no_fee = case
  when coalesce(p.from_academy, false)
   and coalesce(p.no_fee, false)
   and p.club_id is not null
   and p.academy_promoted_season_id is distinct from v_season
   and (coalesce(p.senior_apps_total, 0) + coalesce(p.apps, 0)) > 0
  then false else p.no_fee end
```

and its only condition on the player is `club_id is not null`, which a
loaned-out man satisfies — his `club_id` is the borrowing club. **His loan
appearances therefore count as senior appearances and the hold's timing is
unchanged.** The loan writes none of those columns. Academy behaviour is not
altered by this work, and prospects who have not been promoted are not
senior players and cannot be loaned.

---

## 6. The fee

| step | what happens |
|---|---|
| proposal | the owner names it; stored on the `loans` row and shown in the notice. The borrower's balance and the cap are checked here **for a readable error** |
| acceptance | re-checked and **moved once**, in the same transaction that writes `status = 'accepted'`, `owner_club_id` and `loan_until` |
| afterwards | nothing. No instalments, no per-match payment, no settlement at the return |

The re-check at acceptance is the safety, not the proposal check — this is
what `complete_offer` does today, re-reading the payer's coins even though
`make_offer` already checked.

**And the debit is the condition, not something checked beforehand.** Reading
the balance, comparing it and then subtracting is three statements, and the
first two answer about a balance nobody is holding: a purchase completing in
another connection between the read and the subtraction takes the same coins,
and both go through. One thousand coins paid for a thousand-coin signing and
a thousand-coin loan fee, ending at minus a thousand. `buy_player` has always
done it the right way —

```sql
update managers set coins = coins - v_price
 where id = p_manager and coins >= v_price;
if not found then raise exception 'NOT_ENOUGH_COINS'; end if;
```

— and `answer_loan` now does the same. So does `complete_offer`, on **both**
sides of its money: fixing only the loan would prove nothing, because
whichever path still read first could be the one that overspent. Same error
codes (`NOT_ENOUGH_COINS`, `THEY_CANNOT_AFFORD_IT`), same messages; the only
difference is that a balance can no longer go below zero. Purses therefore
need no place in the lock order, because no path reads one and later writes
it.

Coins live on `managers`, not `clubs`, so the fee moves manager to manager and
`managers` rows join the transaction. The fee is a non-negative integer:
`complete_offer` permits a negative fee for swaps, but a negative loan fee is
the owner paying the borrower to take a player.

### 6.1 The cap

```sql
loan_fee_cap(rating, age) = least(
  floor(player_price(rating, age) * 0.25 / 500) * 500,
  25000)
```

Rounded **down** to the nearest 500, as approved.

| rating (age 25) | costs to buy | 25% | cap |
|---|---|---|---|
| 55 | 17,500 | 4,375 → 4,000 | 4,000 |
| 60 | 30,000 | 7,500 | 7,500 |
| 65 | 49,000 | 12,250 → 12,000 | 12,000 |
| 70 | 80,000 | 20,000 | 20,000 |
| 75 | 126,500 | 31,625 | **25,000** |
| 80 | 200,000 | 50,000 | **25,000** |
| 90 | 500,000 | 125,000 | **25,000** |

The percentage keeps a loan from ever costing near what buying him costs; the
flat ceiling closes the funnel at the top, where a 90-rated player would
otherwise carry a legitimate 125,000-coin fee between cooperating managers in
different tiers. With rule 7 the pair can agree one loan a season, so one fee
is the whole channel.

### 6.2 No refunds

| how it ends | fee |
|---|---|
| the season turn | not refunded — it ran its term |
| the borrower hands him back early | not refunded — his own choice |
| the borrowing club is rebuilt after a change of manager | not refunded |

The owner cannot force a return at all, so the only involuntary close is the
third, and by then **the manager who paid has left** — a refund would hand
coins to a manager who never paid them. Beyond that, a refund is a second coin
movement that can be under-funded, so it would either fail, blocking a return
that must never be blocked, or drive a balance negative, which nothing in this
game does.

The confirmation sheet says so before acceptance, in those words: *"No refund
if he goes back early."*

---

## 7. Match safety, and the rollover

- **No loan, hand-back or return while either club has a match in play.** The
  test is `status in ('live','in_progress')`, the broader pair `replace_squad`
  uses, not `complete_offer`'s `'live'` alone.
- **It lives in `loan_close`, so all three return paths inherit it.** The
  borrower handing him back, `replace_squad` rebuilding a squad around him,
  and the rollover sweep all go through that one function. Before, only
  `return_loan_early` checked, and it checked with an unlocked read — so a
  takeover could hand a man back into a club that was in the middle of a
  match, and the rollover could do it to both.
- **And it is asked about BOTH clubs**: the one he is leaving and the parent
  he is going back to. A parent in play while the borrower rebuilds is the
  case the first version could not see at all.
- **A refusal at the rollover is a loud failure, not a stranded player.**
  `rolloverRun` only reaches the sweep after the drain, so nothing can
  legitimately be in play; if something is, the rollover stops, he stays on
  loan, and the season has not turned.

### 7.0 The lock order, and coordinating with kickoff

Every path that moves a player between clubs calls one function first,
`loan_lock(uuid[])`, with every club it is about to touch:

1. the **match** rows of those clubs, ascending by id;
2. the **club** rows, ascending by id;

and after that each path takes its own deal row (an offer or a loan) and then
the players. It is a lock and not a check — it refuses nothing — which is
what made it safe to add to the live sale path.

**Matches before clubs**, because `replace_squad` has done it in that order
since chat 59 and it is the one destructive path that fires mid-week. Had the
loan functions taken the clubs first, a takeover and an acceptance running
together would have held one lock each and waited for the other for ever. The
existing order wins; the new code falls in behind it. `replace_squad` takes
the whole set up front (its own club plus the parent of every man it holds on
loan) so that the `loan_close` calls it makes later find everything already
held, in order.

**`complete_offer` now calls it too**, which is the whole of the fix for a
purchase and a loan racing for the last place in a squad. Before, the loan
path locked both club rows and the sale path locked only the offer and the
player — two different locks, so neither saw the other: both read
`squad_load` as 27, both decided there was room, and both landed. Two
purchases raced the same way, and `complete_offer` had never had a ceiling at
all.

**And so does `respond_offer`, which is the door the app actually uses.**
Putting `complete_offer` on the lock was not enough, because
`app/api/offers/route.ts` does not call `complete_offer`:

```sql
select * into v_o from offers where id = p_offer for update;   -- respond_offer, line 4
...
return complete_offer(p_offer);                                -- several branches later
```

So the real path ran **offers → matches → clubs**, against `answer_loan`'s
**matches → clubs → … → offers** — because the last thing an acceptance does
is expire every bid for the man it has just lent. Opposite order, one cycle,
and Postgres kills one of the two: on the bench it killed the *loan*, so the
manager accepting a loan request got `deadlock detected` and the rival bid
went through instead.

No test of `complete_offer` could have found it, because no such test ever
takes the offer row before the clubs — which is precisely what the entry
point does. `respond_offer` now takes `loan_lock` first, by the same shape:
read the row unlocked to learn which two clubs it is about, take the locks,
then take the row `FOR UPDATE` and check it still names the same pair.
Reproduced and then fixed in section AA of `sim/loans.ts`, which calls both
functions exactly as the app calls them.

The other movers were checked and need nothing: `buy_player`, `sell_player`,
`offer_for_star` and `promote_prospect` all take the club row first already,
and none of them locks an offer or a match before it.

**Scheduled fixtures are locked, which looks like far too much.** It is the
point. A kickoff, in `lib/playMatch.ts`, is

```sql
update matches set status = 'in_progress' where id = ? and status = 'scheduled'
```

— one atomic claim on a row that is still *scheduled*. Locking only the live
rows would be reading a status nobody is holding: the claim slips in
immediately afterwards and the engine then reads an eleven a return has
already emptied. Holding the scheduled row is what makes the two coordinate.
Whoever arrives first wins and the other sees the committed answer: if the
return wins, the kickoff waits and then reads the squad the return left; if
the kickoff wins, the return sees `in_progress` and says `MATCH_IN_PLAY`.
Both directions are tested, with two connections, in section Y of
`sim/loans.ts`.

The rows are held for one short transaction, and a kickoff's own claim commits
at once, so neither waits on the other for long.
- **Returns run at the rollover, before anything else.** The call goes in
  `lib/rolloverRun.ts` immediately before `apply_rollover`, which is the only
  point at which every match of the season is complete, the drain has
  finished, and nothing has yet been deleted. It is idempotent, so a retried
  tick costs one query.
- **Then ageing and retirement.** `apply_ageing`'s retire step writes
  `club_id = null` and takes `from_club_id` from a plan that `lib/ageing.ts`
  builds from `club_id`; because every player is already home, it records the
  owner and needs no change.
- **Then promotion, relegation and club deletion**, unchanged. If a loan is
  somehow still open, `delete from clubs` fails on the foreign key and the
  rollover stops — loudly, with nothing lost.

### 7.1 Notifications

Written directly into `notifications` by the loan functions, as new kinds —
`loan_proposed`, `loan_accepted`, `loan_refused`, `loan_returned`. No existing
trigger is touched, so no sale wording can leak onto a loan. Each carries the
player, the clubs, the fee and the return date in the body, and `/loans` as
the href.

---

## 8. The screens

**Find.** A Loans tab beside the market. It lists every league and tier, not
just the manager's own — `othersInLeague()` in `app/api/market/route.ts` is
scoped to one league and is left exactly as it is; the loan screen reads all
leagues through its own query. The free-agent pool, its tier filter and
`buy_player`'s `market_tier = v_club.league_tier` are untouched.

**Propose.** Tap a player, and one sheet: the club, the player, the fee with
its cap, **the actual return date** from `rolloverGateIso(season.end_date)` —
the helper the dashboard and academy page already use — and the no-refund
line. One button.

**Answer.** The proposal arrives in the inbox and on `/loans` with Accept and
Refuse, showing the fee and the same return date.

**Use.** A borrowed player appears in the squad list with a small *on loan*
badge and is picked like anyone else. A man who is away shows as *out on loan*
with the club he is at.

**Return.** Automatic at the season turn, with a notice to both managers. The
borrowing manager can also hand him back early from the badge.

---

## 9. What this does not do

- No wages. A separate task, after loans.
- No computer-club loans. `decide_offer_ai` and `ai_offers_round` have no
  source in this repository, so AI participation would mean writing against
  functions nobody can read. `propose_loan` refuses unless both clubs have a
  manager.
- No recall by the owner.
- No change to academy behaviour, the free-agent market, the tier rules, or
  the discipline system.
- No change to `set_lineup` or `restore_lineups`. Both select by `club_id`,
  which a loan keeps truthful. Their deployed bodies match no text in this
  repository, which is recorded as a known unknown rather than touched.

---

## 10. What it DOES change on paths that are already live

Three things, none of them loan-only. Listed here rather than buried in the
migration, because they are the parts of this change that a manager could
notice tomorrow on a path that has nothing to do with loans.

| change | what a manager sees |
|---|---|
| `complete_offer` gains a 28-player ceiling | an accepted offer that would take a squad past 28 is refused with `SQUAD_FULL`. It could do it before. Inside the straight-deal branch only, so a one-for-one swap at 28 stays legal |
| `complete_offer`'s two debits become conditional | nothing, unless two things spent the same coins at once — in which case the second is refused instead of the balance going negative. Same error codes |
| `replace_squad` refuses while a LENDER is playing | a takeover of a club that is holding someone else's player waits until that player's parent club has finished its match. `replace_squad` already refused while its own club was playing; this is the second club it now reaches through `loan_close` |

`complete_offer`, `respond_offer` and `replace_squad` also take the match-row
locks now. That changes no outcome — `loan_lock` refuses nothing — but it
means any of them can briefly wait on a kickoff claim, and a kickoff can
briefly wait on them.

### 10.1 And four messages a manager could not have read

`say()` in `app/api/offers/route.ts`, `friendly()` in the market route and the
chain in the squad route all fall through to the raw database message when a
code is not in their map. These codes are new to those paths, so without
them a manager would have been shown the word `SQUAD_FULL`:

| route | code | now reads |
|---|---|---|
| offers | `ON_LOAN` | He is on loan from another club, so he cannot be part of a deal. |
| offers | `SQUAD_FULL` | That would take a squad past 28 players. |
| offers | `OFFER_CHANGED` | That offer changed while you were answering it. Try again. |
| market | `ON_LOAN` | He is on loan from another club. He is not yours to sell. |
| squad | `ON_LOAN` | He is on loan from another club, so you cannot mark him. |
