/**
 * install-play-anywhere.js -- Tactix FM, chat 42
 *
 * ANY MAN, ANY OUTFIELD SLOT.
 *
 * WHY (Ola, having paid 99,000 coins for a right winger and found that putting
 * him in the side turned his 3-5-2 into a 3-4-3): a player could only be moved
 * within his own line. Now he plays wherever his manager puts him, and the
 * shape follows the slot -- a winger told to play CM counts as a midfielder.
 * Only the goalkeeper is fixed: a keeper stays in goal, and nobody else goes
 * in it.
 *
 * WHAT IT COSTS, as Ola decided: full strength in his own line, 0.90 of
 * himself one line away, 0.75 two lines away. The engine already answered this
 * way at 0.85; the figure is now 0.90.
 *
 * MEASURED, 20,000 matches each, Bronze, 60-rated sides:
 *   two proper sides (baseline)          home wins 43.6%, scored 1.50
 *   one winger playing CM                          41.9%, scored 1.33
 *   the same slot filled by a proper RM             44.0%, scored 1.33
 *   four centre-backs shoved into midfield          40.8%, scored 1.30
 * So one man out of line costs about two points of win rate, and doing it
 * wholesale costs more. The baseline is unchanged.
 *
 * The squad page says nothing about the cost (Ola: no warnings). The guide
 * says it plainly.
 *
 *   lib/engine/attributes.ts   0.85 -> 0.90
 *   app/api/squad/route.ts     any outfield slot
 *   app/squad/page.tsx         every slot offered
 *   app/guide/page.tsx         the rule, written down
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["lib/engine/attributes.ts", [[" *\n *   anywhere in his own line                       1.00\n", " *\n * ACROSS LINES IS NOW OFFERED (chat 42). A manager may put any outfield man\n * in any outfield slot -- Ola, after paying 99,000 coins for a right winger he\n * could not field in a 3-5-2. It costs him something, because a winger is not\n * a midfielder:\n *\n *   anywhere in his own line                       1.00\n"], [" *   anywhere in his own line                       1.00\n *   the next line (midfielder up front)            0.85\n *   two lines away (defender up front)             0.75\n", " *   anywhere in his own line                       1.00\n *   the next line (winger in midfield)             0.90\n *   two lines away (defender up front)             0.75\n"], [" *   an outfielder in goal, or a keeper outfield    0.50\n */\n", " *   an outfielder in goal, or a keeper outfield    0.50\n *\n * 0.90 rather than the 0.85 this used to answer with: Ola's decision, and the\n * measurements below are against that figure.\n */\n"], ["  if (gap >= 2) return 0.75\n  if (gap === 1) return 0.85\n  return 1\n", "  if (gap >= 2) return 0.75\n  if (gap === 1) return 0.9\n  return 1\n"]], "* ACROSS LINES IS NOW OFFERED (chat 42). A manager may put any outfield man"], ["app/api/squad/route.ts", [["        }\n        if (want !== null && LINE_OF[want] !== LINE_OF[man.position]) {\n          return NextResponse.json(\n", "        }\n        /**\n         * ANY OUTFIELD SLOT (chat 42). A man could only be moved within his\n         * own line, which is what stopped Ola putting a right winger he had\n         * paid 99,000 coins for into his midfield. He plays where his manager\n         * puts him now; the engine already knows what that costs him -- full\n         * strength in his own line, about 0.85 of himself one line away, 0.75\n         * two lines away. Only the goalkeeper is fixed: a keeper stays in\n         * goal, and nobody else goes in it.\n         */\n        if (want !== null && (want === 'GK') !== (man.position === 'GK')) {\n          return NextResponse.json(\n"], ["          return NextResponse.json(\n            { ok: false, error: 'He can only be moved within his own line.' },\n            { status: 400 },\n", "          return NextResponse.json(\n            {\n              ok: false,\n              error:\n                man.position === 'GK'\n                  ? 'A goalkeeper stays in goal.'\n                  : 'Only a goalkeeper can play in goal.',\n            },\n            { status: 400 },\n"]], "* ANY OUTFIELD SLOT (chat 42). A man could only be moved within his"], ["app/squad/page.tsx", [["                        <div className=\"ce-rolerow\">\n                          {LINE_SLOTS[lineKeyOf(a.position)].map((slot) => {\n                            const on = spotOf(a) === slot\n", "                        <div className=\"ce-rolerow\">\n                          {(a.position === 'GK'\n                            ? ['GK']\n                            : [...LINE_SLOTS.def, ...LINE_SLOTS.mid, ...LINE_SLOTS.fwd]\n                          ).map((slot) => {\n                            const on = spotOf(a) === slot\n"], ["                                <b>{slot}</b>\n                                {slot === a.position && <small>his own</small>}\n                              </button>\n", "                                <b>{slot}</b>\n                                {slot === a.position ? (\n                                  <small>his own</small>\n                                ) : lineKeyOf(slot) !== lineKeyOf(a.position) ? (\n                                  // out of his line: the guide says what it costs\n                                  <small>out of line</small>\n                                ) : null}\n                              </button>\n"], [".ce-compare .ce-rolerow button { padding: 0.4rem 0.3rem; }\n.ce-compare .ce-note.tiny { font-size: 0.78rem; line-height: 1.35; margin: 0.4rem 0 0; }\n", ".ce-compare .ce-rolerow button { padding: 0.4rem 0.3rem; }\n\n/* every outfield slot is offered now (chat 42), so they wrap */\n.ce-rolerow { flex-wrap: wrap; }\n.ce-rolerow button { flex: 0 0 auto; min-width: 3.2rem; }\n.ce-compare .ce-note.tiny { font-size: 0.78rem; line-height: 1.35; margin: 0.4rem 0 0; }\n"]], ": [...LINE_SLOTS.def, ...LINE_SLOTS.mid, ...LINE_SLOTS.fwd]"], ["app/guide/page.tsx", [["      'You pick any eleven you like. Only the goalkeeper is fixed: one in the side, and keep a fit one among your substitutes. Play three at the back or three up front if you want to.',\n      'The game reads the side you actually field, not the formation you chose: put one man up front and you attack like a side with one man up front.',\n", "      'You pick any eleven you like. Only the goalkeeper is fixed: one in the side, and keep a fit one among your substitutes. Play three at the back or three up front if you want to.',\n      'You can also put a man in any outfield slot. He is at his best in his own line; out of it he plays below himself, and further out is worse. A keeper only ever plays in goal.',\n      'The game reads the side you actually field, not the formation you chose: put one man up front and you attack like a side with one man up front.',\n"]], "'You can also put a man in any outfield slot. He is at his best in his own line; out of it he plays below himself, and further out is worse. A keeper only ever plays in goal.',"]];
const MARK = "chat 42";

const read = {};
for (const [path] of PLAN) {
  if (!fs.existsSync(path)) { console.log("STOPPED. " + path + " not found. Nothing was changed."); process.exit(1); }
  const raw = fs.readFileSync(path, "utf8");
  read[path] = { crlf: raw.includes("\r\n"), text: raw.replace(/\r\n/g, "\n") };
}

// already installed? (each file carries a line only the new version has)
const done = PLAN.filter(([path, , mark]) => read[path].text.includes(mark));
if (done.length === PLAN.length) { console.log("Already installed. Nothing was changed."); process.exit(0); }

// every change must fit exactly once, in every file, before anything is written
const out = {};
for (const [path, hunks] of PLAN) {
  let t = read[path].text;
  for (const [o, n] of hunks) {
    if (t.split(o).length !== 2) {
      console.log("STOPPED. " + path + " is not the expected version. Nothing was changed.");
      process.exit(1);
    }
    t = t.replace(o, () => n);
  }
  out[path] = t;
}
for (const [path] of PLAN) {
  let t = out[path];
  if (read[path].crlf) t = t.replace(/\n/g, "\r\n");
  fs.writeFileSync(path, t);
  console.log("updated  " + path);
}
console.log("DONE. " + PLAN.length + " files updated.");
