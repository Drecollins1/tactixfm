/**
 * install-guide-link-top.js -- Tactix FM, chat 42
 *
 * WHY (Ola): "How Tactix FM works" floated between the club card and the
 * record, reading as a stray line. It now sits at the very top of the club
 * page, where a manager who wants it has not had to scroll.
 *
 *   app/dashboard/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/dashboard/page.tsx", [["          <>\n            {/* ---- header ---------------------------------------------- */}\n", "          <>\n            {/* The rules, written down once (chat 42). Moved above the club\n                card (Ola): floating between the card and the record it read as\n                a stray line, and a manager looking for it has not scrolled\n                yet. */}\n            <p className=\"ce-guide\">\n              <a href=\"/guide\">How Tactix FM works &rarr;</a>\n            </p>\n\n            {/* ---- header ---------------------------------------------- */}\n"], ["            )}\n\n            {/* the rules, written down once (chat 42): new managers were\n                arriving with nothing to tell them how the game works */}\n            <p className=\"ce-guide\">\n              <a href=\"/guide\">How Tactix FM works &rarr;</a>\n            </p>\n\n", "            )}\n\n"], ["\n.ce-guide { margin: -0.5rem 0 1.5rem; font-size: 0.9rem; }\n.ce-guide a { color: var(--lamp); text-decoration: none; font-weight: 500; }\n", "\n.ce-guide { margin: 0 0 0.85rem; font-size: 0.9rem; }\n.ce-guide a { color: var(--lamp); text-decoration: none; font-weight: 500; }\n"]], "Moved above the club"]];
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
