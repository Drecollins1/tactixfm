/**
 * install-notice-dated.js -- Tactix FM, chat 42
 *
 * WHY (Ola: "the gift news is not there anymore, the others are"): news with
 * no date is sorted to the end and the list is cut to eight, so on a day with
 * results and signings the announcement dropped off. It is dated now, so it
 * sorts with the freshest news. Needs install-gift-notice first.
 *
 *   app/api/dashboard/route.ts
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/api/dashboard/route.ts", [["        id: 'notice-keeper-gift',\n        kind: 'notice',\n        at: null,", "        id: 'notice-keeper-gift',\n        kind: 'notice',\n        // Dated NOW on purpose (chat 42). Items with no date are sorted to the\n        // end and the list is cut to eight, so the notice fell off a busy day\n        // and Ola saw everything except the announcement.\n        at: new Date().toISOString(),"]], "Dated NOW on purpose"]];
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
