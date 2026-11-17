/**
 * Tactix FM — the guest preview's own chrome  (/look-around)
 *
 * ONLY THE CHROME. The header, the demo flag, the four tabs and the two
 * doors out of here. Everything inside a tab brings its own styling with
 * it, because everything inside a tab is a real screen of the game --
 * matchCss for the tactical pitch, MarketScreen's own for the market. A
 * second copy of those rules here is how two screens start to drift.
 *
 * The palette is the front door's, named the same way, so the preview looks
 * like the page the visitor just came from rather than like a different
 * product.
 */
export const css = `
.lk {
  --pitch:  #0B1712;
  --raised: #132019;
  --rule:   #26372D;
  --cream:  #EDE7D9;
  --muted:  #869A8D;
  --lamp:   #E9A13B;

  min-height: 100dvh;
  background: var(--pitch);
  color: var(--cream);
  font-family: 'Barlow', system-ui, sans-serif;
  /* the tab bar is fixed at the foot on a phone; this is its room */
  padding-bottom: 5.2rem;
}

/* ------------------------------------------------------------- the head */

.lk-top {
  position: sticky;
  top: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.6rem 0.9rem;
  background: rgba(11, 23, 18, 0.94);
  backdrop-filter: blur(6px);
  border-bottom: 1px solid var(--rule);
}
.lk-mark {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.02rem;
  letter-spacing: 0.02em;
  margin: 0;
  color: var(--cream);
  text-decoration: none;
}
.lk-chip {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.68rem;
  letter-spacing: 0.1em;
  color: #14100A;
  background: var(--lamp);
  border-radius: 2px;
  padding: 0.12rem 0.38rem;
}
.lk-club {
  font-size: 0.84rem;
  color: var(--muted);
  margin: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.lk-top .lk-cta { margin-left: auto; }

.lk-cta {
  background: var(--lamp);
  color: #14100A;
  border: 0;
  border-radius: 2px;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.92rem;
  padding: 0.5rem 0.75rem;
  text-decoration: none;
  white-space: nowrap;
}
.lk-cta.big {
  display: block;
  font-size: 1.2rem;
  padding: 0.95rem 1rem;
  text-align: center;
}
.lk-cta:focus-visible { outline: 2px solid var(--cream); outline-offset: 3px; }

/* what this is, said once, in the only place a visitor cannot miss it */
.lk-flag {
  margin: 0;
  padding: 0.45rem 0.9rem;
  background: rgba(233, 161, 59, 0.1);
  border-bottom: 1px solid rgba(233, 161, 59, 0.35);
  color: #F0C572;
  font-size: 0.8rem;
  line-height: 1.45;
}
.lk-flag b { color: var(--lamp); font-weight: 700; }
.lk-flag .full { display: none; }
@media (max-width: 46rem) { .lk-flag { font-size: 0.76rem; line-height: 1.4; } }
@media (min-width: 30rem) {
  .lk-flag .brief { display: none; }
  .lk-flag .full { display: inline; }
}

/* ------------------------------------------------------------ the areas */

.lk-body { max-width: 46rem; margin: 0 auto; }

.lk-area { padding: 0.7rem 0.9rem 1.4rem; }
.lk-area h2 {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.35rem;
  margin: 0 0 0.2rem;
}
.lk-say {
  margin: 0 0 0.9rem;
  color: var(--muted);
  font-size: 0.9rem;
  line-height: 1.5;
}
.lk-say b { color: var(--cream); font-weight: 600; }

.lk-card {
  background: var(--raised);
  border: 1px solid var(--rule);
  border-radius: 4px;
  padding: 0.75rem 0.85rem;
  margin: 0 0 0.85rem;
}
.lk-card h3 {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1rem;
  margin: 0 0 0.5rem;
  color: var(--cream);
}

.lk-note {
  margin: 0.6rem 0 0;
  font-size: 0.78rem;
  line-height: 1.45;
  color: var(--muted);
}

/* a demo-only outcome, so it can never read as something that happened */
.lk-demo-said {
  margin: 0.7rem 0 0;
  padding: 0.6rem 0.7rem;
  background: rgba(233, 161, 59, 0.08);
  border: 1px solid rgba(233, 161, 59, 0.35);
  border-left: 2px solid var(--lamp);
  border-radius: 3px;
  font-size: 0.84rem;
  line-height: 1.5;
  color: #F0C572;
}
.lk-demo-said b { color: var(--lamp); }

/* --------------------------------------------------------- the tab bar */

.lk-tabs {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 40;
  display: flex;
  background: rgba(11, 23, 18, 0.97);
  backdrop-filter: blur(6px);
  border-top: 1px solid var(--rule);
  padding-bottom: env(safe-area-inset-bottom, 0);
}
.lk-tabs button {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.2rem;
  padding: 0.55rem 0.2rem 0.6rem;
  background: none;
  border: 0;
  color: var(--muted);
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 0.76rem;
  font-weight: 600;
  cursor: pointer;
}
.lk-tabs button.on { color: var(--lamp); }
.lk-tabs svg {
  width: 22px;
  height: 22px;
  fill: currentColor;
}
/* the pitch is drawn with a pen, not poured; the other three are solid */
.lk-tabs svg.line {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* ------------------------------------------------------------ the doors */

.lk-doors {
  padding: 0.4rem 0.9rem 1.6rem;
  border-top: 1px solid var(--rule);
  margin-top: 0.5rem;
}
.lk-doors p {
  margin: 0.7rem 0 0;
  font-size: 0.86rem;
  color: var(--muted);
  text-align: center;
}
.lk-doors a.plain { color: var(--lamp); }


/* ----------------------------------------------------- the match area */

/*
  THE PITCH NEVER WIDENS A PHONE -- and on a desktop it is capped as well.
  Left to fill 46rem it stands 432 pixels tall, which puts the tactics on
  the fold of a laptop and the line that answers a switch below it. 560 is
  the width at which the match, the cue, the four buttons and the answer all
  sit on screen together, which is the whole point of the opening view.
*/
.lk-area canvas { max-width: min(100%, 560px, 68vh); height: auto; display: block; margin: 0 auto; }

/*
  PINNING THE MATCH, FROM THE PAGE THAT ALREADY DOES IT.

  app/match/[id]/matchCss.ts pins .ce-livehead -- the score block, the live
  bar and the pitch -- with position: sticky, top 0, a small padding and an
  equal negative margin so that at rest the layout is unchanged and the
  space only appears once the head is against the top of the screen. This is
  the same rule with this page's own offsets, because this page has its own
  furniture above the match:

    a phone      the header alone is above it
    a desktop    the header and the row of four tabs

  TWO THINGS IT NEEDS TO WORK, both learned on the live page:

    1. overflow-x: hidden on an ancestor makes that ancestor a scroll
       container and sticky then has nothing to stick to. overflow-x: clip
       does not, so .lk uses clip -- the preview needs it because the market
       screen inside it is laid out edge to edge.
    2. sticky only holds while its own container is on screen, which is why
       the wrapper is the head itself and not the whole area.

  z-index 20: under the header (30) and the tab bar (40), over the
  commentary and the controls sliding beneath it.
*/
.lk { overflow-x: clip; }

.lk-head {
  position: sticky;
  top: var(--lk-pin, 3.65rem);
  z-index: 20;
  background: var(--pitch);
  padding: 0.4rem 0 0.4rem;
  margin: -0.4rem 0 -0.4rem;
}

.lk-board {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
}
.lk-side {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.95rem;
  color: var(--cream);
}
.lk-side.right { text-align: right; }
.lk-score {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.7rem;
  letter-spacing: 0.02em;
}
.lk-clock {
  display: flex;
  justify-content: center;
  align-items: baseline;
  gap: 0.5rem;
  margin: 0 0 0.35rem;
  font-size: 0.82rem;
  color: var(--muted);
}
.lk-clock b {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 1rem;
  color: var(--lamp);
}

.lk-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin: 0.7rem 0 0.9rem;
}
.lk-controls button, .lk-pills button {
  background: var(--raised);
  color: var(--cream);
  border: 1px solid var(--rule);
  border-radius: 2px;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.92rem;
  padding: 0.5rem 0.8rem;
  cursor: pointer;
}
.lk-controls button.on, .lk-pills button.on {
  background: var(--lamp);
  color: #14100A;
  border-color: var(--lamp);
}
.lk-pills { display: flex; flex-wrap: wrap; gap: 0.4rem; }

.lk-feed { list-style: none; margin: 0; padding: 0; }
.lk-feed li {
  display: flex;
  gap: 0.6rem;
  padding: 0.35rem 0;
  border-bottom: 1px solid rgba(38, 55, 45, 0.6);
  font-size: 0.88rem;
  line-height: 1.45;
}
.lk-feed li:last-child { border-bottom: 0; }
.lk-feed b {
  flex: none;
  width: 2.2rem;
  color: var(--lamp);
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
}

.lk-tell { list-style: none; margin: 0; padding: 0; }
.lk-tell li {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.3rem 0;
}
.lk-tell .who {
  flex: 1;
  min-width: 0;
  font-size: 0.9rem;
  display: flex;
  align-items: baseline;
  gap: 0.4rem;
}
.lk-tell .who i {
  font-style: normal;
  font-size: 0.74rem;
  color: var(--muted);
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  letter-spacing: 0.04em;
}
.lk-tell select {
  flex: none;
  max-width: 10.5rem;
  background: var(--pitch);
  color: var(--cream);
  border: 1px solid var(--rule);
  border-radius: 2px;
  font-family: inherit;
  font-size: 0.86rem;
  padding: 0.35rem 0.4rem;
}


/*
  THE SUBSTITUTION COUNTERS ARE NOT THIS SCREEN'S BUSINESS. TacticalPitch
  prints made / waiting / left / stoppages because in a live match they are
  the budget a manager is spending. The preview makes no substitutions, so
  the row would read four zeroes and imply a control that is not there.
*/
.lk-area .ce-tpcount { display: none; }


/*
  ABOVE THE FOLD, ON A PHONE AS WELL (Ola, 17 November). A visitor must be
  able to see the match and change how his side plays without scrolling, so
  everything between the header and the pitch is kept to two short lines and
  the tactics sit against the pitch rather than under the commentary.
*/

/* read by a screen reader, not drawn: the tab bar is the visible heading */
.lk-offscreen {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.lk-fixture {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.5rem;
  margin: 0 0 0.5rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 1.05rem;
  font-weight: 600;
}
.lk-fixture b { font-weight: 700; color: var(--lamp); }
.lk-fixture span {
  font-family: 'Barlow', system-ui, sans-serif;
  font-size: 0.78rem;
  font-weight: 400;
  color: var(--muted);
}

.lk-try {
  margin: 0.6rem 0 0;
  padding: 0.6rem 0.7rem 0.7rem;
  background: var(--raised);
  border: 1px solid var(--rule);
  border-left: 2px solid var(--lamp);
  border-radius: 4px;
}
.lk-cue {
  margin: 0 0 0.5rem;
  font-size: 0.86rem;
  line-height: 1.45;
  color: var(--muted);
}
.lk-cue b { color: var(--cream); font-weight: 600; }
.lk-cue .full { display: none; }
@media (min-width: 30rem) {
  .lk-cue .brief { display: none; }
  .lk-cue .full { display: inline; }
}

/*
  A SHORT SCREEN GIVES NOTHING AWAY. On a 640-tall phone the four tactics sat
  behind the tab bar by a few pixels, which is as good as not being there, so
  every band above them is tightened rather than the pitch being shrunk again.
*/
@media (max-height: 720px) {
  .lk-area { padding-top: 0.5rem; }
  .lk-flag { padding: 0.35rem 0.9rem; }
  .lk-fixture { margin-bottom: 0.3rem; font-size: 0.95rem; }
  .lk-clock { margin-bottom: 0.2rem; }
  .lk-try { margin-top: 0.45rem; padding: 0.5rem 0.6rem 0.55rem; }
  .lk-cue { margin-bottom: 0.4rem; }
  .lk-controls { margin: 0.5rem 0 0.7rem; }
}

.lk-switched {
  margin: 0.55rem 0 0;
  font-size: 0.8rem;
  line-height: 1.45;
  color: var(--muted);
}
.lk-switched b { color: var(--lamp); font-weight: 600; }

/* ----------------------------------------------------- the squad area */

.lk-men { list-style: none; margin: 0; padding: 0; }
.lk-men li {
  display: flex;
  align-items: baseline;
  gap: 0.55rem;
  padding: 0.32rem 0;
  border-bottom: 1px solid rgba(38, 55, 45, 0.6);
  font-size: 0.88rem;
}
.lk-men li:last-child { border-bottom: 0; }
.lk-men b {
  flex: none;
  width: 1.9rem;
  color: var(--lamp);
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 0.95rem;
}
.lk-men .nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lk-men .pos {
  flex: none;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 0.78rem;
  letter-spacing: 0.04em;
  color: var(--cream);
}
.lk-men .pos i { font-style: normal; color: var(--muted); margin-left: 0.3rem; }
.lk-men .pr {
  flex: none;
  width: 9rem;
  text-align: right;
  font-size: 0.76rem;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ---------------------------------------------------- the league area */

.lk-table { width: 100%; border-collapse: collapse; font-size: 0.86rem; }
.lk-table th {
  text-align: left;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.74rem;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
  padding: 0 0.25rem 0.35rem;
  border-bottom: 1px solid var(--rule);
}
.lk-table td {
  padding: 0.34rem 0.25rem;
  border-bottom: 1px solid rgba(38, 55, 45, 0.5);
}
.lk-table tr:last-child td { border-bottom: 0; }
.lk-table .n { text-align: right; width: 1.9rem; }
.lk-table .pts { color: var(--cream); font-weight: 700; }
.lk-table .club { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 9rem; }
.lk-table tr.mine td { background: rgba(233, 161, 59, 0.1); color: var(--lamp); }
.lk-table tr.mine .club { font-weight: 700; }

.lk-results { list-style: none; margin: 0; padding: 0; }
.lk-results li {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: baseline;
  gap: 0.5rem;
  padding: 0.35rem 0;
  border-bottom: 1px solid rgba(38, 55, 45, 0.6);
  font-size: 0.88rem;
}
.lk-results li:last-child { border-bottom: 0; }
.lk-results .side { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lk-results .side.right { text-align: right; }
.lk-results .side.mine { color: var(--lamp); font-weight: 600; }
.lk-results b {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 0.95rem;
}
.lk-results b.v { color: var(--muted); font-weight: 600; }
.lk-results i {
  grid-column: 1 / -1;
  font-style: normal;
  font-size: 0.74rem;
  color: var(--muted);
}

.lk-link {
  background: none;
  border: 0;
  padding: 0;
  color: var(--lamp);
  font: inherit;
  text-decoration: underline;
  cursor: pointer;
}

/* -------------------------------------------------- the market screen */

/*
  MarketScreen lays itself out edge to edge, as it does on /market where it
  owns the page. Here it sits inside an area that has gutters, so the gutters
  are given back to it and it looks like the screen it is.
*/
.lk-wrap { margin: 0 -0.9rem; }
@media (min-width: 46rem) {
  .lk-wrap { margin: 0 -1.1rem; }
}

@media (min-width: 46rem) {
  /* the tabs are sticky under the header on a desktop, so the match pins below both */
  .lk { --lk-pin: 6.5rem; }
  .lk { padding-bottom: 1rem; }
  .lk-tabs {
    position: sticky;
    /* the header is 3.6rem tall; 3.1 put the tabs eight pixels over it */
    top: 3.65rem;
    bottom: auto;
    max-width: 46rem;
    margin: 0 auto;
    border-top: 0;
    border-bottom: 1px solid var(--rule);
  }
  .lk-tabs button { flex-direction: row; gap: 0.45rem; padding: 0.7rem 0.4rem; font-size: 0.92rem; }
  .lk-area { padding: 1.2rem 1.1rem 1.6rem; }
}
`
