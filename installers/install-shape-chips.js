/**
 * install-shape-chips.js -- Tactix FM, chat 42
 *
 * WHY (Ola): after the club-page polish, the shape, the tactic and Change
 * were still small square grey boxes, out of keeping with the rest. They are
 * chips now: the shape in club green, the tactic in gold, Change as a button.
 * CSS only. Needs install-club-polish first.
 *
 *   app/dashboard/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/dashboard/page.tsx", [[".ce-build { border-radius: 10px; }\n`", ".ce-build { border-radius: 10px; }\n\n/* the shape and the tactic, as chips rather than little grey boxes */\n.ce-setup span {\n  border-radius: 999px;\n  padding: 0.3rem 0.8rem;\n  font-size: 0.9rem;\n  letter-spacing: 0.01em;\n}\n.ce-setup span:first-child {\n  background: linear-gradient(160deg, #1B3427, var(--raised));\n  border-color: #2E7D5255;\n  color: var(--cream);\n}\n.ce-setup span:nth-child(2) {\n  background: linear-gradient(160deg, #3A2B12, var(--raised));\n  border-color: #E9A13B55;\n  color: var(--lamp);\n}\n.ce-setup a {\n  background: var(--raised);\n  border: 1px solid var(--rule);\n  border-radius: 999px;\n  padding: 0.3rem 0.85rem;\n  text-decoration: none;\n}\n`"]], "the shape and the tactic, as chips"]];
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
