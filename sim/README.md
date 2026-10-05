# sim — the measuring harness

The engine is tuned by measurement. These scripts are what does the measuring,
rebuilt in chat 42 after the originals (`sim/measure-profiles`,
`sim/tune-qualities`, named in the engine's own comments) turned out never to
have been committed.

They use the real player generator and the real engine, so what they measure is
what managers get. Nothing here touches the database.

```bash
npx --yes tsx sim/baseline.ts      # what a match looks like, per tier
npx --yes tsx sim/formations.ts    # is any shape simply best?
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
- **Attributes cost about 0.25 goals a match** and add roughly 2 points of
  draws and 2 of goalless games. `attributes.ts` says the chat-39 tuning
  "survives untouched"; it does for team strength, but not for goals. The
  defensive knobs (`qKeeper` 1.844, `qCover` 1.526) are far heavier than the
  attacking ones (`qConversion` 0.287, `qAerial` 0.3), so both sides defending
  better is not cancelled out by both sides attacking better.
- **The formations are not balanced.** Chat 39 recorded every shape inside 1.1
  points of level; the spread is about 8. 4-4-2 — the default every club starts
  on — is the worst shape in the game and loses to four of the other five
  beyond any margin of error. True with attributes on, with them off, and with
  each shape given its own natural XI, so it is the shape modifiers themselves.
- **Goals do not rise with tier.** Chat 39 recorded Bronze 2.6, Gold 2.85,
  Elite 3.05. Every tier measures flat, around 2.4 with attributes and 2.6
  without. That recorded gradient does not reproduce either way.
