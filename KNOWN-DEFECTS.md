# Known defects

Faults that are understood, evidenced, and deliberately not fixed yet. Each
one says what happens, how it was proved, and what the repair would be — so
that the next person does not have to rediscover it, and does not fix it by
accident in the middle of something else.

A defect leaves this file when it is repaired, with the migration or commit
that did it.

---

## 1. A transfer from a deleted club is mislabelled as a free-agent signing

**Found** 22 October 2026, while verifying the Market work (chat 74).
**Repair** belongs to the Phase 1 history work, approved in principle and not
yet scheduled. **Out of scope** for the Market and Offers release.

### What happens

`transfers.from_club_id` and `to_club_id` are `ON DELETE SET NULL`
(`supabase/migrations/036_clubs_can_be_deleted.sql`) and the row stores no
club **name**. When the season rollover drops a computer club it no longer
needs (`apply_rollover`, migration 004), the ids on that club's transfer rows
become null.

A null `from_club_id` is exactly what a signing from the free-agent pool looks
like. So `arrivalLine()` in `lib/playerHistory.ts` prints

> Free agent · signed 18 Oct

for a man who in fact moved from a club. The game states he came from nowhere
when he came from somewhere. It is a silent mislabel, not a graceful
degradation.

It also costs a story: `reunionsIn()` in `lib/formerClub.ts` matches a move by
the opponent's **name**, so a reunion against a club whose row has gone is
never spotted at all.

### Why the existing guard cannot catch it

`lib/playerHistory.ts` carries `fromGone` / `toGone` flags, which test for an
id whose club row has vanished and print "a club since dissolved". **`SET NULL`
guarantees that state never occurs** — the id is removed, not orphaned. The
flags are dead code. They are kept because they cost nothing and would be
correct if the constraint ever became `RESTRICT`, and the file's header now
says so rather than claiming a protection it does not provide.

### Evidence, read-only, 22 October

Gathered by `sim/deletion-cases.ts`:

```
transfers rows: 519
club ids named in transfers: 85 | still existing: 85 | dangling: 0
swap rows: 28 | with a club end nulled (a deleted club): 0
buy rows: 111 | from a club: 32 | from_club_id NULL: 79
```

- **0 dangling** is the proof: an id never outlives its club, so the `gone`
  branch cannot fire.
- **79 of 111** buy rows already have a null `from_club_id` legitimately —
  they are pool purchases. After a club deletion the two become
  indistinguishable, which is the heart of the defect.
- A `swap` row always has a club at **both** ends when it is written, so a
  null end on a swap could only mean a deleted club. There are none yet, which
  is the one case detectable without the repair.

**Nothing is lost today.** All 85 clubs named in transfers still exist. The
damage starts at the first rollover that drops a club with transfer history,
and it is not recoverable afterwards.

### Not to be confused with player deletion

A different constraint with a different consequence. `transfers.player_id` is
`ON DELETE CASCADE` (migration 068), so deleting a player removes his history
entirely — at signup, where `replace_squad` throws away a club's generated
squad, and at the rollover, where a dropped club's players go. That is
deliberate: 068 made it CASCADE because 13% of free clubs had become
unclaimable without it. It is not this defect, and the two were run together
in an earlier report by mistake.

### The repair

Store the club name on the row at the time of the move: `from_club_name` and
`to_club_name`, filled at insert by `recordTransfer` in
`app/api/market/route.ts` and by `complete_offer` in the database, then
backfilled once for the existing rows while all 85 clubs still exist. This is
the pattern `supabase/migrations/048_keep_the_results.sql` already used for
match results, whose header explains the reasoning: *"NAMES, NOT JUST IDS"*.
`lib/playerHistory.ts` and `lib/formerClub.ts` would then read the name rather
than resolve the id.

Do not change the `ON DELETE` behaviour of either constraint. 068 made
`player_id` CASCADE for a real reason, and 036 made the club columns SET NULL
so that a club can be deleted at all.
