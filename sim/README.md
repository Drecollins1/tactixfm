# sim — the measuring harness

The engine is tuned by measurement. These scripts are what does the measuring,
rebuilt in chat 42 after the originals (`sim/measure-profiles`,
`sim/tune-qualities`, named in the engine's own comments) turned out never to
have been committed.

They use the real player generator and the real engine, so what they measure is
what managers get. Nothing here touches the database.

```bash
npx --yes tsx sim/selftest.ts      # run this FIRST -- known answers only
npx --yes tsx sim/baseline.ts      # what a match looks like, per tier
npx --yes tsx sim/formations.ts    # is any shape simply best?
npx --yes tsx sim/morale.ts        # what is turning up worth?
npx --yes tsx sim/tune-formations.ts   # re-fit the shape modifiers
npx --yes tsx sim/quality-baseline.ts  # re-measure QUALITY_BASELINE
npx --yes tsx sim/season.ts            # attentive vs dormant, whole seasons
```

Flags:

| flag | meaning |
|---|---|
| `--matches=N` / `--pairs=N` | how much to play (default 3000 / 400) |
| `--seed=N` | the dice. Same seed, same matches |
| `--plain` | field both sides with no attributes — the engine as chat 39 played it |
| `--tailored` | formations only: give each shape its own natural XI |
| `--tier=Gold` | formations only (default Bronze) |

**Always compare two seeds before believing a difference.** Three thousand
matches still move goals-per-match by about 0.05 on the dice alone, so a change
smaller than that is not a change. `formations.ts` prints a margin of error and
marks a pairing `(level)` when the gap is inside it; trust that column over the
raw percentage.

**`--plain` is the bisect.** Attributes are optional on the engine's `Player`
and absent means "an average player of his rating", so `--plain` is a switch
back to the pre-chat-40 engine. If a number looks wrong, run it both ways: that
says whether attributes caused it.

## What it found in chat 42

- `--plain` reproduces chat 39's recorded Bronze match almost exactly (2.67
  goals, 7.0% goalless, 25.6% draws, 42.3% home wins). The harness agrees with
  the old one, so its numbers can be trusted.
- **Attributes cost about 0.25 goals a match — found and fixed.** Zero-sum is
  enforced against the quality SHARES and holds exactly: a side's
  share-weighted edge measures 0.00. But the engine weights edges by the TUNE
  knobs, which are fitted to a different rule, and weighted that way an
  ordinary squad's edges came to −1.99 in attack, +1.20 in defence and +1.15
  in goal. Every normal side was quietly having two points taken off its
  attack and handed to its defence and keeper. `QUALITY_BASELINE` in
  `attributes.ts` now takes those means off, so an ordinary mix of profiles is
  worth nothing either way and only an unusual squad moves. Re-measure it with
  `sim/quality-baseline.ts`.

  My first attempt subtracted the baseline from every side, including sides
  loaded with no attributes at all — which handed those a phantom edge of the
  opposite sign and pushed goals to 2.97. It is only taken off a side that
  actually has attributes.
- **The formations were not balanced — now fixed.** Chat 39 recorded every
  shape inside 1.1 points of level; the real spread was about 7, with 4-3-3 on
  54.4% and 5-3-2 on 47.3%. The front-foot shapes were the strong ones. 4-4-2,
  the shape every club starts on, was already level at 49.6%.
  `sim/tune-formations.ts` re-fitted them — nothing moved by more than about 4%
  — and every shape now sits between 49.5% and 50.8%.
- **A squad still suits some shapes.** With the modifiers level, picking the
  best XI out of a real 25-man squad still leaves 5-3-2 near 52.5% and 4-3-3
  near 46.7%, because an AI squad holds 9 midfielders and only 5 forwards. That
  is the squad's doing, not the shape's, and it is not fixable in `FORMATIONS`.
  Ola's decision: keep it, because being short of forwards and playing 5-3-2
  until you sign one is managing.

## The mistake that made selftest.ts exist

The first version of this harness divided a side's points by three a match.
A draw awards **two**, so every share came out about 3.5 points low. On its own
that was just an offset — but `formations.ts` credits one shape with `share`
and the other with `100 - share`, so whichever shape came **first** in the list
was pushed down and whichever came **last** was pushed up. It duly reported
4-4-2 (first in `FORMATIONS`) as the worst shape in the game and 4-5-1 (last)
as the best, which is very nearly the reverse of the truth. The engine's
modifiers were re-fitted on that and pushed to production before it was caught.

What caught it was a morale run: a side on morale 50 was losing to an identical
side on morale 50. An impossible number is worth more than a plausible one.

**So: run `sim/selftest.ts` before trusting anything here, and after touching
`harness.ts`.** It checks only cases whose answers are known in advance —
identical sides are level, naming order decides nothing, a Gold side beats a
Bronze one, reversing a comparison mirrors it. None of the headline numbers in
this file would have survived it.
- **Goals do not rise with tier.** Chat 39 recorded Bronze 2.6, Gold 2.85,
  Elite 3.05. Every tier measures flat, around 2.66 at every tier now that the attribute bias is fixed, and 2.6
  without. That recorded gradient does not reproduce either way.

## The harnesses that do write — the bench only

Most of this directory measures pure functions and touches no database. A few
scripts cannot: a substitution that waits for a real whistle, or a manager
overriding auto-pick in the page, only exists end to end.

| script | what it plays |
|---|---|
| `queue-e2e.ts` | changes queued during play, made at the engine's own next stoppage |
| `live-manual-sub-e2e.ts` | Manual reaching the bench, and Positions & instructions agreeing with the pitch |

The rules they all keep:

- **the bench project only** (`rollover-bench`). The connection comes from
  `.env.test.local` and the project ref is checked by name before the first
  write; production is refused. A dev server's env is *not* the script's env,
  so `live-manual-sub-e2e.ts` also asks the server through its own route
  whether it can see a bench fixture, and stops if it cannot.
- **no credentials in the repository.** Keys come from `.env.test.local`, the
  test manager's sign-in from `.bench-test-account.local`
  (`bench-squad-account.ts setup` writes it); both are gitignored, and neither
  value is printed.
- **recorded before, put back after.** Every row to be touched is written to a
  gitignored file first, restored in a `finally` and on Ctrl-C, then read back
  and reported field by field. `live-manual-sub-e2e.ts restore` finishes the
  job if the process was killed outright.
