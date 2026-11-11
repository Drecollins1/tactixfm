# Cards and suspensions — findings, markers, and what still needs deciding

Branch `cards-and-suspensions`, cut from `main` at `5f67b17`. No production
write, no migration applied, nothing merged or deployed.

**Suspension persistence is not implemented and will not be until the policy
below is approved.** What is implemented is the card markers, which need no
new storage and no new rules.

---

## Part 1 — What the code actually does today

Verified against `main` at `5f67b17`, not assumed.

### Cards carry a name, not a player

`MatchEvent` in `lib/engine/types.ts`:

```ts
minute: number; type: EventType; team: "home"|"away"|null; player: string|null; commentary: string;
```

`player` is a **name**. The type *does* already have an optional `playerId`,
added in chat 59 after a squad replaced mid-match put a goal on the wrong
`S. Adjei` — but only the goal and penalty-goal events set it. Cards never
did:

```ts
events.push({ minute, type: "yellow_card", team: foulSide, player: fouler.name, ... });
```

So two men sharing a name are indistinguishable in the card record. **Your
reading of the local code was correct, and it is true of `main`.**

### There is no second-yellow rule

`lib/engine/match-engine.ts`, the whole of card generation:

```ts
if (rand() < 0.08) {               // a foul
  if (rand() < 0.20) {             // a booking
    if (rand() < 0.04) {           // a red, nested inside the booking
```

The red is an **independent 4% roll inside the yellow branch**. It is not
"this man already had a yellow". Two consequences, both live today:

- A player can be shown **two separate yellows in one match and carry on
  playing** — nothing dismisses him.
- Every red that *is* shown arrives in the same minute as a fresh yellow, so
  a straight red and a second yellow are indistinguishable in the record.

**Your reading was correct here too.**

### A red card removes a man from the count, not from the squad

The engine thins the side arithmetically:

```ts
Math.max(0, team.players.length - stats.redCards)
```

and the match screen thins the drawn shape the same way, by counting reds
per side:

```ts
const sentOff = (side) => shown.filter((e) => e.type === 'red_card' && e.team === side).length
```

**No individual is ever marked as sent off.** Nothing in the squad, the
database, `make_sub` or the UI knows *which* man went. That is why a
dismissed player can still be selected, substituted and replaced — the
system has never known who he was.

---

## Part 2 — What is implemented now: the markers

No new storage. Cards are already in the match's own commentary, which lives
on the match row, so a marker survives a refresh, a reopened panel and a
substitution for free.

**`lib/engine/match-engine.ts`** — card events now carry
`playerId: fouler.id ?? null`, exactly as goal events have since chat 59.
Who gets booked and how often is **unchanged**; this adds identity and
nothing else.

**`lib/bookings.ts`** — reads the cards out of a match's events and says what
each man is carrying. Attribution is **by row**. Where an old recording has
no `playerId`, the name is used **only if exactly one man in the squad
answers to it**; where the name is shared, unknown, or missing, the card is
reported as unattributed and **pinned on nobody**. A marker against the
wrong man is worse than no marker, because a manager would act on it.

It deliberately does **not** classify a red as straight or second-yellow. The
engine cannot yet tell them apart and the suspensions differ, so recording a
guess would put a number of matches against a man's name on no authority.

**`app/match/[id]/CardMark.tsx`** — one component used by every surface, so a
booking looks the same everywhere. A drawn SVG card, not an emoji: `🟨`
renders as a plain square on most Android browsers and as nothing at all on
some. Each glyph carries `role="img"` and a spoken label — *"Booked, one
yellow card"*, *"Sent off"* — because a manager using a screen reader has the
same problem and a coloured rectangle solves none of it.

**Where the marker appears**, all three surfaces you named:

| surface | what changed |
|---|---|
| Team Management / substitution picking (`TacticalPitch`) | card beside the name on the pitch disc and on the bench row |
| Positions & Instructions (`page.tsx`) | card beside the name in the line lists |
| the pause/substitution flow | the same bench and pitch lists, so it is covered by the two above |

