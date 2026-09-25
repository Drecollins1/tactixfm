/**
 * install-guide-overnight.js -- Tactix FM, chat 42
 *
 * WHY: clubs now recover a third of their missing legs overnight (Dare's
 * suggestion). The guide said legs came back only when a club played, which
 * is no longer true, and the guide has to stay true.
 *
 *   app/guide/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/guide/page.tsx", [["      'Legs come back whenever your club plays: a man left out of the eleven recovers half of what he is missing each match, so a day of rest brings him back to near his best. A man who starts every match settles at about 55.',", "      'Legs come back whenever your club plays: a man left out of the eleven recovers half of what he is missing each match, so a day of rest brings him back to near his best. A man who starts every match settles at about 55.',\n      'Every club also gets a third of what it is missing back overnight, before the first round of the day.',"]], "a third of what it is missing back overnight"]];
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
