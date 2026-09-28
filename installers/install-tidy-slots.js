/**
 * install-tidy-slots.js -- Tactix FM, chat 42
 *
 * WHY (Ola): offering all thirteen slots, each with "out of line" written
 * under it, filled the screen and pushed the squad out of sight -- "you have
 * only a small screen if you just need to swap players". The buttons are
 * smaller and carry the slot alone; a slot outside a man's own line is simply
 * gold. Needs install-play-anywhere first.
 *
 *   app/squad/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/squad/page.tsx", [["                              >\n                                <b>{slot}</b>\n                                {slot === a.position ? (\n                                  <small>his own</small>\n                                ) : lineKeyOf(slot) !== lineKeyOf(a.position) ? (\n                                  // out of his line: the guide says what it costs\n                                  <small>out of line</small>\n                                ) : null}\n                              </button>\n", "                              >\n                                {/* Slot only (chat 42, Ola: the panel \"has\n                                    pushed the squad downwards\"). Thirteen\n                                    slots with a line of text under each filled\n                                    the screen. A slot out of his own line is\n                                    simply gold. */}\n                                <b\n                                  className={\n                                    lineKeyOf(slot) !== lineKeyOf(a.position) ? 'far' : undefined\n                                  }\n                                >\n                                  {slot}\n                                </b>\n                              </button>\n"], ["\n/* every outfield slot is offered now (chat 42), so they wrap */\n.ce-rolerow { flex-wrap: wrap; }\n.ce-rolerow button { flex: 0 0 auto; min-width: 3.2rem; }\n.ce-compare .ce-note.tiny { font-size: 0.78rem; line-height: 1.35; margin: 0.4rem 0 0; }\n", "\n/* every outfield slot is offered now (chat 42), so they wrap -- and they are\n   small, because the squad below them is what a manager came for */\n.ce-rolerow { flex-wrap: wrap; gap: 0.3rem; }\n\n.ce-rolerow button {\n  flex: 0 0 auto;\n  min-width: 2.6rem;\n  padding: 0.3rem 0.35rem;\n  font-size: 0.8rem;\n  line-height: 1.1;\n}\n\n.ce-rolerow button b { font-size: 0.82rem; }\n.ce-rolerow button b.far { color: var(--lamp); }\n.ce-rolerow button.on b.far { color: inherit; }\n\n.ce-role { margin-top: 0.5rem; }\n.ce-rolehead { margin: 0 0 0.25rem; font-size: 0.72rem; }\n.ce-compare .ce-note.tiny { font-size: 0.74rem; margin: 0.3rem 0 0; }\n.ce-compare .ce-note.tiny { font-size: 0.78rem; line-height: 1.35; margin: 0.4rem 0 0; }\n"]], "Slot only (chat 42, Ola: the panel"]];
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
