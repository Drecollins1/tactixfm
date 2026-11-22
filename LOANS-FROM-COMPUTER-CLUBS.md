# Borrowing from a computer club — proposal

22 November 2026. A proposal, not an implementation. Nothing here is built,
applied, merged or deployed. Scope: **a human manager asks a computer club for
a loan.** Computer clubs do not ask for players and do not borrow.

Every approved loan rule stays as it is: the return date, the reserved return
place, two in and two out, one agreement per pair per season, the academy
rule exactly as 110 shipped it (§2a), the fee cap, the squad floor, the
keeper rule.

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

Already enforced by `propose_loan`, unchanged — he must be at a club, must not
already be on loan, must not be marked not for sale, must not be retired; the
borrower must be under 28 by `squad_load`; the lender must keep
`playable(owner) - 1 >= 18`; a goalkeeper needs two other keepers to stay
behind. The academy rule is §2a.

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

**One new rule I recommend, and it is a product decision — see §7.1.** It is
set out precisely in §2b. "Leave one other man on his line", which the first
draft of this document proposed, is **not** a protection: see why below.

---

## 2a. The academy rule, stated exactly

110 ships one line — `if v_p.academy_club_id is not null then raise exception
'NOT_A_SENIOR'` — and the API's squad query matches it with
`.is('academy_club_id', null)`. Spelled out, and unchanged here:

| | |
|---|---|
| **an unpromoted prospect** (`academy_club_id` set) | **not lendable.** He is at the academy, not in the squad |
| **a promoted graduate** (`academy_club_id` null, `club_id` set) | **lendable like any other senior.** Promotion clears the academy link, so nothing about his past restricts him |
| **a `no_fee` player** | **lendable, but only for nothing.** `propose_loan` already raises `NO_FEE_PLAYER` on any non-zero fee, and `answer_loan` re-checks it at acceptance |

That last row is why the free-loan policy in §3 must exempt him: refusing free
requests outright would make a `no_fee` player unborrowable, since zero is the
only fee the rules allow for him.

---

## 2b. The position rule, precisely

**The first draft was wrong to call "one other man on his line" a protection.**
The lines are only four — `position_line` returns `GK`, `DEF`, `MID`, `FWD`,
and all of `CB, LB, RB, LWB, RWB` are one line — so "one other defender
stays" says nothing about a left-back.

**But the game does not model a left-back either, and that is the point.**
`lib/arrangeXi.ts` is explicit: a man standing in a slot on his own line
*"loses nothing for the distance"* — `fit` is 1 at `lineGap` 0, 0.9 one line
away and 0.75 two. **A centre-back plays left-back at full strength.** So
"its only left-back" is not a coverage problem in this game's rules; losing a
**line** is.

The game's own measure of that is the club's shape. `clubs.selected_formation`
holds it, `linesFor()` in `lib/aiStyle.ts` says how many men each line wants
(4-3-3 → 4/3/3, 3-5-2 → 3/5/2, 5-3-2 → 5/3/2, 4-2-3-1 and 4-5-1 → 4/5/1,
anything else → 4/4/2), and `rolesForShape` fills the eleven line by line.

So, the smallest useful protection:

> **A computer club refuses to lend a man if, afterwards, it would have fewer
> fit free players on his line than its own selected formation needs on that
> line.**

- *fit* — `coalesce(injured_for, 0) = 0`. An injured man cannot cover, and
  110's existing floor counts bodies, not availability.
- *free* — `owner_club_id is null` and `academy_club_id is null`: his own
  seniors, nobody else's.
- *GK* — already covered, and more strictly: 110 requires **two** other
  keepers behind, where the shape needs one.

A 4-4-2 club with five defenders, two of them hurt, will not lend a defender —
three fit defenders cannot fill four shirts. The same club lends a sixth
midfielder without a murmur. Nothing here can force a man out of his line,
which is the only thing the engine actually penalises.

**It needs one new helper, `line_need(formation text, line text)`, mirroring
`linesFor()` plus `GK = 1`** — a second copy of a table that already exists in
TypeScript, so it gets the treatment `sim/loan-gate.ts` gives the return date:
a test that walks every formation name and asserts the SQL and the TS agree,
rather than two copies trusted to stay in step.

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

1. **Refuse** if any protection in §2, §2a or §2b fails, with a plain reason.
2. **Otherwise weigh the fee against the minimum** defined in §3a.
3. **Free requests** are refused, with the two exemptions in §3a.

Deterministic matters: `propose_loan` already raises `ALREADY_PROPOSED`, so a
manager cannot re-roll a refusal, and a rule he can learn is better than a
die he cannot see.

### 3a. The fee, exactly

The ceiling is unchanged — `loan_fee_cap(rating, age) = least(floor(
player_price × 0.25 / 500) × 500, 25000)`. The computer club's **minimum**:

