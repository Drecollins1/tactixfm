# Live Match tactics — audit and design

Nothing here is implemented. No production code, database object or
gameplay rule is changed by this document.

Reproduction: `sim/formation-truth.ts` (read-only).
Mockup: four phone artboards, Da Newbreed FC's real squad.

---

## A correction to the first draft

I wrote that *"4-5-1 and 4-2-3-1 are the same shape to the engine."* That
is wrong, and wrong in a way that matters to the decision Ola took on it.
They have the same line counts, but the engine treats them as different
shapes and always has:

```
                  shape        attack   midfield  defence
   4-2-3-1   { 4, 5, 1 }        0.928     1.029     1.091
   4-5-1     { 4, 5, 1 }        0.818     1.083     1.227
```

4-5-1 is the more defensive side by a wide margin — the lowest attack of any
shape bar 5-4-1, and the second deepest defence. **The two are already
distinguishable tactical arrangements.** The ambiguity is not in the engine.
It is in `shapeFor`, which compares line counts alone, and when the chosen
shape does not match what is on the pitch, scans its own list in order and
lands on 4-2-3-1 first. Fixing it does not need an engine change.

---

## The five complaints, sorted

| # | What Ola saw | What it is |
|---|---|---|
| 1 | Picked 4-5-1, Squad & Tactics still showed 4-3-3 | **Two things.** The squad page is right, by design. The Live Match screen is **wrong**. |
| 2 | Warnings, no help rearranging | **Missing feature.** Advise-don't-block is deliberate; nothing arranges the side. |
| 3 | Could not see who played where, or pick subs | **UI gap.** |
| 4 | Had to request a stoppage before preparing subs | **Half true.** Planning is free; *execution* needs a pause, enforced in the database. |
| 5 | A pause was consumed without a substitution | **Design consequence,** not an accounting fault. |

### 1. Why the screen and the engine disagree

A shape picked mid-match is written to `matches.home_formation`, deliberately,
so a 70th-minute reaction does not become the club's permanent formation
(chat 41). The squad page shows the standing choice and is correct.

The engine, though, does not play the label:

```ts
// THE SHAPE FOLLOWS THE PLAYERS (chat 42)
formation: shapeFor(players, formationOverride ?? club.selected_formation)
```

`shapeFor` honours the chosen shape **only when the eleven already counts to
it**, and otherwise substitutes the nearest shape to the men on the pitch.
The screen prints the raw label. Measured on the real squads: **87 of 105**
possible mid-match changes across the fifteen human clubs would show a shape
the side is not playing. Every human club has at least five of seven choices
silently ignored.

Nothing moves a player when the shape changes. From 4-3-3, reaching 4-5-1
means **two men move**; 5-3-2, one.

### 4–5. The pause, and what it is charged for

`lib/subQueue.ts` already lets a manager plan substitutions at any time, with
every rule `make_sub` will apply. Its own header states the limit:

> the doing stays exactly where it was: the same `make_sub`, in the same pause

The database enforces it (`025_no_injured_substitute.sql`):

```sql
if v_m.paused_until is null or v_m.paused_until <= now() then
  raise exception 'NOT_PAUSED';
```

And `pause_now` charges the window when the pause **starts**, not when a
substitution lands. Thirty seconds later it is spent either way.

---

## The design

### Ola's decisions, taken as given

1. **Timing.** A formation or positional change with no substitution in it
   applies **from the next match minute**. A change that includes a
   substitution applies **together, at the next eligible stoppage**.
2. **Failure.** If a queued player becomes unavailable, that substitution is
   cancelled and the manager told. Other valid substitutions still go. A
   formation is **never applied partially**.
3. **Auto-arrange proposes**; the manager adjusts and confirms.
4. **The confirmed formation must be the one played.** Not a relabelling.

### The real fix: make the formation true

The engine already reads a per-player slot, `plays`, which beats his natural
position, and the `orders` action already writes it for this match only. What
has never existed is the step between picking a shape and the men standing in
it.

So **confirming a formation assigns slots.** Each shape gets a template of
eleven slots, chosen so the line counts come out right and the two (4,5,1)
shapes are genuinely different arrangements:

