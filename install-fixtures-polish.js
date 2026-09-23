/**
 * install-fixtures-polish.js -- Tactix FM, chat 42
 *
 * WHY: fixtures read as a long grey list. The round is a chip, each match sits
 * on its own soft row, W / D / L is a round badge, and the next match to come
 * is lit in gold. CSS only, appended at the end of the sheet -- the order
 * (upcoming first, then played newest first) is untouched.
 *
 *   app/fixtures/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/fixtures/page.tsx", [["  border-radius: 2px;\n}\n`", "  border-radius: 2px;\n}\n\n/* ===========================================================================\n   POLISH (chat 42)\n   Fixtures read as a long grey list. The round is a chip, each match sits on\n   its own soft row, the result badge is a round W / D / L, and the next match\n   to be played is the one lit up. Colour only: the order (upcoming first,\n   then played newest first, Ola's rule from chat 41) is untouched.\n=========================================================================== */\n.ce-list li {\n  padding: 0.65rem 0.55rem;\n  border-bottom: 1px solid #1C2A22;\n  border-radius: 12px;\n}\n\n.ce-list li.played { opacity: 0.68; }\n\n/* the next one to come: the row a manager is looking for */\n.ce-list li:not(.played):first-child {\n  background: linear-gradient(90deg, #3A2B1233, var(--raised));\n  border-bottom-color: #E9A13B33;\n}\n\n.ce-when { width: auto; }\n.ce-when b {\n  display: inline-block;\n  min-width: 2.2rem;\n  text-align: center;\n  font-size: 0.75rem;\n  padding: 0.2rem 0.35rem;\n  border-radius: 999px;\n  background: var(--raised);\n  border: 1px solid var(--rule);\n  color: var(--muted);\n}\n\n.ce-list li:not(.played):first-child .ce-when b {\n  border-color: #E9A13B66;\n  color: var(--lamp);\n}\n\n.ce-outcome { border-radius: 999px; width: 1.6rem; height: 1.6rem; font-weight: 700; }\n.ce-outcome.W { background: #2E7D52; }\n.ce-outcome.D { background: #3A2E17; color: var(--lamp); }\n.ce-outcome.L { background: #7A3B2E; }\n\n.ce-live { border-radius: 999px; padding: 0.2rem 0.55rem; }\n.ce-play { border-radius: 999px; padding: 0.4rem 1rem; }\n`"]], "POLISH (chat 42)"]];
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
