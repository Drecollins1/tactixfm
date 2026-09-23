/**
 * install-top-space.js -- Tactix FM, chat 42
 *
 * WHY (Ola): too much empty space above the wordmark on every page. Page
 * padding and the gap under "Tactix FM" both cut, everywhere at once.
 * Needs install-phone-frame first.
 *
 *   app/globals.css
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/globals.css", [["@media (min-width: 700px) {", "/* Less room above the wordmark (chat 42, Ola: \"too much space at the top\").\n   Every page opened with 2rem of padding and another 2.5-3.5rem under the\n   Tactix FM mark, so on a phone the first real thing on the page started a\n   third of the way down. Applies to every page at once. */\nbody > main.ce-page { padding-top: 1.1rem; }\nbody > main.ce-page .ce-mark { margin-bottom: 1.35rem; }\n\n@media (min-width: 700px) {"]], "body > main.ce-page { padding-top: 1.1rem; }"]];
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
