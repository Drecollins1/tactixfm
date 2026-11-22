# Borrowing from a computer club — proposal

22 November 2026. A proposal, not an implementation. Nothing here is built,
applied, merged or deployed. Scope: **a human manager asks a computer club for
a loan.** Computer clubs do not ask for players and do not borrow.

Every approved loan rule stays as it is: the return date, the reserved return
place, two in and two out, one agreement per pair per season, no academy
players, the fee cap, the squad floor, the keeper rule.

---

## 1. What is actually in the way

The screen already promises what Ola asked for — *"Borrow a player from any
club, in any league or any tier"* and a heading reading *"Every club, every
league"* — and four places make that untrue:

| | |
|---|---|
| `propose_loan` | `if v_owner.claimed_by is null then raise exception 'NOT_MANAGED'` |
| `answer_loan` | refuses unless **both** clubs are managed |
| `app/api/loans/route.ts` | lists clubs with `.not('claimed_by', 'is', null)` |
| `LoanBoard.tsx` | *"No other managed clubs to ask."* |

The reason recorded in the code is honest and still true: **`decide_offer_ai`
has no source in this repository.** It is called by `make_offer` and by
`respond_offer`, it exists only in the live databases, and it is in none of
our captures. So a computer club's selling brain cannot be read, copied or
extended.

**That is a reason to write a loan decision rather than to reuse one.** Two
things we *can* read make it unnecessary to see `decide_offer_ai` at all:

- **`sim/live-ai-offers-round.sql`** — `ai_offers_round` captured from
  production on 11 Nov and compared byte for byte on 17 Nov. It shows exactly
  what a computer club already protects when it goes shopping.
- **`judge_swap_offer`** (migration 042) — a computer club's judgement written
  in the open: value it, accept, counter, or refuse, deterministically.

Everything below is built from those two and from migration 110 as shipped.
**No further production export is needed.**

---

## 2. Which players a computer club will lend

Take `ai_offers_round`'s own protections, which are already live and already
describe what a computer club considers expendable, and keep 110's.

Already enforced by `propose_loan`, unchanged — he must not be an academy
player, must be at a club, must not already be on loan, must not be marked
not for sale, must not be retired; the borrower must be under 28 by
`squad_load`; the lender must keep `playable(owner) - 1 >= 18`; a goalkeeper
needs two other keepers to stay behind.

Added, matching `ai_offers_round` exactly:

| rule | where it comes from |
|---|---|
| not in the **Starting XI** (`squad_role <> 'Starting XI'`) | `ai_offers_round` line for line |
| **not injured** (`coalesce(injured_for, 0) = 0`) | same |
| not marked **not for sale** | same (and already in `propose_loan`) |

**Is "not in the XI" a real protection for a computer club?** Measured, not
assumed: on the bench all **19** computer clubs carry a full eleven, squads
run 18–27 with an average of 23, and 182 players across 13 of the 19 clubs
would be lendable under the rules above. The bench is 20 clubs; production is
about 100, of which roughly 85 are unmanaged. The shape is what matters here,
not the counts.

**One new rule I recommend, and it is a product decision — see §7.1.** Leave
at least one other free player on his **position line**: computer squads on
the bench have a thinnest line of 2 and an average of 6, so it almost never
bites, and when it does it stops a club being stripped of its only left-back
by a rule that was only ever looking at the eleven.

---

## 3. How it accepts or refuses

**Instantly, inside the same request, exactly as a cash offer already works.**
`make_offer` inserts the offer row and then, `if v_seller.claimed_by is null`,
returns `decide_offer_ai(v_id)`. A loan proposal should take the same shape:

```
propose_loan  ->  insert the pending loan row
              ->  owner unmanaged?  return decide_loan_ai(v_id)
              ->  otherwise         notify the owner, stay pending (as today)
```

The manager gets his answer on the screen he asked from. No waiting, no
notification, no new scheduled sweep.

`decide_loan_ai(p_loan)` in `judge_swap_offer`'s style — deterministic, no
`random()`:

1. **Refuse** if any protection in §2 fails, with a plain reason.
2. **Otherwise weigh the fee against the cap.** `loan_fee_cap(rating, age)` is
   already the ceiling. Accept when `fee >= half the cap`, refuse below it.
3. **A free request** (`fee = 0`) is refused — *except* for a `no_fee` player,
   whom the game already values at nothing and for whom `propose_loan` forces
   a zero fee anyway.

Deterministic matters: `propose_loan` already raises `ALREADY_PROPOSED`, so a
manager cannot re-roll a refusal, and a rule he can learn is better than a
die he cannot see.

---

## 4. Where the fee goes

**Nowhere — and this is not a new decision.** It is what already happens every
time a manager buys from a computer club. From `complete_offer`, live today:

```sql
if v_buyer.claimed_by is not null then ... update managers set coins = coins - v_fee ...
if v_seller.claimed_by is not null then update managers set coins = coins + v_fee ...
```

