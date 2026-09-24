/**
 * install-match-swap-thumb.js -- Tactix FM, chat 42
 *
 * WHY (Ola): during a live match, picking the man coming on means scrolling
 * down to the substitutes, and the swap box with the Swap button stayed at the
 * top of the panel -- during a 30-second pause. The swap box now sits above
 * "Done -- restart play", which itself now clears the menu, and the bench has
 * room to scroll clear of both.
 *
 *   app/match/[id]/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/match/[id]/page.tsx", [[".ce-swapactions { display: flex; gap: 0.5rem; margin-top: 0.6rem; }\n\n.ce-swapactions .ce-pill { flex: 1; }", ".ce-swapactions { display: flex; gap: 0.5rem; margin-top: 0.6rem; }\n\n.ce-swapactions .ce-pill { flex: 1; }\n\n/*\n  THE SWAP COMES TO THE THUMB (chat 42, Ola: \"during the live match and you try\n  to make subs, you still have to scroll up to click Swap\"). Picking the man\n  coming on means scrolling down to the substitutes, and the box with both\n  names and the button stayed at the top of the panel -- during a 30-second\n  pause, with the match waiting. Same fix as the squad page, different screen.\n\n  Three things share the foot of the screen while a pause is running, so they\n  stack: the menu, then \"Done -- restart play\", then the swap box.\n*/\n.ce-donebar {\n  bottom: calc(4.6rem + env(safe-area-inset-bottom, 0px));\n}\n\n.ce-swapbox {\n  position: fixed;\n  left: 50%;\n  transform: translateX(-50%);\n  bottom: calc(8.6rem + env(safe-area-inset-bottom, 0px));\n  z-index: 9;\n  width: min(100% - 2.5rem, 27.5rem);\n  margin: 0;\n  border-radius: 16px;\n  box-shadow: 0 0.75rem 2rem rgba(0, 0, 0, 0.6);\n}\n\n/* so the last substitute can be scrolled clear of all of it */\n.ce-bench { padding-bottom: 8rem; }"]], "THE SWAP COMES TO THE THUMB"]];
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
