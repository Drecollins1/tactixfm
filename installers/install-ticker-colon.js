/**
 * install-ticker-colon.js -- Tactix FM, chat 42
 *
 * WHY (Ola): a colon after "AROUND THE LEAGUE", because it introduces the
 * headlines rather than being one of them. Bars stay between the headlines.
 * Needs install-ticker-bars first.
 *
 *   app/dashboard/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/dashboard/page.tsx", [["    // below, which has gone now that it rides up here.\n    const line = [lead, ...(headlines.length ? ['AROUND THE LEAGUE'] : []), ...headlines].join(\n      '  \\u2502  ',\n    )\n    const seconds = Math.max(16, Math.round(line.length / 7))\n", "    // below, which has gone now that it rides up here.\n    const line =\n      [lead, ...(headlines.length ? ['AROUND THE LEAGUE'] : [])].join('  \\u2502  ') +\n      // a colon after the heading, bars between the headlines themselves\n      (headlines.length ? ':  ' + headlines.join('  \\u2502  ') : '')\n    const seconds = Math.max(16, Math.round(line.length / 7))\n"]], "a colon after the heading"]];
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