**A dismissed player** is marked **"Sent off"** in words as well as by the
red card; his pitch disc and his bench row are disabled, his Positions &
Instructions dropdown is disabled, and he cannot be picked to come on or to
be replaced. Markers are read from `shown` rather than `events`, so during a
live match a card appears at the moment it is read out — the same rule the
thinned pitch shape already follows.

**A substituted player keeps his marker**, because bookings are read from the
whole squad rather than the eleven.

Nothing was redesigned, and `lib/manualSub.ts` — the bench replacement fixed
recently — is untouched.

### Checks

`sim/cards-identity.ts`, 24 assertions, no database of any kind. Two men
named `S. Adjei` throughout:

1. a card with an id goes to that man and not his namesake
2. a shared name with no id marks **neither**, and is reported as `no-id-and-name-shared`
3. an old recording with an unambiguous name is still read
4. a name nobody answers to is pinned on nobody
5. an id for a man no longer in the squad is not reassigned to a namesake
6. two yellows are counted as two — **and no dismissal is invented**
7. a red sends that man off and records the minute
8. the earliest red wins, whatever order events arrive in
9. reading three times gives the same answer — a reload is not a second card
10. a substituted man keeps his card

---

## Part 3 — The policy proposal

**None of this is implemented. Nothing below is decided.** Each question has
options, a recommendation and the reason. Where the game already has a stance
on something analogous, the recommendation follows it rather than inventing a
new one.

### A. Which competitions accumulate cards and serve bans

**The game already has a stance on whether friendlies count**, and it is firm.
`054_friendlies.sql` creates a friendly's match row with `league_id` null and
`fatigue_applied` **already true**, and explains why in terms: `finish_matches`
joins through `league_id` so it cannot award points or coins, and
`apply_match_fatigue` declines a match already claimed, so a friendly adds **no
appearances, goals, assists or clean sheets**. Friendlies are exhibition
matches and the record does not remember them.

> **Recommended: league matches only.** A friendly neither accumulates a
> yellow toward the five nor serves a ban. A red in a friendly still ends
> that match for that player — he is off the pitch — but carries no
> suspension.
>
> **Why:** it matches the existing treatment exactly, it needs no new
> discriminator (`is_friendly` and the null `league_id` are both already
> there), and it closes an obvious exploit: arranging a friendly to burn off
> a ban.
>
> **Alternative, if you want friendlies to bite:** cards accumulate
> everywhere but bans are served in league matches only. I would not
> recommend it — it makes a friendly a liability and managers will simply
> stop arranging them.

There is no cup competition in the game today, so nothing else needs a rule.
If one is added later it needs its own answer, and the schema should record
*which competition* a card was shown in rather than assuming.

### B. Season resets and unserved bans at rollover

Three defensible positions:

1. **Everything resets.** Yellow counts and unserved bans are wiped at the
   rollover; a new season starts clean for everyone.
2. **Yellows reset, bans carry.** The five-yellow count starts again, but a
   suspension not yet served is carried into the new season.
3. **Nothing resets.** Counts and bans persist across the rollover.

> **Recommended: (2) — yellows reset, unserved bans carry.**
>
> **Why:** the yellow count is a season-long accumulation and resetting it is
> what real competitions do. An unserved ban is a sanction already imposed,
> and wiping it rewards a player sent off on the final day — which is exactly
> when managers would learn to collect them. Option 1 creates that hole;
> option 3 makes a five-yellow count meaningless over time.
>
> **Note for implementation:** `apply_ageing` already has the one-shot guard
> pattern (`aged_at` set once, `ALREADY_AGED` otherwise). The reset should be
> part of that same once-only step rather than a separate pass, so a retried
> rollover cannot reset twice or skip it.

### C. How yellows leading to a dismissal interact with the five-yellow threshold