Each side is guarded separately. Buy from a computer club and the coins leave
the game; sell to one and coins are created. A loan fee should follow the same
rule: **debit the borrowing manager with 110's conditional debit, credit
nobody.**

The size of the sink is bounded and small: the cap is the lower of a quarter
of his value and 25,000, two loans in at a time, one agreement per club per
season. Confirm it in §7.5 rather than decide it anew.

---

## 5. Staying safe

The decision now *completes a loan* inside `propose_loan`'s transaction, so it
must do everything `answer_loan` does, in the same order.

- **Lock first.** `decide_loan_ai` takes `loan_lock(array[least, greatest])`
  before any capacity count or match read — matches then clubs, the house
  order — and only then re-reads the loan row `for update`. `propose_loan`
  needs no lock today because it only inserts a pending row; the moment it can
  accept, it does.
- **Then re-check everything**, after the lock, from the locked rows:
  `loan_match_in_play` for both clubs, `squad_load`, `playable`, the keeper
  rule, two in and two out, the pair rule, the fee against a freshly computed
  cap. This is exactly `answer_loan`'s second half.
- **Do not write it twice.** Lift `answer_loan`'s accept half into
  `loan_accept(p_loan)` and have both callers use it. One copy of the lock
  order, the conditional debit, the `tactix.loan_move` guard bypass, the
  `transfers` row and the cancelling of other bids. Two copies is two chances
  to drift — see §7.6, because this does mean a `create or replace` of a
  function that shipped tonight.
- **Takeover.** A club's `claimed_by` can change under us: a manager claims the
  very club being asked. Because `loan_lock` takes `for update` on both club
  rows, re-read `claimed_by` **after** the lock — and if the owner now has a
  manager, **do not decide**. Leave the proposal pending and notify the new
  manager, which is the behaviour he would expect on his first day.
- **Matches and rollover** need nothing new. `loan_close` already guards its
  notification with `c.claimed_by is not null`, `return_loan_early` only
  requires the *borrower* to be the caller, and `return_loans_at_rollover`
  keys on `players.owner_club_id`, not on who owns the club. A player borrowed
  from a computer club comes home by the same path as any other.

---

## 6. The smallest change that does it

**Database** (one migration, no change to any approved rule):

1. `propose_loan` — replace the `NOT_MANAGED` raise with the `make_offer`
   shape: insert, then `return decide_loan_ai(v_id)` when the owner is
   unmanaged. Skip the owner notification for an unmanaged club.
2. `answer_loan` — unchanged in behaviour; its accept half moves into
   `loan_accept`.
3. **new** `loan_accept(uuid)` — the accept half, verbatim.
4. **new** `decide_loan_ai(uuid)` — §2 and §3.
5. Grants: both new functions `service_role` only, like every other loan
   function.

**Application:**

6. `app/api/loans/route.ts` — drop `.not('claimed_by', 'is', null)` from the
   club list. The payload already carries `human: Boolean(club.claimed_by)`,
   so the screen can tell them apart without a new field. Add the new refusal
   reasons to the error map.
7. `components/LoanBoard.tsx` — show computer clubs, mark them, and replace
   *"No other managed clubs to ask."* **One real change beyond display:** a
   proposal to a computer club comes back `accepted` or `refused` instead of
   `pending`, so the screen must show an answer rather than add a row to
   "You have asked for".
8. `app/loans/page.tsx` — the lede already says "any club". It becomes true.

Nothing in the return paths, the rollover, the guard trigger, the squad screen
or the market screen needs touching.

---

## 7. The genuine decisions — these are yours

1. **Position protection.** Should a computer club keep at least one other
   free player on the same position line? *(Recommend yes. Rarely bites;
   stops a squad being stripped of its only specialist.)*
2. **The accept threshold.** Half the fee cap. *(Recommend. The cap is already
   a quarter of his value, so half the cap is an eighth — cheap, but not
   nothing.)*
3. **Free loans.** Refused except for a `no_fee` player. *(Recommend. The
   alternative — free because a computer club has no use for coins — makes
   every reserve in the game free to borrow and empties the decision of
   content.)*
4. **One agreement per pair.** Applies to computer clubs automatically, so a
   manager gets one loan per computer club per season, across ~85 of them.
   *(Recommend unchanged.)*
5. **The fee sink.** Confirm that fees paid to a computer club leave the game,
   as they already do on a purchase. *(Confirmation, not a new decision.)*
6. **Refactor or duplicate.** `loan_accept` means re-issuing `answer_loan`,
   which shipped tonight, with `create or replace`. *(Recommend the refactor.
   Duplicating the accept half would put the lock order and the conditional
   debit in two places.)*

Everything else is settled by rules you have already approved.

---

## 8. What is not in scope

Computer clubs asking managers for loans, computer clubs borrowing, any change
to the transfer rules, and `decide_offer_ai` itself — which stays unread and
untouched. Wages remain parked.
