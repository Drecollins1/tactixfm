/**
 * install-guide-legs.js -- Tactix FM, chat 42
 *
 * WHY (Dare's whole side was tired by Tuesday): the recovery rule was nowhere
 * a manager could read it. Measured from apply_match_fatigue: a man out of the
 * eleven gets back half of what he is missing every time the club plays; one
 * who starts every match settles around 55. Facts, not advice.
 *
 *   app/guide/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/guide/page.tsx", [["      'Every player has legs. A tired player plays below his best, and rest brings him back.',", "      'Every player has legs. A tired player plays below his best.',\n      'Legs come back whenever your club plays: a man left out of the eleven recovers half of what he is missing each match, so a day of rest brings him back to near his best. A man who starts every match settles at about 55.',"]], "Legs come back whenever your club plays"]];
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
