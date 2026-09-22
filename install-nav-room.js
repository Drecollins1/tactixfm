/**
 * install-nav-room.js -- Tactix FM, chat 42
 *
 * WHY (Ola's screenshots): the bottom menu sat tight against the last card on
 * a page, and on a phone with a gesture bar the two bars overlapped. The page
 * now leaves room for the menu AND the phone's own bar.
 *
 *   components/Nav.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["components/Nav.tsx", [["body.ce-has-nav { padding-bottom: 4rem; }", "body.ce-has-nav {\n  /* 4rem was the bar itself with nothing to spare, so the last card on a page\n     sat against it, and on a phone with a gesture bar the bar sat under the\n     phone's own (chat 42, from Ola's screenshots). Room for both. */\n  padding-bottom: calc(5.25rem + env(safe-area-inset-bottom, 0px));\n}"], ["  background: #0B1712;\n  border-top: 1px solid #26372D;", "  background: #0B1712;\n  border-top: 1px solid #26372D;\n  /* clear of the phone's own bar at the foot of the screen */\n  padding-bottom: env(safe-area-inset-bottom, 0px);"]], "padding-bottom: calc(5.25rem + env(safe-area-inset-bottom, 0px));"]];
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