> **half the cap, rounded UP to the next 500, and never more than the cap.**
>
> ```sql
> least((ceil(loan_fee_cap(r, a) / 2.0 / 500) * 500)::int, loan_fee_cap(r, a))
> ```

The `least(...)` is not decoration: it is what stops the rounding from pushing
the minimum above the ceiling on a small cap, which would leave a player with
no legal fee at all.

Two worked examples, computed from the live functions, not by hand:

| | rating 90, age 28 | rating 50, age 30 |
|---|---|---|
| `player_price` | 500,000 | 9,000 |
| a quarter of it | 125,000 | 2,250 |
| **cap** (quartered, floored to 500, then the 25,000 ceiling) | **25,000** | **2,000** |
| half the cap | 12,500 | 1,000 |
| rounded up to 500 | 12,500 | 1,000 |
| **minimum fee** | **12,500** | **1,000** |
| as a share of his price | **2.5%** | **11.1%** |

**So it is not one-eighth of his price, and saying so would be wrong.** A
quarter, halved, is an eighth only while the 25,000 ceiling is not biting.
Measured across the range: rating 40 → **25%** of price (cap 500, minimum 500
— the rounding makes the minimum *equal* the cap, so there is exactly one
legal fee), 50 → 11.1%, 65 → 12.2%, 70 → 12.5%, 75 → 9.9%, 80 → 6.3%,
85 → 4.0%, 90 → **2.5%**. The eighth holds in the middle and collapses at both
ends.

**Free loans — refused, with exactly two exemptions:**

1. **A `no_fee` player.** Zero is the only fee the rules permit for him
   (§2a), so refusing free would make him unborrowable.
2. **A player whose cap is 0**, which happens when his price is under 2,000:
   a quarter of it floors to nothing, so zero is again the only legal fee.
   Reachable but rare — **186 of the 1,750 rating/age combinations**, and
   **no senior on the bench is one today** (the lowest cap in the game is
   1,000). Written down because an unhandled zero would otherwise refuse a
   request no manager could ever get right.

Everything else at `fee = 0` is refused: *"We will not let him go for
nothing."*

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

### 6a. Where the manager finds the answer later

The answer is instant, but a manager who closes the tab must still be able to
find it. Three places, none of them new:

1. **His inbox.** `decide_loan_ai` inserts the same notifications
   `answer_loan` already does — `loan_accepted` ("He is yours until the season
   ends", linking to `/squad`) or `loan_refused` ("They will not lend you
   him", linking to `/loans`). A computer club's answer therefore arrives
   exactly as a manager's would.
2. **The loans screen.** The `loans` row persists with `status` `accepted` or
   `refused` and its `decided_at`, so "You have asked for" shows what came of
   it.
3. **Transfer history, unchanged.** An accepted loan writes the same
   `transfers` row as any other — `transfer_type = 'loan'`, the fee as the
   price, the season — because it goes through the same `loan_accept`.

### 6b. Shared acceptance code, and what must cover it

`loan_accept` is an engineering decision, not a product one: one copy of the
lock order, the conditional debit, the guard bypass, the `transfers` row and
the cancelling of other bids. Re-issuing `answer_loan` to call it is the cost.

What has to be proved before it ships:

- **Human-to-human loans are unchanged.** The existing 241 assertions in
  `sim/loans.ts` run against the refactored `answer_loan` as a regression
  suite, not as new work. Any difference is the refactor's fault.
- **Concurrency through the real entry point.** The races are staged through
  **`propose_loan`**, which is what the application calls — never by calling
  `decide_loan_ai` or `loan_accept` directly. A lock-order test that starts
  its transaction past the entry point starts it past the cycle, which is the
  mistake that hid the `respond_offer` deadlock until it was reproduced
  through `respond_offer` itself.
- The cases that matter: two managers asking the same computer club's player
  at once; a request landing as a kickoff is claimed; a request landing as the
  club is taken over (§5); the borrower's 28th place being taken between the
  ask and the answer.

---

## 7. The genuine decisions — these are yours

1. **Position protection — §2b.** A computer club refuses if it would be left
   with fewer **fit free players on that man's line** than its own
   `selected_formation` needs there. *(Recommend. It is the only coverage the
   engine actually models: within a line, `fit` is 1 — a centre-back plays
   left-back at full strength — and only crossing a line costs 0.9 or 0.75.)*
2. **The minimum fee — §3a.** Half the cap, rounded **up** to the next 500,
   never above the cap. *(Recommend. Not "an eighth of his price": that holds
   only in the middle band, and runs from 25% of price at the bottom to 2.5%
   at the top, where the 25,000 ceiling bites.)*
3. **Free loans — §3a.** Refused, with exactly two exemptions: a `no_fee`
   player, and a player whose cap rounds to 0. *(Recommend. Both are cases
   where zero is the only fee the rules allow, so refusing would make him
   unborrowable. Everything else pays.)*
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
