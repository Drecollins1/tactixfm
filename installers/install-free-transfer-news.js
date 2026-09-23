/**
 * install-free-transfer-news.js -- Tactix FM, chat 42
 *
 * WHY (Ola's screenshot): "Arsenal have signed I. Keita, Full-Back
 * (Attacking) - 0 coins." A free veteran costs nothing, and "0 coins" reads
 * like a fault. It now says "on a free transfer".
 *
 *   app/api/dashboard/route.ts
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/api/dashboard/route.ts", [["        text: `${buyer} have signed ${who.name}, ${who.profile ?? 'rated ' + who.rating}${\n          star ? ', for a club record' : ''\n        } \u2014 ${Number(m.price ?? 0).toLocaleString('en-GB')} coins.`,", "        // A free veteran costs nothing, and \"0 coins\" read like a bug\n        // (chat 42, from Ola's screenshot: \"Arsenal have signed I. Keita,\n        // Full-Back (Attacking) \u2014 0 coins\").\n        text: `${buyer} have signed ${who.name}, ${who.profile ?? 'rated ' + who.rating}${\n          star ? ', for a club record' : ''\n        } \u2014 ${\n          Number(m.price ?? 0) > 0\n            ? `${Number(m.price).toLocaleString('en-GB')} coins.`\n            : 'on a free transfer.'\n        }`,"]], "on a free transfer."]];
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
