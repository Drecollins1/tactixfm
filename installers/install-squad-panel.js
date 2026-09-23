/**
 * install-squad-panel.js -- Tactix FM, chat 42
 *
 * WHY (Ola's screenshot): tapping a player opened a panel so tall that the
 * squad below it was a keeper and half a name -- and the next thing a manager
 * does is tap the SECOND player. The panel now keeps to half the screen and
 * scrolls inside itself, the push/hold paragraph is one line (it is in the
 * guide in full), and the training note is gone from the button.
 *
 *   app/squad/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/squad/page.tsx", [["                        <p className=\"ce-note\">\n                          Pushing up adds to your attack and gives the same away at the\n                          back: it pays against a side sitting deep and costs against\n                          one waiting to counter. Holding back is the reverse.\n                        </p>", "                        {/* Said once, small (chat 42): the paragraph took a\n                            third of the panel and pushed the squad off the\n                            screen. It is in the guide in full. */}\n                        <p className=\"ce-note tiny\">\n                          Push up trades defence for attack. Hold back is the reverse.\n                        </p>"], ["                          <b>{a.training_focus ? 'On focus' : 'Put on focus'}</b>\n                          <small>\n                            {a.age <= 23\n                              ? 'grows faster, even on the bench'\n                              : a.age <= 29\n                                ? 'one extra point a season'\n                                : 'declines more slowly'}\n                          </small>", "                          <b>{a.training_focus ? 'On focus' : 'Put on focus'}</b>"], [".ce-compare {\n  position: sticky;\n  top: 0;\n  z-index: 3;\n  background: var(--raised);\n  border: 1px solid var(--lamp);\n  border-radius: 2px;\n  padding: 0.85rem;\n  margin: 0 0 1.25rem;\n}", ".ce-compare {\n  position: sticky;\n  top: 0;\n  z-index: 3;\n  background: var(--raised);\n  border: 1px solid var(--lamp);\n  border-radius: 12px;\n  padding: 0.7rem;\n  margin: 0 0 1rem;\n  /*\n    IT MUST NOT SWALLOW THE SQUAD (chat 42, Ola's screenshot: after tapping a\n    player, everything below was one keeper and half a name). The panel keeps\n    to half the screen and scrolls inside itself, so the list is always there\n    to tap the second player from.\n  */\n  max-height: 52dvh;\n  overflow-y: auto;\n}\n\n.ce-compare .ce-role { margin-top: 0.6rem; }\n.ce-compare .ce-rolehead { margin: 0 0 0.3rem; }\n.ce-compare .ce-rolerow button { padding: 0.4rem 0.3rem; }\n.ce-compare .ce-note.tiny { font-size: 0.78rem; line-height: 1.35; margin: 0.4rem 0 0; }\n.ce-compare-actions { margin-top: 0.6rem; }\n.ce-compare-actions button { padding: 0.55rem 0.8rem; border-radius: 999px; }"]], "IT MUST NOT SWALLOW THE SQUAD"]];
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
