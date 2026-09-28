/**
 * install-offers-hint-loud.js -- Tactix FM, chat 42
 *
 * WHY (Ola): "let that 'Tap a club...' be in red or something that stands out,
 * I struggled to find it." It was grey small print. It is now a red-edged
 * band with a NEW tag. Needs install-tell-them-offers first.
 *
 *   app/table/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/table/page.tsx", [["\n            {/* nobody knows a club name is tappable unless it says so\n                (chat 42, Ola) */}\n            <p className=\"ce-hint\">Tap a club to see its squad and bid for a player.</p>\n\n", "\n            {/* Nobody knows a club name is tappable unless it says so, and\n                grey small print is not saying so -- Ola: \"I struggled to find\n                it\" (chat 42). */}\n            <p className=\"ce-hint\">\n              <b>New</b> Tap a club to see its squad and bid for a player.\n            </p>\n\n"], ["\n.ce-hint { margin: 0 0 0.7rem; font-size: 0.82rem; color: var(--muted); }\n\n", "\n.ce-hint {\n  display: flex;\n  align-items: center;\n  gap: 0.5rem;\n  margin: 0 0 0.8rem;\n  padding: 0.5rem 0.7rem;\n  background: linear-gradient(90deg, #7A1F1433, var(--raised));\n  border: 1px solid #C43A2266;\n  border-radius: 12px;\n  font-size: 0.86rem;\n  color: var(--cream);\n}\n\n.ce-hint b {\n  flex: none;\n  background: #C43A22;\n  color: #fff;\n  border-radius: 999px;\n  padding: 0.1rem 0.5rem;\n  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;\n  font-size: 0.72rem;\n  letter-spacing: 0.08em;\n  text-transform: uppercase;\n}\n\n"]], "grey small print is not saying so"]];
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
