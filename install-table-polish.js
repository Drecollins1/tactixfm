/**
 * install-table-polish.js -- Tactix FM, chat 42
 *
 * WHY: the league table looked like a spreadsheet. Your club now sits on a
 * gold-edged card, promotion and relegation places are marked down the left
 * edge in colour, club dots are round, the switches are pills. CSS only,
 * appended at the end of the sheet: no rows, order or rules touched.
 *
 *   app/table/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/table/page.tsx", [["  border-radius: 2px;\n  padding: 0.05rem 0.3rem;\n  white-space: nowrap;\n}\n`", "  border-radius: 2px;\n  padding: 0.05rem 0.3rem;\n  white-space: nowrap;\n}\n\n/* ===========================================================================\n   POLISH (chat 42)\n   The table said everything it needed to and looked like a spreadsheet. Now:\n   your club on a gold-edged card, promotion and relegation marked down the\n   left edge in colour, round club dots, points in gold, pill switches.\n   Colour only -- the rows, the order and the rules are untouched.\n=========================================================================== */\n.ce-switch button { border-radius: 999px; }\n.ce-tag { border-radius: 999px; padding: 0.1rem 0.5rem; }\n\n.ce-table th {\n  font-size: 0.72rem;\n  letter-spacing: 0.08em;\n  text-transform: uppercase;\n}\n\n.ce-table td { border-bottom: 1px solid #1C2A22; }\n\n.dot {\n  width: 1.15rem;\n  height: 1.15rem;\n  border-radius: 999px;\n  box-shadow: 0 0 0 2px #0B171280;\n}\n\n/* going up, going down: a coloured edge rather than a coloured number */\ntr.up td:first-child { box-shadow: inset 3px 0 0 var(--up); }\ntr.down td:first-child { box-shadow: inset 3px 0 0 var(--down); }\n\n/* your own club, unmistakable */\ntr.mine td {\n  background: linear-gradient(90deg, #22301C33, var(--raised));\n  border-bottom-color: #E9A13B33;\n}\ntr.mine td:first-child { box-shadow: inset 3px 0 0 var(--lamp); }\ntr.mine .pts { color: var(--lamp); }\n\n.ce-table .pts { color: var(--cream); }\n`"]], "POLISH (chat 42)"]];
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
