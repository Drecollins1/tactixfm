/**
 * install-guide-thursday.js -- Tactix FM, chat 42
 *
 * WHY: a second transfer window was added on Thursday evening (Ola, to mirror
 * a real deadline day), and the guide still said Sunday, Monday and Tuesday
 * only -- which made it untrue. The guide must stay true: when a rule changes,
 * it changes here in the same breath.
 *
 *   app/guide/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/guide/page.tsx", [["      'Open Sunday from 09:15 WAT, Monday and Tuesday. Closed Wednesday to Saturday.',", "      'Open Sunday from 09:15 WAT, all Monday and all Tuesday, and again on Thursday between 18:00 and 22:00. Closed the rest of the week.',"]], "again on Thursday between 18:00 and 22:00"]];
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
