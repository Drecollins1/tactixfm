/**
 * Tactix FM — the match screen held sideways (December 2026).
 *
 * Loaded AFTER matchCss, which still styles everything inside the dugout --
 * the tactical pitch, the planner, the swap box, the pending list -- in the
 * Night colours it now carries. This file only lays the screen out the way
 * the canvas mock-up draws it, and undoes the portrait page's habit of
 * pinning bars to the foot of the window: in landscape those bars stick to
 * the foot of the dugout panel instead, which is where the hand already is.
 */

export const landscapeCss = `
main.txg.ce-page.mx {
  display: flex; flex-direction: column; gap: .75rem;
  justify-content: flex-start; align-items: stretch;
  height: 100dvh; min-height: 0; padding: .9rem 1.1rem;
  background: transparent; color: var(--tx-text); font-family: var(--tx-body);
}

/* ------------------------------------------------------------- the head */
.mx-head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 1rem; min-height: 3.25rem; }
.mx-headleft, .mx-headright { display: flex; align-items: stretch; gap: .5rem; min-width: 0; }
.mx-headright { flex: none; align-items: center; }
.mx-ib {
  flex: none; width: 3.25rem; height: 3.25rem; border-radius: .75rem; border: 1px solid var(--tx-rule);
  background: var(--tx-panel); color: var(--tx-text); display: flex; align-items: center; justify-content: center;
  cursor: pointer; padding: 0; text-decoration: none;
}
.mx-ib:hover { background: var(--tx-panel2); }
.mx-ib svg, .mx-btn svg, .mx-chip svg { width: 1.375rem; height: 1.375rem; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
main.mx a.mx-ib { color: var(--tx-text); }
.mx-clock {
  position: relative; flex: none; min-width: 6.5rem; height: 3.25rem; border-radius: .75rem; overflow: hidden;
  background: var(--tx-panel); border: 1px solid var(--tx-rule); display: flex; align-items: center; justify-content: center;
}
.mx-clock span { font: 600 1.5rem/1 var(--tx-body); font-variant-numeric: tabular-nums; }
.mx-clock::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: .25rem; background: var(--tx-rule); }
.mx-clock i { position: absolute; left: 0; bottom: 0; height: .25rem; background: var(--tx-accent); z-index: 1; transition: width 1s linear; }
.mx-score {
  min-width: 0; display: flex; align-items: center; gap: .625rem; padding: 0 .875rem; height: 3.25rem;
  border-radius: .75rem; background: var(--tx-chip); color: var(--tx-chip-ink);
}
.mx-team { min-width: 0; max-width: 11rem; font: 700 1.25rem/1 var(--tx-cond); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mx-team.mine { text-decoration: underline; text-decoration-thickness: 2px; text-underline-offset: 4px; }
.mx-kit { flex: none; width: .45rem; height: 1.625rem; border-radius: 2px; box-shadow: 0 0 0 1.5px var(--tx-chip-ink); }
.mx-nums {
  flex: none; font: 700 1.375rem/1 var(--tx-body); background: var(--tx-chip-ink); color: var(--tx-chip);
  padding: .375rem .75rem; border-radius: .5rem; font-variant-numeric: tabular-nums;
}
.mx-livetag { font: 700 .8125rem/1 var(--tx-cond); letter-spacing: .08em; color: #FFFFFF; background: #D6246E; padding: .45rem .6rem; border-radius: .375rem; }
.mx-btn {
  height: 3.25rem; display: inline-flex; align-items: center; gap: .6rem; padding: 0 1rem; border-radius: .75rem;
  border: 1px solid var(--tx-rule); background: var(--tx-panel); color: var(--tx-text); font: 600 .9375rem var(--tx-body); cursor: pointer;
}
.mx-btn.on { border-color: var(--tx-accent); color: var(--tx-accent); }
.mx-btn.hi { background: var(--tx-hi); border-color: var(--tx-hi); color: #FFFFFF; }
.mx-btn.hi svg { fill: currentColor; stroke: none; }
.mx-speeds { height: 3.25rem; align-items: center; }

/* ------------------------------------------------------------- the body */
.mx-body { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) minmax(17rem, 22rem); gap: .75rem; }
.mx-body.watching { grid-template-columns: minmax(0, 1fr) minmax(15rem, 19rem); }
main.mx .ce-livehead { position: static; margin: 0; padding: 0; background: none; border: 0; box-shadow: none; }
main.mx .ce-livehead.managing .ce-stage { display: block; }
.mx-stagewrap { min-width: 0; min-height: 0; display: flex; }
.mx-pitch {
  position: relative; flex: 1; min-width: 0; min-height: 0; container-type: size;
  display: flex; align-items: center; justify-content: center;
  background: #121A2E; border: 1px solid var(--tx-rule); border-radius: 1rem; padding: .4rem 2.25rem;
}
.mx-stage { width: min(100cqw, calc(100cqh * 680 / 440)); }
main.mx .ce-pitch { margin: 0; max-height: none; }
.mx-endname {
  position: absolute; top: 50%; font: 700 1rem/1 var(--tx-cond); letter-spacing: .12em; text-transform: uppercase;
  color: #F1F0F7; white-space: nowrap; max-width: 60cqh; overflow: hidden; text-overflow: ellipsis; pointer-events: none;
}
.mx-endname.left { left: 1.15rem; transform: translate(-50%, -50%) rotate(-90deg); }
.mx-endname.right { right: 1.15rem; transform: translate(50%, -50%) rotate(90deg); }

.mx-panel { min-height: 0; display: flex; flex-direction: column; background: var(--tx-panel); border: 1px solid var(--tx-rule); border-radius: 1rem; overflow: hidden; }
.mx-panelhead { flex: none; display: flex; align-items: center; justify-content: space-between; gap: .5rem; padding: .75rem .875rem .5rem; }
.mx-panelhead h2 { margin: 0; font: 700 1rem/1 var(--tx-cond); letter-spacing: .08em; text-transform: uppercase; }
.mx-tabs > button { min-height: 2rem; padding: 0 .625rem; font-size: .8125rem; }
.mx-tabs > button:disabled { opacity: .45; }
.mx-panelbody { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 0 .875rem .875rem; position: relative; }
.mx-quiet { margin: .5rem 0; color: var(--tx-muted); font-size: .875rem; line-height: 1.45; }

/* the dugout, inside the panel: no portrait spacing, nothing pinned to the window */
main.mx .ce-bench { margin: 0; padding: 0 0 .5rem; display: flex; flex-direction: column; }
/* at a stoppage the clock and the half-time talk are what he reads first */
main.mx .ce-bench > .ce-pausebar { order: -2; margin-top: 0; }
main.mx .ce-bench > .ce-htalk { order: -1; }
main.mx .ce-donebar, main.mx .ce-tpdo.pinned {
  position: sticky; left: auto; right: auto; bottom: 0; top: auto; transform: none; width: auto; max-width: none;
  margin: .75rem -.875rem -.875rem; padding: .75rem .875rem; z-index: 5;
  background: linear-gradient(to bottom, rgba(27, 26, 46, 0), var(--tx-panel) 30%);
}
main.mx .ce-tpdo.pinned.above-done { bottom: 0; }
main.mx .ce-swapbox {
  position: sticky; left: auto; right: auto; bottom: 0; top: auto; transform: none; width: auto; max-width: none;
  margin: .75rem 0 0; z-index: 6;
}
main.mx .ce-h2 { font-size: .8125rem; letter-spacing: .08em; text-transform: uppercase; color: var(--tx-muted); }
main.mx .ce-feed li { font-size: .875rem; }

/* the goal line, over the top of the pitch */
main.mx .mx-goal { position: fixed; top: 5rem; bottom: auto; left: 42%; font-size: 1rem; padding: .5rem 1rem; border-radius: .625rem; }

/* ------------------------------------------------------- the moment bar */
.mx-line {
  flex: none; display: flex; align-items: center; gap: .75rem; min-height: 3.125rem; padding: 0 1.25rem;
  border-radius: 999px; background: var(--tx-panel2); border: 1px solid var(--tx-rule); overflow: hidden;
}
.mx-linemin { flex: none; font: 600 .9375rem/1 var(--tx-body); color: var(--tx-muted); font-variant-numeric: tabular-nums; }
.mx-lineteam { flex: none; font: 700 .8125rem/1 var(--tx-cond); letter-spacing: .08em; text-transform: uppercase; color: var(--tx-accent); }
.mx-linetext { min-width: 0; flex: 1; font: 600 1.125rem/1.25 var(--tx-body); text-align: center; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mx-linetext.quiet { color: var(--tx-muted); font-weight: 500; }

/* ------------------------------------------------------------- the foot */
.mx-foot {
  flex: none; display: flex; align-items: center; gap: .5rem; min-height: 3.375rem; padding: 0 .5rem;
  background: var(--tx-panel); border: 1px solid var(--tx-rule); border-radius: .875rem; overflow-x: auto;
}
.mx-chip {
  flex: none; display: inline-flex; align-items: center; gap: .5rem; height: 2.5rem; padding: 0 .875rem;
  border-radius: 999px; background: var(--tx-sunk); border: 1px solid var(--tx-rule); font-size: .875rem; white-space: nowrap;
}
.mx-chip b { font-weight: 700; }
.mx-chip b.cap { text-transform: capitalize; }
.mx-chip.grow { flex: 1; justify-content: center; color: var(--tx-muted); }
.mx-chipstack { display: flex; flex-direction: column; gap: .25rem; line-height: 1; }
.mx-pips { display: flex; gap: .2rem; }
.mx-pips i { width: .875rem; height: .25rem; border-radius: 2px; background: var(--tx-rule); }
.mx-pips i.on { background: var(--tx-good); }
.mx-dim { color: var(--tx-muted); }
.mx-card { width: .7rem; height: .95rem; border-radius: 2px; }
.mx-card.yellow { background: #FACC15; }
.mx-card.red { background: #E11D48; }

/* -------------------------------------------------------- full time */
.mx-ft { min-height: 0; overflow-y: auto; overscroll-behavior: contain; display: flex; flex-direction: column; gap: .875rem; }
.mx-ftscore { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: center; gap: 1rem; }
.mx-ftscore span { font: 700 1.5rem/1.1 var(--tx-cond); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mx-ftscore span:first-child { text-align: right; }
.mx-ftscore span.mine { color: var(--tx-accent); }
.mx-ftscore b { font: 700 2.25rem/1 var(--tx-body); padding: .4rem .9rem; border-radius: .625rem; background: var(--tx-chip); color: var(--tx-chip-ink); font-variant-numeric: tabular-nums; }
.mx-places { display: grid; grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr)); gap: .5rem; }
.mx-place { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: .1rem .5rem; padding: .5rem .75rem; border-radius: .625rem; background: var(--tx-panel2); }
.mx-place span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: .875rem; }
.mx-place b { grid-row: span 2; align-self: center; font: 700 1.375rem/1 var(--tx-cond); }
.mx-place small { color: var(--tx-muted); font-size: .75rem; }
.mx-place.ours { background: #3A2C6B; }
.mx-earned { margin: 0; font-weight: 700; color: var(--tx-coin); }
.mx-stats { display: flex; flex-direction: column; gap: .55rem; }
.mx-stat { display: grid; grid-template-columns: 3rem minmax(0, 1fr) 3rem; align-items: end; gap: .625rem; }
.mx-statnum { font: 600 1rem/1 var(--tx-body); font-variant-numeric: tabular-nums; }
.mx-statnum.right { text-align: right; }
.mx-statmid { display: flex; flex-direction: column; gap: .3rem; }
.mx-statlab { text-align: center; font-size: .8125rem; color: var(--tx-muted); }
.mx-statbar { display: flex; gap: 3px; height: .5rem; }
.mx-statbar i { border-radius: .25rem; box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .15); }
.mx-statbar i:last-child { flex: 1; }
.mx-backline { flex: none; margin: 0; font-size: .875rem; }

.mx-alone { max-width: 30rem; margin: 3rem auto; display: flex; flex-direction: column; gap: .5rem; }

/* A short phone held sideways: a slimmer head, bar and foot. */
@media (max-height: 480px) {
  main.txg.ce-page.mx { gap: .5rem; padding: .6rem .8rem; }
  .mx-line { min-height: 2.5rem; }
  .mx-linetext { font-size: 1rem; }
  .mx-foot { min-height: 2.875rem; }
  .mx-chip { height: 2.125rem; }
}

/* A desktop window narrower than a phone held sideways: one column. */
@media (max-width: 720px) {
  main.txg.ce-page.mx { height: auto; min-height: 100dvh; }
  .mx-head { flex-wrap: wrap; }
  .mx-body { grid-template-columns: minmax(0, 1fr); }
  .mx-pitch { container-type: inline-size; }
  .mx-stage { width: 100%; }
  .mx-panelbody { overflow: visible; }
}
`
