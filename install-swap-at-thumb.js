/**
 * install-swap-at-thumb.js -- Tactix FM, chat 42
 *
 * WHY (Ola): picking the second player means scrolling down the squad, and
 * Swap was back at the top of the panel. The panel's buttons now sit above the
 * bottom menu for as long as a player is selected. Needs install-squad-panel
 * first.
 *
 *   app/squad/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/squad/page.tsx", [[".ce-compare-actions { margin-top: 0.6rem; }\n.ce-compare-actions button { padding: 0.55rem 0.8rem; border-radius: 999px; }", "/*\n  THE BUTTONS COME TO THE THUMB (chat 42, Ola: \"you have to scroll back up to\n  click Swap, no matter how far down you have scrolled, that's not cool\").\n  Choosing the second player means scrolling down the squad; the buttons now\n  sit above the menu at the foot of the screen for as long as anyone is\n  selected, so Swap is always a thumb away.\n*/\n.ce-compare-actions {\n  position: fixed;\n  left: 50%;\n  transform: translateX(-50%);\n  bottom: calc(4.6rem + env(safe-area-inset-bottom, 0px));\n  z-index: 8;\n  width: min(100% - 2.5rem, 27.5rem);\n  margin: 0;\n  padding: 0.45rem;\n  background: var(--raised);\n  border: 1px solid var(--lamp);\n  border-radius: 999px;\n  box-shadow: 0 0.75rem 2rem rgba(0, 0, 0, 0.55);\n}\n\n.ce-compare-actions button {\n  flex: 1;\n  padding: 0.6rem 0.5rem;\n  border-radius: 999px;\n}"]], "THE BUTTONS COME TO THE THUMB"]];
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
