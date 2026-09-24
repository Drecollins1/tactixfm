/**
 * install-guide-prizes.js -- Tactix FM, chat 42
 *
 * WHY: the guide named only Bronze prize money, and somebody goes up on
 * Sunday. Silver and Gold are now stated (confirmed by Ola in chat 42).
 *
 *   app/guide/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/guide/page.tsx", [["      'The top three in each Bronze league win 40,000, 25,000 and 15,000.',", "      'The top three in each Bronze league win 40,000, 25,000 and 15,000.',\n      'Higher divisions pay more: Silver 100,000, 62,500 and 37,500; Gold 220,000, 137,500 and 82,500. Each division up is worth more again.',"]], "Higher divisions pay more"]];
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
