/**
 * install-squad-room.js -- Tactix FM, chat 42
 *
 * WHY (Ola's screenshot): the pinned Swap bar still covered the last squad
 * row, and the panel's bottom edge cut through a legs bar. The list now ends
 * above the bar, and the cards have air beneath them. Needs
 * install-compare-tidy first.
 *
 *   app/squad/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/squad/page.tsx", [["/* a dark strip behind the pinned bar, so a squad row does not show around it */", "/*\n  Room for the pinned bar (chat 42): the bar floats over the page, so the last\n  rows of the squad could never be scrolled clear of it. The list ends above\n  the bar instead of behind it.\n*/\n.ce-list:last-of-type { padding-bottom: 7.5rem; }\n\n/* and a little air under the cards, so the panel's edge does not cut through\n   a player's legs bar */\n.ce-compare { padding-bottom: 1rem; }\n\n/* a dark strip behind the pinned bar, so a squad row does not show around it */"]], "Room for the pinned bar (chat 42)"]];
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
