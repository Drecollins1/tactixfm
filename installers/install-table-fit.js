/**
 * install-table-fit.js -- Tactix FM, chat 42
 *
 * WHY (Ola): after the polish the points column ran off the right edge of the
 * phone. Columns tightened, dots smaller, the club name wraps. Needs
 * install-table-polish first.
 *
 *   app/table/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/table/page.tsx", [[".ce-table .pts { color: var(--cream); }\n`", ".ce-table .pts { color: var(--cream); }\n\n/* IT MUST FIT THE PHONE (chat 42, Ola: \"overflooding to right side\"). The\n   points column was pushed off the right edge: eight columns, roomier dots\n   and a \"New manager\" pill. Everything tightens, the club name wraps, and\n   nothing is cut off. */\n.ce-table { table-layout: fixed; }\n.ce-table th, .ce-table td { padding-left: 0.15rem; padding-right: 0.15rem; }\n.ce-table td { font-size: 0.95rem; }\n.ce-table .num { width: 1.6rem; }\n.ce-table .pts { width: 2rem; font-size: 1.05rem; }\n.ce-table .pos { width: 1.3rem; }\n.ce-table .club { min-width: 0; flex-wrap: wrap; gap: 0.35rem; }\n.dot { width: 0.85rem; height: 0.85rem; box-shadow: none; }\n.ce-tag { font-size: 0.62rem; padding: 0.05rem 0.4rem; }\n`"]], "IT MUST FIT THE PHONE (chat 42"]];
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
