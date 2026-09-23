/**
 * install-frame-type.js -- Tactix FM, chat 42
 *
 * WHY: inside the laptop phone-panel the big headlines were sized against the
 * window, not the panel, so they hit their maximum and looked oversized.
 * Capped to the size a phone actually shows. Needs install-phone-frame first.
 *
 *   app/globals.css
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/globals.css", [["  /* the menu belongs to the panel, not to the screen */", "  /* Headlines are sized against the WINDOW (clamp with vw), so inside a\n     480px panel on a 1,400px screen they jumped to their maximum and read\n     far bigger than they do on a phone. Cap them to what a phone shows. */\n  body > main .ce-title {\n    font-size: 2.9rem;\n  }\n\n  /* the menu belongs to the panel, not to the screen */"]], "body > main .ce-title {"]];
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