The question is whether the two yellows that get a man sent off *also* count
toward his five.

> **Recommended: they count toward the five, but a man never serves two bans
> for one match.** The two yellows go on his season total; if that total
> reaches five in the same match, the five-yellow ban and the dismissal ban
> are **not** added together — he serves the longer of the two.
>
> **Why:** removing the yellows from his total would mean a sending-off makes
> his season record *better*, which no manager would find sensible. But
> stacking a one-match five-yellow ban on top of a one-match dismissal ban
> for the same incident is double punishment for one act.
>
> **Worked example.** A player on four yellows is shown two in one match. He
> is dismissed; his total reaches six. He serves **one** match, not two.
>
> **Open sub-question I am not deciding:** whether reaching five resets the
> count to zero or whether the next ban comes at ten. I would reset to zero
> at each threshold, which is the common rule, but it is your call.

### D. When a ban starts, and what counts as serving it

> **Recommended:** a ban applies to his club's **next league match after the
> one in which the sanction was incurred**, and a match counts as served if
> **it reaches a result he could not have played in**.
>
> Specifically:
>
> | case | counts as served? |
> |---|---|
> | a normal completed league match | **yes** |
> | a match his club **forfeits** (`resolve_forfeit`) | **yes** |
> | a match **abandoned** after football was played (`086`) | **yes** |
> | a friendly | **no** (see A) |
> | a fixture that never happens at all | **no** |
>
> **Why forfeits and abandonments count:** the alternative is that a ban can
> be stretched indefinitely by matches that do not finish, and a suspended
> player's own club has some influence over whether a fixture is forfeited.
> The sanction is "he misses the next fixture", and a forfeited or abandoned
> fixture is one he missed.
>
> **A caution I want on the record:** Release B's forfeit and abandonment
> paths exist but their **enforcement is OFF**, and this proposal does not
> ask for it to be switched on. If it stays off, the forfeit and abandonment
> rows above are provisions for a case that does not yet arise.

### E. A fifth question your list did not include, which blocks (C)

**The engine has no second-yellow rule, so "two yellows in the same match" has
nothing to fire on.** Writing one necessarily changes how often red cards
appear, and you have said this work does not authorise changing card
probabilities. These cannot both hold, so it needs your call:

1. **Add the second-yellow rule and leave the 4% straight-red roll alone.**
   Simplest. Red cards become **more frequent** than today, by however often
   one man is booked twice.
2. **Add the rule and reduce the straight-red roll** so the combined rate
   matches today's measured rate. Preserves the balance the engine was
   calibrated to — `sim/baseline.ts` exists for exactly this kind of check.
3. **Do not add it.** The approved threshold "two yellows in the same match:
   dismissal and one-match suspension" then never fires, and only straight
   reds carry the three-match ban.

> **Recommended: (2).** The engine's comments say ten men is calibrated to
> `TEN_MEN` exactly and that "every red card in the game" was priced against
> it. Changing how often sides go down to ten is a balance change whether or
> not it is called one, and re-tuning keeps the approved rule without
> quietly making matches more chaotic.
>
> Whichever you choose, **until a second-yellow rule exists the three
> thresholds cannot be fully enforced**, because a straight red and a second
> yellow are not distinguishable in the record and they carry different bans.

---

## What happens once the policy is settled

Not started, listed so the shape is visible:

- a migration recording card accumulation and bans, applied to bench first
- server-side refusal in squad selection, Auto-pick, injury cover, kickoff
  and substitution execution — the same five places, so a ban cannot be
  routed around by picking a different screen
- the reason shown to the manager, with matches remaining
- sanctions applied and bans decremented **exactly once** under retries and
  reloads, following the `fatigue_applied` / `aged_at` claim-once pattern
  already used elsewhere
- bench tests for accumulation, selection rejection and ban completion,
  with two players sharing a name, reloads and repeated processing

None of that is authorised yet and none of it has been written.
