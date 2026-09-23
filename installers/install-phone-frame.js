/**
 * install-phone-frame.js -- Tactix FM, chat 42
 *
 * WHY (Ola): on a laptop every page stretched the full width and the bottom
 * menu spread across the whole screen. Above 700px the game now sits in a
 * rounded panel of phone width, menu included. Phones are untouched.
 *
 *   app/globals.css
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/globals.css", [["  color: var(--foreground);\n  font-family: Arial, Helvetica, sans-serif;\n}\n", "  color: var(--foreground);\n  font-family: Arial, Helvetica, sans-serif;\n}\n\n/* ---------------------------------------------------------------------------\n   THE GAME KEEPS A PHONE'S SHAPE ON A LAPTOP  (chat 42)\n   Tactix FM is phone-first, but on a wide screen every page stretched the\n   full width and looked thin and unfinished -- the bottom menu worst of all,\n   five tabs spread across 1,400 pixels. Ola, after seeing a mock-up that\n   holds its shape: \"his looks like a mobile, even if you open it on the\n   laptop.\"\n   So above 700px the game sits in a rounded panel of phone width in the\n   middle of a dark backdrop, and the bottom menu sits with it. Nothing\n   changes on a phone, which is where the managers are.\n--------------------------------------------------------------------------- */\n@media (min-width: 700px) {\n  body {\n    background: #05090B;\n  }\n\n  body > main.ce-page,\n  body > main.ce-load {\n    width: 100%;\n    max-width: 30rem;\n    margin: 1.5rem auto;\n    min-height: calc(100dvh - 3rem);\n    border-radius: 1.75rem;\n    box-shadow: 0 1.5rem 3.5rem rgba(0, 0, 0, 0.55);\n  }\n\n  /* the menu belongs to the panel, not to the screen */\n  .ce-nav {\n    left: 50%;\n    right: auto;\n    transform: translateX(-50%);\n    width: 100%;\n    max-width: 30rem;\n    bottom: 1.5rem;\n    border-radius: 0 0 1.75rem 1.75rem;\n  }\n}\n"]], "THE GAME KEEPS A PHONE'S SHAPE ON A LAPTOP  (chat 42)"]];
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