```
4-4-2     GK | LB CB CB RB | LM CM CM RM | ST ST
4-3-3     GK | LB CB CB RB | CM CM CM    | LW ST RW   (LW/RW count as forwards)
3-5-2     GK | CB CB CB    | LM CM CM CM RM | ST ST
5-3-2     GK | LWB CB CB CB RWB | CM CM CM | ST ST
4-2-3-1   GK | LB CB CB RB | CDM CDM LM CAM RM | ST
4-5-1     GK | LB CB CB RB | LM CM CM CM RM    | ST
5-4-1     GK | LWB CB CB CB RWB | LM CM CM RM  | ST
```

4-2-3-1 is two holding midfielders behind a band of three; 4-5-1 is a flat
five. Same counts, different men in different jobs, different multipliers.

Once the slots are assigned, `shapeFor` returns the chosen shape — it already
does when the counts match — the engine applies that shape's multipliers, the
tactical pitch draws the men where they now are, and all four agree. **No
engine change is needed for this.**

How much it changes a player, precisely, so the advice on screen is honest:

- `slotFit` charges a man for crossing **lines**: 0.9 one line away, 0.75 two.
  Within a line it is 1.0 — a CM asked to play CAM loses nothing here.
- but `judgedAs` marks him against the **archetype of the slot he is given**,
  so that CM is now measured as an attacking midfielder. Within-line moves are
  not free; they are just not charged by `slotFit`.

The arranger assigns by cost: natural position first, then same line, then
rating, never putting an outfielder in goal, and showing every man it had to
move away from his position.

### The `shapeFor` fallback

Auto-arrange removes the common case. The fallback still matters when a side
drifts — a substitution leaves the lines uneven. Proposed rule, in order:

1. the chosen shape, if the eleven counts to it (today's behaviour);
2. otherwise, among shapes whose counts match the eleven exactly, the one the
   manager chose, then the club's saved shape, then the list;
3. otherwise the nearest by the existing weighting.

Step 2 is the fix for the ambiguity: it stops 4-2-3-1 winning on list order
alone when 4-5-1 was asked for.

### Four screens

Inside the existing Live Match page. The animated pitch, pinned scoreboard,
Done — Restart Play and commentary are untouched; Tactics is a **second tab**.

1. **Tactics tab** — the eleven by name in their lines, slot and fitness, the
   bench, and one truth line: *on the pitch now* against *saved in squad*.
2. **Change shape** — pick, see exactly which men move and what each costs,
   adjust, confirm. Nothing blocked.
3. **Queue a sub** — tap a player, pick a replacement, queue it. The match
   keeps running.
4. **The plan** — everything pending with Edit and Cancel, and the two
   counters a manager currently holds in his head.

### Phases, reordered around the decisions

| Phase | What ships | Touches | Risk |
|---|---|---|---|
| **1** | **Slot templates + auto-arrange.** Confirming a shape assigns `plays`, so the engine plays what was picked. Applies from the next minute. | `orders` path, new arranger module | low — no engine change |
| **2** | `shapeFor` prefers the chosen shape among equal-count shapes | `lib/lineup.ts` | low |
| **3** | Tactics tab: named XI, slots, fitness, bench, the truth line | new UI | low |
| **4** | Plan summary: pending changes, Edit, Cancel, counters | UI over `subQueue` | low |
| **5** | **Queued subs execute at a stoppage without a pause**, combined changes applied together and atomically | **new DB function + route** | medium |

Phase 1 is the one Ola asked for and is no longer cosmetic: it is the
difference between picking 4-5-1 and playing it. Phases 1–4 need no engine or
database change at all.

Phase 5 wants a sibling to `make_sub` that takes a stoppage minute instead of
an open pause, applies a whole plan in order inside one transaction so the
side is never briefly illegal, drops an individual substitution whose man has
become unavailable while keeping the rest, refuses a formation it cannot
apply whole, and keeps the five-substitution limit and the keeper rule. It
must not change what a pause does: a manager who wants to stop play and think
still can, and still spends a window for it.

### What must not break

- 5 substitutions, 3 pause windows, 7 shapes, 4 tactics
- the animated pitch, the pinned head, Done — Restart Play, commentary
- `advanceLive` re-reading the XI every minute, which is what makes any of
  this work
- the WAT / local-time labels
- mid-match changes living on the match and expiring at full time

### Testing

Against real state, not invented: `sim/formation-truth.ts` already measures
picked-versus-played across every human club and should go to zero. The
arranger needs its own `sim/` test over all seven shapes and all fifteen real
squads, asserting that after arranging, `shapeFor` returns the shape asked
for — which is the whole claim in one line.
