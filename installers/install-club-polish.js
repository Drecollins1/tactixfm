/**
 * install-club-polish.js -- Tactix FM, chat 42
 *
 * WHY: a manager said the game looked basic next to a mock-up of the same
 * screens. Nothing was missing -- the difference was the treatment. Soft
 * corners, the record in colour (won green, drawn amber, lost red), a bolder
 * crest, warmer form chips. CSS only, appended at the end of the sheet, so no
 * layout and no data changes.
 *
 *   app/dashboard/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/dashboard/page.tsx", [[".ce-targetprice small { display: block; font-size: 0.7rem; color: var(--muted); font-weight: 600; }\n`", ".ce-targetprice small { display: block; font-size: 0.7rem; color: var(--muted); font-weight: 600; }\n\n/* ===========================================================================\n   POLISH (chat 42)\n   A manager said the game looked basic beside a mock-up of the same screens.\n   Comparing them, nothing was missing -- the difference was the treatment:\n   soft corners, the record in colour, a bolder crest. Last in the sheet so it\n   overrides what is above without disturbing it. Colour only, no new layout.\n=========================================================================== */\n.ce-top { border-radius: 16px; padding: 1.05rem 1rem; }\n\n.ce-badge {\n  width: 3rem;\n  height: 3rem;\n  border-radius: 14px;\n  font-size: 1.4rem;\n  font-weight: 700;\n  border: 0;\n  color: #0B1712;\n}\n\n/* the record, read at a glance: won green, drawn amber, lost red */\n.ce-box { border-radius: 14px; padding: 0.85rem 0.3rem; }\n.ce-boxes .ce-box:nth-child(1) strong { color: #4FBF87; }\n.ce-boxes .ce-box:nth-child(2) strong { color: var(--lamp); }\n.ce-boxes .ce-box:nth-child(3) strong { color: #D4674A; }\n.ce-box.lamp {\n  background: linear-gradient(160deg, #3A2B12, var(--raised));\n  border-color: #E9A13B55;\n}\n.ce-box.lamp strong { color: var(--lamp); }\n\n.ce-strip {\n  border: 1px solid var(--rule);\n  border-radius: 14px;\n  padding: 0.75rem 0.4rem;\n}\n\n.ce-dot { width: 1.55rem; height: 1.55rem; font-size: 0.82rem; }\n.ce-dot.W { background: #2E7D52; border-color: #3E9A68; }\n.ce-dot.D { background: #3A2E17; border-color: #6B5320; color: var(--lamp); }\n.ce-dot.L { background: #7A3B2E; border-color: #9C4E3D; }\n\n.ce-crest { border-radius: 10px; }\n.ce-fixture { border-radius: 16px; }\n.ce-results a { border-radius: 10px; }\n.ce-ground, .ce-target, .ce-callout { border-radius: 14px; }\n.ce-newskind { border-radius: 6px; }\n.ce-build { border-radius: 10px; }\n`"]], "POLISH (chat 42)"]];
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
