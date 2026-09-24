/**
 * install-prize-scale-note.js -- Tactix FM, chat 42
 *
 * WHY: the prize scale above Bronze was marked "NOT yet confirmed by Ola" in
 * the code. He confirmed it in chat 42. No numbers change -- only the record,
 * which these comments are.
 *
 *   lib/ageing.ts
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["lib/ageing.ts", [["/**\n * The top three of each league, paid on the tier's scale (chat 41). Bronze is\n * Ola's 40,000 / 25,000 / 15,000. Higher tiers scale with what a stadium level\n * costs there, since that is what the money is for -- NOT yet confirmed by\n * Ola; no human club is above Bronze today.\n */", "/**\n * The top three of each league, paid on the tier's scale (chat 41). Bronze is\n * Ola's 40,000 / 25,000 / 15,000. Higher tiers scale with what a stadium level\n * costs there, since that is what the money is for.\n *\n * CONFIRMED by Ola, chat 42: Silver 100,000 / 62,500 / 37,500, Gold 220,000 /\n * 137,500 / 82,500, and so on up. No human club is above Bronze yet, but\n * eleven managers are playing Bronze League 1 and somebody goes up on Sunday.\n */"]], "CONFIRMED by Ola, chat 42"]];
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
