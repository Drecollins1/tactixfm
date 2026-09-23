/**
 * install-nav-centre-fix.js -- Tactix FM, chat 42
 *
 * WHY (Dare, on a laptop): the bottom menu vanished off the left edge. The
 * laptop phone-panel centred it with a transform, but the menu's own styles
 * load after globals.css and kept left: 0, so the shift pushed it off screen.
 * The rule is now specific enough to win. Needs install-phone-frame first.
 *
 *   app/globals.css
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/globals.css", [["  /* the menu belongs to the panel, not to the screen */\n  .ce-nav {", "  /* The menu belongs to the panel, not to the screen. Written as\n     body > nav.ce-nav on purpose: the menu carries its own styles inside the\n     component, which land AFTER this sheet, so a plain .ce-nav rule lost the\n     left/right and the bar ended up half off the left edge (chat 42, spotted\n     by Dare on a laptop). */\n  body > nav.ce-nav {"]], "body > nav.ce-nav {"]];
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
