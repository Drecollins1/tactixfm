/**
 * Tactix FM — the live match screen's stylesheet.
 *
 * Lifted out of the page (chat 81) for one reason: /dev/match shows the
 * substitution planner with invented players, and a fixtures page wearing
 * different CSS from the real screen tests nothing worth knowing. Same
 * lesson /dev/offers learned when its own wrapper hid a 448px live page.
 *
 * Nothing here changed in the move.
 */

export const css = `

.ce-page {
  /* Night (December 2026): the same six names, the design system's values */
  --pitch:  #0D0B1E;
  --raised: #1B1A2E;
  --rule:   #34334D;
  --cream:  #F1F0F7;
  --muted:  #ABA9C3;
  --lamp:   #A78BFA;
  --lampbg: #7C3AED;

  min-height: 100dvh;
  background: var(--pitch);
  color: var(--cream);
  font-family: 'Barlow', system-ui, sans-serif;
  display: flex;
  justify-content: center;
  padding: 2rem 1.25rem 3rem;
}

.ce-frame { width: 100%; max-width: 30rem; }

.ce-mark {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  color: var(--muted);
  margin: 0 0 2rem;
}

.ce-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 1rem;
}
.ce-top .ce-mark { margin-bottom: 2rem; }

.ce-back {
  background: none;
  border: 0;
  padding: 0.2rem 0;
  color: var(--lamp);
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.95rem;
  cursor: pointer;
}
.ce-back:focus-visible { outline: 2px solid var(--lamp); outline-offset: 2px; }

/* his legs at a stoppage, and the line he stands in (chat 41) */
.ce-line {
  margin: 0.9rem 0 0.35rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.8rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--muted);
}

.ce-legs {
  display: block;
  height: 0.22rem;
  margin-top: 0.3rem;
  background: var(--rule);
  border-radius: 2px;
  overflow: hidden;
  max-width: 7rem;
}
.ce-legs i { display: block; height: 100%; border-radius: 2px; }
.ce-legs.fresh i  { background: #7CC4FA; }
.ce-legs.tiring i { background: var(--lamp); }
.ce-legs.spent i  { background: #FB923C; }
.ce-legs.hurtbar i { background: #7A2E3B; }

/* positions and instructions during a match (chat 41) */
.ce-orders { margin: 0.9rem 0 0.4rem; }
.ce-orderlist { list-style: none; margin: 0; padding: 0; }
.ce-orderlist li {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.4rem 0;
  border-bottom: 1px solid var(--rule);
}
.ce-oname {
  flex: 1;
  min-width: 0;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/*
  HIS OWN POSITION, BESIDE THE ONE HE IS PLAYING (Ola, 10 November: "Natural
  position must remain distinguishable from assigned position"). Small, grey
  and not a control: the dropdown beside it is the assignment.
*/
.ce-onat {
  font-style: normal;
  font-weight: 600;
  font-size: 0.68rem;
  letter-spacing: 0.04em;
  opacity: 0.62;
  margin-left: 0.4rem;
}
.ce-orderlist select {
  background: var(--raised);
  color: var(--cream);
  border: 1px solid var(--rule);
  border-radius: 4px;
  padding: 0.3rem 0.35rem;
  font: inherit;
  font-size: 0.9rem;
}
.ce-pushpick { display: inline-flex; gap: 0.25rem; }
/* the instruction, beside the slot and the arrows: narrow on purpose, so
   the row still fits a phone with a name, a slot, three buttons and this */
.ce-told {
  max-width: 8.5rem;
  background: var(--raised);
  border: 1px solid var(--rule);
  border-radius: 4px;
  color: var(--cream);
  font-size: 0.75rem;
  padding: 0.15rem 0.2rem;
}
.ce-pushpick button {
  width: 2.1rem;
  height: 2.1rem;
  background: var(--raised);
  border: 1px solid var(--rule);
  border-radius: 4px;
  color: var(--cream);
  font-size: 1rem;
  cursor: pointer;
}
.ce-pushpick button.on { background: var(--lampbg); color: #FFFFFF; border-color: var(--lampbg); }
.ce-pushpick button:disabled:not(.on) { opacity: 0.5; cursor: default; }

.ce-frame.live { padding-top: 0.25rem; }
.ce-frame.live .ce-meta { margin-top: 0; }
.ce-frame.live .ce-score { padding-bottom: 0.85rem; margin-bottom: 0.85rem; }

.ce-meta {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.9rem;
  color: var(--muted);
  margin: 0 0 0.75rem;
}

.ce-score {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding-bottom: 1.25rem;
  border-bottom: 1px solid var(--rule);
  margin-bottom: 1.25rem;
}

.ce-side {
  flex: 1;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.3rem;
  line-height: 1.1;
}

.ce-side:last-child { text-align: right; }

.ce-side.mine { color: var(--lamp); }

.ce-nums {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 2.4rem;
  line-height: 1;
  flex: none;
  display: flex;
  align-items: center;
  gap: 0.3rem;
}

.ce-nums em { font-style: normal; color: var(--muted); }

.ce-vs { font-size: 1.4rem; }

.ce-controls { margin-bottom: 1.75rem; }

.ce-ghost {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1rem;
  background: transparent;
  color: var(--lamp);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0.55rem 1rem;
  cursor: pointer;
}

.ce-ghost:focus-visible { outline: 2px solid var(--lamp); outline-offset: 2px; }

.ce-h2 {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1rem;
  color: var(--lamp);
  margin: 0 0 0.5rem;
  padding-bottom: 0.35rem;
  border-bottom: 1px solid var(--rule);
}

.ce-feed { list-style: none; margin: 0 0 2rem; padding: 0; }

.ce-feed li {
  display: flex;
  gap: 0.75rem;
  padding: 0.6rem 0;
  border-bottom: 1px solid var(--rule);
  line-height: 1.5;
}

.ce-min {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  color: var(--muted);
  width: 2.2rem;
  flex: none;
}

.ce-text { flex: 1; font-size: 0.95rem; }

.ce-feed li.t-goal,
.ce-feed li.t-own_goal,
.ce-feed li.t-penalty_goal { background: var(--raised); }

.ce-feed li.t-goal .ce-min,
.ce-feed li.t-own_goal .ce-min,
.ce-feed li.t-penalty_goal .ce-min { color: var(--lamp); }

.ce-feed li.t-goal .ce-text,
.ce-feed li.t-own_goal .ce-text,
.ce-feed li.t-penalty_goal .ce-text { font-weight: 500; }

.ce-feed li.t-kickoff .ce-text,
.ce-feed li.t-half_time .ce-text,
.ce-feed li.t-full_time .ce-text { color: var(--muted); }

.ce-stats { width: 100%; border-collapse: collapse; margin-bottom: 2rem; }

.ce-stats td, .ce-stats th {
  padding: 0.5rem 0.3rem;
  border-bottom: 1px solid var(--rule);
}

.ce-stats th {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.9rem;
  color: var(--muted);
  text-align: center;
}

.ce-stats .num {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.2rem;
  width: 3rem;
}

.ce-stats td.num:first-child { text-align: left; }
.ce-stats td.num:last-child { text-align: right; }

.ce-lede { font-size: 0.95rem; color: var(--muted); margin: 0 0 1.5rem; }

.ce-note { margin: 1rem 0 0; font-size: 0.9rem; }

.ce-note a { color: var(--lamp); }
.ce-livebar {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  margin-bottom: 1rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.1rem;
}

.ce-livetag {
  background: #E11D48;
  color: #fff;
  font-size: 0.8rem;
  letter-spacing: 0.06em;
  padding: 0.15rem 0.45rem;
  border-radius: 2px;
}

.ce-latest {
  background: var(--raised);
  border-left: 2px solid var(--lamp);
  padding: 0.7rem 0.85rem;
  margin: 0 0 1.75rem;
  font-size: 0.95rem;
  line-height: 1.5;
}
.ce-controls { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }

.ce-speed {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  background: transparent;
  color: var(--muted);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0.5rem 0.7rem;
  cursor: pointer;
}

.ce-speed.on { color: var(--lamp); border-color: var(--lamp); }

.ce-club {
  display: inline-block;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.75rem;
  color: var(--muted);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0 0.35rem;
  margin-right: 0.45rem;
  vertical-align: 0.1em;
}

.ce-club.ours { color: var(--lamp); border-color: var(--lamp); }

.ce-feed li.ours { border-left: 2px solid var(--lamp); padding-left: 0.5rem; }

.ce-card {
  display: inline-block;
  width: 0.6rem;
  height: 0.85rem;
  border-radius: 1px;
  margin-right: 0.45rem;
  vertical-align: -0.05em;
}

.ce-card.yellow { background: #F2C12E; }
.ce-card.red { background: #D93A2B; }

/* translateX only: the banner is anchored by its bottom edge now, and a
   -50% on Y would lift it back over the pitch it was moved off (chat 44) */
@keyframes ce-goal-in {
  0% { transform: translateX(-50%) scale(0.6); opacity: 0; }
  15% { transform: translateX(-50%) scale(1.08); opacity: 1; }
  25% { transform: translateX(-50%) scale(1); }
  85% { opacity: 1; }
  100% { opacity: 0; }
}

/**
 * THE CELEBRATION DOES NOT COVER THE GOAL (chat 44), AND IS NOT IN THE
 * COMMENTARY EITHER (chat 45).
 *
 * This was pinned at the middle of the viewport, which is exactly where the
 * pitch is: the one moment a manager most wants to watch -- the ball
 * crossing the line -- was hidden behind the word GOAL. Ola, after the
 * Arsenal match: "let managers see the actual goal before showing the
 * celebration." So it moved to the bottom of the screen -- which on a phone
 * is where the commentary is, and that is where he found it and said it had
 * gone missing.
 *
 * Both asks hold, so the celebration waits rather than moves: PitchStage
 * draws it over the middle of the PITCH, 700 ms after the ball is in the
 * net. This element is no longer that celebration. It stays because it
 * carries role="status" and is what a screen reader reads out, and a canvas
 * reads out nothing. One line, out of the way of the football.
 */
.ce-goal {
  position: fixed;
  left: 50%;
  bottom: 5.5rem;
  z-index: 50;
  transform: translateX(-50%);
  max-width: 90vw;
  text-align: center;
  padding: 0.35rem 0.8rem;
  border-radius: 4px;
  background: rgba(124, 58, 237, 0.94);
  color: #fff;
  font-size: 0.9rem;
  animation: ce-goal-in 3.5s ease-out forwards;
  pointer-events: none;
}

/*
  THE GOAL LINE, OUT OF THE WAY OF THE FOOT OF THE SCREEN (chat 96).

  Only while a stoppage is open, because only then is anything pinned down
  there. The two figures are the ones already in this file: 9.75rem is what
  .ce-swapbox uses to clear the Done bar, and 14.25rem clears the Confirm bar
  where it stands above Done. Nothing about the animation changes.
*/
.ce-goal.above-done {
  bottom: calc(9.75rem + env(safe-area-inset-bottom, 0px));
}

.ce-goal.above-confirm {
  bottom: calc(14.25rem + env(safe-area-inset-bottom, 0px));
}

.ce-goal strong {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1rem;
  letter-spacing: 0.04em;
}

.ce-goal span { font-size: 0.9rem; }

@media (prefers-reduced-motion: reduce) {
  .ce-goal { animation: none; }
}
.ce-pitch {
  display: block;
  width: 100%;
  height: auto;
  border-radius: 4px;
  margin: 0 0 1rem;
}

.ce-all { margin: 0 0 1.25rem; }
.ce-recent { margin: 0 0 1rem; }

.ce-recent li:first-child { background: var(--raised); }
.ce-sound {
  margin-left: auto;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.85rem;
  background: transparent;
  color: var(--muted);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0.3rem 0.6rem;
  cursor: pointer;
}

.ce-sound.on { color: var(--lamp); border-color: var(--lamp); }

.ce-after { margin: 0 0 1.5rem; }

.ce-places { display: flex; flex-direction: column; gap: 0.35rem; margin: 0 0 0.75rem; }

.ce-place {
  display: flex;
  align-items: baseline;
  gap: 0.6rem;
  padding: 0.5rem 0.6rem;
  border: 1px solid var(--rule);
  border-radius: 2px;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
}

.ce-place.ours { border-color: var(--lamp); }

.ce-place-name { flex: 1; font-weight: 700; }

.ce-place b { font-size: 1.2rem; }

.ce-place-pts { color: var(--muted); font-weight: 600; min-width: 3.5rem; text-align: right; }

.ce-earned {
  margin: 0;
  padding: 0.6rem 0.8rem;
  background: var(--raised);
  border-left: 2px solid #7CC4FA;
  font-weight: 500;
}
.ce-bench { margin: 0 0 1.5rem; }

/* the half-time talk, inside the stoppage panel (chat 42) */
.ce-htalk {
  margin: 0 0 0.7rem;
  padding-bottom: 0.7rem;
  border-bottom: 1px solid rgba(255, 255, 255, 0.12);
}

.ce-htalkread {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  margin: 0 0 0.45rem;
}

.ce-htalkread b { font-size: 0.9rem; }
.ce-htalkread span { font-size: 0.74rem; opacity: 0.65; }

.ce-pausebar {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  padding: 0.6rem 0.8rem;
  margin-bottom: 0.75rem;
  background: var(--raised);
  border-left: 2px solid var(--lamp);
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 1.1rem;
}

.ce-pausebar span { color: var(--lamp); font-weight: 700; }

.ce-tacticrow { display: flex; flex-wrap: wrap; gap: 0.4rem; margin: 0 0 1rem; }
@keyframes ce-net-flash {
  0%, 100% { opacity: 0; }
  20%, 60% { opacity: 0.6; }
}

@keyframes ce-ripple {
  0% { transform: scale(0.2); opacity: 0.9; }
  100% { transform: scale(1.8); opacity: 0; }
}

.ce-net rect { animation: ce-net-flash 0.45s ease-in-out 5; }

.ce-ripple { transform-box: fill-box; transform-origin: center; animation: ce-ripple 1.2s ease-out 2; }

@keyframes ce-tick-left {
  0% { transform: translateX(-110%); opacity: 0; }
  12%, 80% { transform: translateX(0); opacity: 1; }
  100% { transform: translateX(-110%); opacity: 0; }
}

@keyframes ce-tick-right {
  0% { transform: translateX(110%); opacity: 0; }
  12%, 80% { transform: translateX(0); opacity: 1; }
  100% { transform: translateX(110%); opacity: 0; }
}

.ce-tick.from-left { animation: ce-tick-left 5s ease-in-out forwards; }
.ce-tick.from-right { animation: ce-tick-right 5s ease-in-out forwards; }

@media (prefers-reduced-motion: reduce) {
  .ce-net rect, .ce-ripple, .ce-tick { animation: none; }
}
/*
  DONE -- RESTART PLAY, REACHABLE WHEREVER HE HAS SCROLLED TO (chat 93).

  It was sticky, and sticky only holds while its CONTAINER is on screen.
  Scrolled to the very bottom of a stoppage at 390px it came to rest at
  320-380, underneath the pinned pitch (which ends at 353 and sits at
  z-index 6), where it could not be tapped at all: a manager who had
  scrolled down to look at his bench could not then restart the match.

  Fixed, like .ce-swapbox below and .ce-tpdo.pinned, it stays in the one
  place for as long as the stoppage lasts. The slot is unchanged -- still
  4.6rem, still 4.81rem tall -- so every clearance worked out around it
  still holds: the swap box at 9.75rem, the Confirm bar at 9.6rem while a
  stoppage runs, the menu below at 4.6rem.

  z-index 7: over the page and the pinned pitch (6), under the Confirm bar
  (8), the swap box (9) and the menu (10).
*/
.ce-donebar {
  position: fixed;
  left: 50%;
  transform: translateX(-50%);
  width: min(100% - 2.5rem, 27.5rem);
  bottom: 0;
  z-index: 7;
  margin: 0;
  padding: 0.75rem 0 0.25rem;
  background: linear-gradient(to bottom, rgba(13,11,30,0), var(--pitch) 45%);
}

.ce-donebar .ce-go { margin: 0; }
.ce-choices {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 0.6rem;
  margin: 0 0 1.25rem;
}

.ce-choice {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.05rem;
  text-transform: capitalize;
  padding: 0.85rem 0.6rem;
  background: var(--raised);
  color: var(--cream);
  border: 1px solid var(--rule);
  border-radius: 3px;
  cursor: pointer;
}

.ce-choice.on {
  background: var(--lampbg);
  color: #FFFFFF;
  border-color: var(--lampbg);
}

.ce-choice:disabled:not(.on) { opacity: 0.45; cursor: default; }

.ce-choice.wide { grid-column: 1 / -1; width: 100%; }

.ce-choice.done {
  width: 100%;
  background: var(--lampbg);
  color: #FFFFFF;
  border-color: var(--lampbg);
  font-size: 1.15rem;
  padding: 1rem;
}

.ce-choice.done:disabled { opacity: 0.55; }
.ce-dugout { margin: 0 0 0.75rem; }

.ce-tactics4 {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 0.4rem;
  margin: 0 0 0.6rem;
}

.ce-pill {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  text-transform: capitalize;
  padding: 0.55rem 0.3rem;
  background: var(--raised);
  color: var(--cream);
  border: 1px solid var(--rule);
  border-radius: 3px;
  cursor: pointer;
}

.ce-pill.on { background: var(--lampbg); color: #FFFFFF; border-color: var(--lampbg); }

.ce-pill:disabled:not(.on) { opacity: 0.45; cursor: default; }

.ce-pill.wide { width: 100%; margin: 0 0 0.75rem; font-size: 0.9rem; }
/* the pitch: short enough that the action and the controls fit one screen */
.ce-pitch { max-height: 40vh; }

.ce-sub {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  color: var(--muted);
  margin: 1rem 0 0.4rem;
}

.ce-players { list-style: none; margin: 0; padding: 0; }

/* a man sent off is shown as gone and cannot be picked (18 November) */
.ce-gone .ce-p { opacity: .55; }
.ce-sentoff { display:block; margin-top:2px; color:#E2564A; font-weight:700; letter-spacing:.02em; }
.ce-p {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.55rem 0.5rem;
  background: transparent;
  color: var(--cream);
  border: 0;
  border-bottom: 1px solid var(--rule);
  border-left: 2px solid transparent;
  text-align: left;
  font-family: inherit;
  cursor: pointer;
}

.ce-p.on { background: var(--raised); border-left-color: var(--lamp); }

.ce-p:disabled { opacity: 0.4; cursor: default; }

.ce-p-pos {
  flex: none;
  width: 2.6rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.85rem;
  color: var(--muted);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0.1rem 0;
  text-align: center;
}

.ce-p.on .ce-p-pos { color: var(--lamp); border-color: var(--lamp); }

.ce-p-name {
  flex: 1;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.05rem;
  /* the name sits above his legs now (chat 41) */
  display: block;
  min-width: 0;
}

.ce-p-rate {
  flex: none;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.2rem;
}

.ce-swapbox {
  background: var(--raised);
  border: 1px solid var(--lamp);
  border-radius: 3px;
  padding: 0.7rem;
  margin: 0 0 1rem;
}

.ce-swaprow {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.3rem 0;
}

.ce-arrow {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.2rem;
  width: 1rem;
  text-align: center;
}

.ce-arrow.off { color: #FB923C; }
.ce-arrow.on { color: #7CC4FA; }

.ce-swapactions { display: flex; gap: 0.5rem; margin-top: 0.6rem; }

.ce-swapactions .ce-pill { flex: 1; }

/*
  THE SWAP COMES TO THE THUMB (chat 42, Ola: "during the live match and you try
  to make subs, you still have to scroll up to click Swap"). Picking the man
  coming on means scrolling down to the substitutes, and the box with both
  names and the button stayed at the top of the panel -- during a 30-second
  pause, with the match waiting. Same fix as the squad page, different screen.

  Three things share the foot of the screen while a pause is running, so they
  stack: the menu, then "Done -- restart play", then the swap box.
*/
.ce-donebar {
  bottom: calc(4.6rem + env(safe-area-inset-bottom, 0px));
}

.ce-swapbox {
  position: fixed;
  left: 50%;
  transform: translateX(-50%);
  /*
    CLEARING THE DONE BAR.

    8.6rem was enough while the Done bar sat in the flow at the foot of
    the bench and never pinned. Now that it pins, its 77px box stands
    between 4.6rem and 9.41rem above the bottom edge, and the swap box
    sat 13px into it. 9.75rem is the first round figure that clears it,
    with about 5px of air: 4.6rem for the bottom navigation, 4.81rem
    for the Done bar, the rest a gap.

    It lifts the swap box 18px in ordinary play too, where nothing is
    beneath it. That is the price of one number instead of a rule that
    has to know whether a stoppage is open.
  */
  bottom: calc(9.75rem + env(safe-area-inset-bottom, 0px));
  z-index: 9;
  width: min(100% - 2.5rem, 27.5rem);
  margin: 0;
  border-radius: 16px;
  box-shadow: 0 0.75rem 2rem rgba(0, 0, 0, 0.6);
}

/*
  So the last substitute can be scrolled clear of all of it.

  8rem was enough while the Done bar was sticky: at the foot of the page it
  dropped out of the way and the last name came clear. Fixed, it never
  moves, and its box stands between 4.6rem and 9.41rem -- so anything within
  9.41rem of the bottom would now be behind it for good. 10.5rem clears that
  with about 17px of air. It is the price of a Done button that can always
  be tapped, and it costs a little blank space at the end of the bench in
  ordinary play, where nothing is down there anyway.
*/
.ce-bench { padding-bottom: 10.5rem; }
/* a tighter live screen, so the pitch, the action and the controls all fit */
.ce-frame { padding-bottom: 0.5rem; }

.ce-livebar { margin-bottom: 0.6rem; }

.ce-recent { margin: 0.5rem 0 0.75rem; }

.ce-recent li { padding: 0.5rem 0; }

.ce-bench { margin-bottom: 1rem; }

.ce-bench .ce-note { margin-bottom: 0.6rem; }
.ce-tactics4.six { grid-template-columns: repeat(3, 1fr); }
.ce-shapepick {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  margin: 0 0 0.6rem;
}

.ce-shapepick span {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.9rem;
  color: var(--muted);
}

.ce-shapepick select {
  flex: 1;
  background: var(--raised);
  color: var(--cream);
  border: 1px solid var(--rule);
  border-radius: 3px;
  padding: 0.5rem 0.6rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1rem;
}
/* the page must never be wider than the screen: a long <option> used to
   stretch the select, which pushed the whole match page sideways */
/*
  CLIP, NOT HIDDEN -- one word, and it is the whole unlock.

  overflow-x: hidden makes overflow-y compute as auto, which turns
  .ce-page into a scroll container; position: sticky inside it then
  resolves against that box rather than the viewport and silently does
  nothing. That is why .ce-donebar below has been written sticky since
  chat 42 and has never once pinned.

  overflow-x: clip leaves overflow-y visible, so sticky works, and it
  still contains a child wider than the screen -- which is the job this
  rule was added for (a long <option> stretching the select). The
  hidden line stays in front as the fallback for anything older than
  Safari 16 / Chrome 90, where behaviour is exactly today's.

  Only the match page and /dev/match load matchCss, and both inject it
  inline, so no other page sees this.
*/
.ce-page { overflow-x: hidden; overflow-x: clip; }
/*
  THE SECOND HALF OF THE UNLOCK -- pin the head.

  One wrapper, one rule. .ce-livehead holds exactly what was already
  there: the score block, the live bar, the pitch. Nothing inside it is
  restyled. It exists only while the match is live, so the page before
  kickoff and after full time is untouched.

  The padding is cancelled by an equal negative margin, so at rest the
  layout is pixel-for-pixel what main renders; the space only shows
  itself once the head is pinned against the top of the screen.

  z-index 6 keeps it under the fixed swap box (9) and the goal banner
  (50), and over the commentary sliding beneath it.
*/
.ce-livehead {
  position: sticky;
  top: 0;
  z-index: 6;
  background: var(--pitch);
  padding: 0.5rem 0 0.4rem;
  margin: -0.5rem 0 -0.4rem;
}

/*
  THE PITCH STANDS ASIDE WHILE HE IS MANAGING (chat 95).

  display: none, not a remount. The canvas keeps its context, its ball and
  its animation frame, so closing the panel puts the match back exactly where
  it was rather than restarting it mid-move. The score block and the live bar
  above it are untouched: he still sees the score, the minute and LIVE.

  IT IS THE WRAPPER THAT IS HIDDEN, NOT THE CANVAS. PitchStage sets
  style={{ width: '100%', height: 'auto', display: 'block' }} on the canvas
  itself, and an inline style beats any selector short of !important -- the
  first version of this rule named .ce-pitch, the class landed, the rule was
  in the stylesheet, and the computed display stayed "block". So the canvas
  gets a plain wrapper with no inline style of its own, and that is what
  stands aside. Hiding an ancestor does not take the canvas's context away,
  so the animation is where it was when he closes the panel.

  .ce-livehead's own padding and negative margin are untouched, so nothing
  pinned below has to be re-measured.
*/
.ce-livehead.managing .ce-stage { display: none; }

/*
  "LATEST EVENT" (chat 95).

  A quiet label, not a heading: it tells him what he is reading without
  competing with the line itself for attention. The minute stays where it has
  always been, at the start of the line.
*/
.ce-latest { margin: 0.5rem 0 0.75rem; }

.ce-latest .ce-latestlab {
  margin: 0 0 0.15rem;
  font-size: 0.68rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted);
}

.ce-latest .ce-recent { margin: 0; }



.ce-shapepick { min-width: 0; }

.ce-shapepick select { width: 100%; min-width: 0; max-width: 100%; }

.ce-warn {
  margin: 0 0 0.75rem;
  padding: 0.55rem 0.7rem;
  background: var(--raised);
  border-left: 2px solid var(--lamp);
  font-size: 0.88rem;
  line-height: 1.45;
  color: var(--cream);
}

/*
  THE PLAN (chat 81). Changes decided in the first half, made at the whistle.
  It reads as a team sheet rather than a form: a numbered list he can see at a
  glance while the match runs, because he is watching the football, not this.
*/
.ce-plan { margin-top: 1rem; }

.ce-plan .ce-h2 { display: flex; justify-content: space-between; align-items: baseline; }

.ce-planlist { list-style: none; margin: 0.6rem 0 0; padding: 0; }

.ce-planlist li {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.55rem 0.7rem;
  margin-bottom: 0.4rem;
  background: var(--raised);
  border-left: 2px solid var(--lamp);
  font-size: 0.92rem;
  line-height: 1.4;
}

.ce-planlist li.no { border-left-color: #FB923C; }

.ce-planlist li > span:nth-child(2) { flex: 1; min-width: 0; }

.ce-planmark {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  width: 1.1rem;
  text-align: center;
  color: var(--lamp);
}

.ce-planlist li.ok .ce-planmark { color: #7CC4FA; }
.ce-planlist li.no .ce-planmark { color: #FB923C; }

/* 44px, the tap target this game holds itself to */
.ce-planx {
  min-height: 44px;
  min-width: 44px;
  padding: 0 0.6rem;
  font-size: 0.82rem;
  flex: 0 0 auto;
}

.ce-planout { margin: 0 0 0.9rem; }

.ce-planhead { margin: 0 0 0.5rem; font-weight: 600; }

.ce-planwarn { opacity: 0.75; font-size: 0.82rem; }

/*
  While planning there is no "Done -- restart play" bar beneath, so the Add
  box sits where that bar would have been rather than floating above a gap.
*/
.ce-plan .ce-swapbox { bottom: calc(4.6rem + env(safe-area-inset-bottom, 0px)); }

/*
  An injured substitute cannot come on -- make_sub refuses him -- so the
  planner greys him out. The dark legs bar alone left a manager tapping a
  button that would not answer, so he is told why in a word.
*/
.ce-hurt {
  display: block;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.7rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: #FB923C;
  margin-top: 0.15rem;
}

/*
  THE TACTICAL PITCH (chat 92).

  Ola: "it resembles a grid of rectangular cards, not a professional
  football tactics screen. Redesign it using the existing Squad pitch as a
  visual reference." So these are the squad page's own ideas -- a marked
  pitch, a round badge showing what a man is WORTH where he stands, his own
  rating struck through beside it when that costs him, and his name and
  legs hanging underneath taking no taps of their own.

  The places come from slotsFor() in lib/squadShape, the same function the
  squad page uses, so a 4-2-3-1 gets its five rows and a 3-5-2 its flat
  five without this file knowing anything about formations.
*/
.ce-tacticpitch { margin: 0 0 0.75rem; }

.ce-tp {
  background: var(--raised);
  border: 1px solid var(--rule);
  border-radius: 4px;
  padding: 0.65rem;
  margin: 0 0 0.75rem;
}

.ce-tphead {
  display: flex;
  gap: 0.6rem;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  margin-bottom: 0.55rem;
}
.ce-tphead strong { display: block; font-size: 1.05rem; line-height: 1.1; }
.ce-tpprop strong { color: var(--lamp); }
.ce-tpprop, .ce-tpsaved { text-align: right; }
.ce-tpsaved strong { color: var(--muted); font-weight: 600; font-size: 0.95rem; }

.ce-tplabel {
  display: block;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 0.68rem;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
  font-weight: 700;
}

.ce-tpmode { display: flex; gap: 0.35rem; margin-bottom: 0.5rem; }
.ce-tpmode .ce-pill { flex: 1; min-height: 44px; font-size: 0.8rem; }

.ce-tpcount {
  display: flex;
  justify-content: space-between;
  gap: 0.5rem;
  margin: 0 0 0.5rem;
  font-size: 0.74rem;
  color: var(--muted);
}
.ce-tpcount b { color: var(--cream); font-size: 0.9rem; }
.ce-tpcount em { font-style: normal; color: var(--lamp); }

/* ---- the pitch itself, after .sq-pitch on the squad page ---- */
.ce-tpitch {
  position: relative;
  height: var(--tph, 23rem);
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid #2B7A52;
  background: linear-gradient(#1D6A44, #1A623F);
}
.ce-tpitch .stripes {
  position: absolute; inset: 0;
  background: repeating-linear-gradient(180deg,
    rgba(255, 255, 255, 0.035) 0 28px, transparent 28px 56px);
}
.ce-tpitch .circle {
  position: absolute; left: 50%; top: 50%;
  width: 92px; height: 92px; margin: -46px 0 0 -46px;
  border: 1px solid rgba(255, 255, 255, 0.09); border-radius: 50%;
}
.ce-tpitch .halfway {
  position: absolute; left: 8px; right: 8px; top: 50%;
  height: 1px; background: rgba(255, 255, 255, 0.09);
}
.ce-tpitch .boxt {
  position: absolute; left: 50%; top: -1px;
  width: 128px; height: 34px; margin-left: -64px;
  border: 1px solid rgba(255, 255, 255, 0.09); border-top: 0;
}
.ce-tpitch .boxb {
  position: absolute; left: 50%; bottom: -1px;
  width: 138px; height: 24px; margin-left: -69px;
  border: 1px solid rgba(255, 255, 255, 0.09); border-bottom: 0;
}

/*
  A man. The BADGE alone is the target -- 44px of it -- and the name and
  legs hang below it out of the way, which is the lesson the squad page
  learned the hard way: a tap meant for a midfielder landing on the forward
  in front of him.
*/
.ce-tpman {
  position: absolute;
  transform: translate(-50%, -50%);
  display: grid;
  place-items: center;
  width: 54px; height: 44px;
  padding: 0; background: none; border: 0;
  color: var(--cream);
  font: inherit;
  cursor: pointer;
}
.ce-tpman:disabled { cursor: default; }
.ce-tpdiscwrap { position: relative; display: block; }
.ce-tpdisc {
  display: grid; place-items: center;
  width: 36px; height: 36px; border-radius: 50%;
  font-size: 14px; font-weight: 700;
  box-shadow: 0 2px 7px rgba(0, 0, 0, 0.55);
}
.w1 { color: #fff; background: #7C3AED; box-shadow: 0 2px 7px rgba(0,0,0,.55), inset 0 0 0 2px #C4B5FD; }
.w2 { color: var(--cream); background: #3A2C6B; box-shadow: 0 2px 7px rgba(0,0,0,.55), inset 0 0 0 2px #7C6BC4; }
.w3 { color: #D4D2E6; background: #25243B; box-shadow: 0 2px 7px rgba(0,0,0,.55), inset 0 0 0 2px #6B6987; }
.ce-tpman.picked .ce-tpdisc { box-shadow: 0 2px 7px rgba(0,0,0,.55), inset 0 0 0 3px var(--lamp); }
.ce-tpman.arriving .ce-tpdisc { box-shadow: 0 2px 7px rgba(0,0,0,.55), inset 0 0 0 2px #A78BFA; }

/* what he would be worth at home, struck through, pinned to the badge */
.ce-tpwas {
  position: absolute; top: -6px; right: -9px;
  min-width: 18px; height: 15px; padding: 0 3px; border-radius: 8px;
  background: var(--lamp); color: #14122A;
  font-size: 9px; font-weight: 700; line-height: 15px; text-align: center;
  text-decoration: line-through;
  box-shadow: 0 0 0 2px #0D0B1E;
}
.ce-tpin {
  position: absolute; top: -6px; left: -10px;
  padding: 0 4px; height: 15px; border-radius: 8px;
  background: #7C3AED; color: #fff;
  font-size: 9px; font-weight: 700; line-height: 15px; letter-spacing: 0.04em;
  box-shadow: 0 0 0 2px #0D0B1E;
}
.ce-tphurt {
  position: absolute; bottom: -4px; right: -6px;
  width: 15px; height: 15px; border-radius: 50%;
  background: #FB923C; color: #fff;
  font-size: 11px; font-weight: 700; line-height: 15px; text-align: center;
  box-shadow: 0 0 0 2px #0D0B1E;
}

.ce-tpunder {
  position: absolute; top: 100%; left: 50%;
  transform: translateX(-50%);
  margin-top: 1px;
  width: 64px;
  display: flex; flex-direction: column; align-items: center; gap: 1px;
  pointer-events: none;
}
.ce-tpslot {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 0.6rem; letter-spacing: 0.03em;
  color: var(--muted); font-weight: 700;
  white-space: nowrap;
}
.ce-tpname {
  font-size: 0.68rem; font-weight: 600; line-height: 1.1;
  text-align: center;
  overflow-wrap: break-word;
}
.ce-tpnums { font-size: 0.68rem; color: var(--muted); }

.ce-tphint {
  margin: 0.5rem 0 0;
  font-size: 0.78rem; color: var(--muted); text-align: center;
}

.ce-tpsubs {
  margin-top: 0.6rem;
  padding: 0.5rem 0.6rem;
  background: rgba(167, 139, 250, 0.07);
  border: 1px solid rgba(167, 139, 250, 0.3);
  border-radius: 4px;
}
.ce-tpswap {
  display: flex; flex-direction: column; gap: 0.1rem;
  padding: 0.3rem 0;
  border-bottom: 1px solid var(--rule);
  font-size: 0.78rem;
}
.ce-tpswap:last-of-type { border-bottom: 0; }
.ce-tpswap .off { color: #FB923C; }
.ce-tpswap .on { color: #7CC4FA; }
.ce-tpswap i { font-style: normal; color: var(--muted); }

.ce-tpnotes { margin: 0.55rem 0 0; padding: 0; list-style: none; }
.ce-tpnotes li {
  font-size: 0.76rem; line-height: 1.35; color: var(--muted);
  padding: 0.3rem 0 0.3rem 0.5rem;
  border-left: 2px solid var(--rule);
  margin-bottom: 0.25rem;
}
.ce-tpnotes li.hard { border-left-color: var(--lamp); color: #D4D2E6; }
.ce-tpnotes strong { color: var(--cream); }

.ce-tpbench { margin-top: 0.6rem; }
.ce-tpbenchrow {
  display: flex; gap: 0.3rem;
  overflow-x: auto; padding-bottom: 0.2rem; margin-top: 0.3rem;
}
.ce-tpsub {
  flex: 0 0 auto; min-width: 4.6rem;
  background: var(--pitch); border: 1px solid var(--rule); border-radius: 4px;
  padding: 0.3rem 0.35rem; text-align: center;
  display: flex; flex-direction: column; gap: 0.1rem;
}
.ce-tpsub.arriving { border-color: #7C3AED; background: rgba(124, 196, 250, 0.12); }
/*
  A SUBSTITUTE YOU CAN TAP (Ola, 10 November). The chip becomes a button once
  a man in the side is picked, so it has to lose the button chrome and keep
  the chip's own; the ring says which ones are live, the same lamp colour the
  picked man on the pitch already wears.
*/
button.ce-tpsub { font: inherit; color: inherit; cursor: pointer; }
.ce-tpsub.pickable { border-color: var(--lamp); }
.ce-tpsub.pickable:active { background: rgba(167, 139, 250, 0.14); }

.ce-pill.now { border-color: #4A4870; color: var(--cream); }

.ce-tpdo { display: flex; gap: 0.5rem; margin-top: 0.6rem; }
.ce-tpdo .ce-pill { flex: 1; min-height: 46px; }

/*
  CONFIRM STAYS WHERE THE THUMB IS (chat 93, Ola: "I should never have to
  scroll through the pitch and substitutes just to confirm").

  The pitch and the eleven names below it are taller than a phone, so the
  Confirm button sat off the bottom of a proposal the manager was looking at.
  Pinned, it rides with him.

  THE FOOT OF THE SCREEN IS CROWDED, so this takes a numbered slot rather
  than guessing (measured on a 390px screen, 3 November):

    bottom menu     fixed, z 10, 0 - 4.6rem
    Done bar        sticky,       4.6 - 9.41rem, only while a stoppage runs
    swap box        fixed, z 9,   9.75rem and up, only while two men are picked

  .pinned sits just above the menu. .above-done clears the Done bar as well.
  When the swap box is out the caller passes 'none' and no class is added at
  all, so the two never argue over the same inch.

  z-index 8: under the swap box (9) and the menu (10), over the page.

  FIXED, NOT STICKY -- and that is a measurement, not a preference. Sticky
  only holds while the element's CONTAINER is on screen, and the container
  here is the Team Management panel. Scroll past the panel and a sticky bar
  goes with it: measured at 390px during a stoppage, the bar sat at -263 to
  -203, off the top of the screen, which is the very thing this is meant to
  stop. Fixed is what .ce-swapbox already does, a few lines up, for the same
  reason. The bar is only rendered while a proposal exists, so "fixed" lasts
  exactly as long as the editing does.
*/
.ce-tpdo.pinned {
  position: fixed;
  left: 50%;
  transform: translateX(-50%);
  width: min(100% - 2.5rem, 27.5rem);
  bottom: calc(4.6rem + env(safe-area-inset-bottom, 0px));
  z-index: 8;
  margin: 0;
  padding: 0.6rem;
  background: var(--raised);
  border: 1px solid var(--rule);
  border-radius: 16px;
  box-shadow: 0 0.75rem 2rem rgba(0, 0, 0, 0.6);
}

.ce-tpdo.pinned.above-done {
  bottom: calc(9.6rem + env(safe-area-inset-bottom, 0px));
}

/*
  WHAT IS STILL WAITING, IN ONE LINE (chat 93, Ola: "automatically dismiss its
  draft Pending Changes panel ... retain a small, clear '2 substitutions
  waiting' indicator").

  Collapsing is a thing the SCREEN does. Nothing is sent, so nothing queued is
  cancelled by it -- the changes are on the match row and the engine will make
  them whether this panel is open or shut.
*/
.ce-pendchip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
  margin: 0.75rem 0 0;
  padding: 0.55rem 0.7rem;
  background: var(--raised);
  border-left: 2px solid var(--lamp);
}

.ce-pendchip strong {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 0.92rem;
  color: var(--cream);
}

.ce-pendchip .ce-link { min-height: 44px; padding: 0 0.2rem; }
.ce-pill.go { background: var(--lampbg); color: #FFFFFF; border-color: var(--lampbg); font-weight: 700; }

.ce-tpfoot {
  margin: 0.45rem 0 0;
  font-size: 0.74rem; line-height: 1.35; color: var(--muted);
}

/*
  PENDING CHANGES (chat 92, phase 4). A list of things that have not
  happened yet, which is why every row carries a way out of it.
*/
.ce-pend {
  background: var(--raised);
  border: 1px solid var(--rule);
  border-radius: 4px;
  padding: 0.6rem;
  margin: 0 0 0.75rem;
}

.ce-pendrow {
  display: flex;
  gap: 0.5rem;
  align-items: flex-start;
  padding: 0.5rem 0;
  border-bottom: 1px solid var(--rule);
}
.ce-pendrow:last-of-type { border-bottom: 0; }
.ce-pendrow.broken { background: rgba(251, 146, 60, 0.08); }

.ce-pendwhat { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 0.12rem; }
.ce-pendkind {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 0.64rem;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
  font-weight: 700;
}
.ce-pendwhat strong { font-size: 0.95rem; }
.ce-pendoff, .ce-pendon { font-size: 0.8rem; }
.ce-pendoff b, .ce-pendon b {
  display: inline-block;
  min-width: 7.6rem;
  font-size: 0.64rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  font-weight: 700;
}
.ce-pendoff b { color: #FB923C; }
.ce-pendon b { color: #7CC4FA; }
.ce-pendoff i, .ce-pendon i { font-style: normal; color: var(--muted); }
.ce-pendwhen { font-size: 0.72rem; color: var(--muted); line-height: 1.3; }

.ce-pendacts { flex: 0 0 auto; display: flex; flex-direction: column; gap: 0.2rem; }
.ce-link {
  background: none;
  border: 0;
  color: var(--lamp);
  font: inherit;
  font-size: 0.78rem;
  font-weight: 600;
  padding: 0 0.3rem;
  min-height: 44px;
  cursor: pointer;
}
.ce-link.warn { color: #FB923C; }
.ce-link:disabled { opacity: 0.45; cursor: default; }

.ce-pendsums {
  display: flex;
  flex-wrap: wrap;
  gap: 0.2rem 0.9rem;
  margin-top: 0.5rem;
  padding-top: 0.5rem;
  border-top: 1px solid var(--rule);
  font-size: 0.74rem;
  color: var(--muted);
}
.ce-pendsums b { color: var(--cream); font-size: 0.9rem; }

/* ---------------------------------------------------------------- cards
   The marker a manager looks for while picking a substitute (chat 93).
   Sized to be legible on a phone without crowding the name beside it. */
.ce-cardmark {
  display: inline-flex;
  align-items: center;
  gap: 0.18rem;
  margin-left: 0.3rem;
  vertical-align: -0.08em;
}
.ce-card {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 0.62rem;
  height: 0.86rem;
}
.ce-card svg { width: 100%; height: 100%; display: block; }
.ce-card svg rect { stroke: rgba(0, 0, 0, 0.45); stroke-width: 0.7; }
.ce-card-yellow svg rect { fill: #f3c623; }
.ce-card-red svg rect { fill: #d7263d; }
.ce-cardcount {
  position: absolute;
  font-size: 0.5rem;
  font-weight: 800;
  line-height: 1;
  color: #2b2000;
}
.ce-cardword {
  font-size: 0.62rem;
  font-weight: 700;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: var(--muted);
}
.ce-cardmark-off .ce-cardword { color: #ff8d9b; }

/* A man who has been sent off is not a man you can pick. He stays on the
   list, named and marked, because hiding him would read as a bug. */
.ce-off {
  opacity: 0.55;
  filter: grayscale(0.4);
}
.ce-off button, button.ce-off { pointer-events: none; }
.ce-tpman.ce-off .ce-tpdisc {
  border-color: #d7263d;
  box-shadow: 0 0 0 2px rgba(215, 38, 61, 0.35);
}
`
