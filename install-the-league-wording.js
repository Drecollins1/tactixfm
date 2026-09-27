/**
 * install-the-league-wording.js -- Tactix FM, chat 42
 *
 * WHY (Ola): "go up to Silver" reads oddly; "go up to the Silver league" does
 * not. The tier is named rather than the particular league, because which
 * Silver league a club joins is not settled until the rollover runs.
 * Needs install-name-the-league first.
 *
 *   app/api/dashboard/route.ts
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/api/dashboard/route.ts", [["            upTier ? ` and go up to ${upTier}` : ''", "            upTier ? ` and go up to the ${upTier} league` : ''"], ["              ? up\n                ? ` and go up to ${up}`\n                : ' and go up'\n              : where === 'relegated'\n                ? down\n                  ? ` and go down to ${down}`\n                  : ' and go down'\n                : ''", "              ? up\n                ? ` and go up to the ${up} league`\n                : ' and go up'\n              : where === 'relegated'\n                ? down\n                  ? ` and go down to the ${down} league`\n                  : ' and go down'\n                : ''"]], "and go up to the ${upTier} league"]];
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
