/**
 * install-league-headline.js -- Tactix FM, chat 42
 *
 * WHY (Ola, the morning after his club was promoted): "Silver League 1" sat in
 * grey small print under the club name. A manager who has just gone up should
 * see where he is. The division is now a line of its own, in gold, under the
 * club name; the manager's own name drops below it.
 *
 *   app/dashboard/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/dashboard/page.tsx", [["                  <h1 className=\"ce-clubname\">{club.name}</h1>\n                  <p className=\"ce-sub\">\n                    {data?.league?.name ?? 'No league'} &middot; {data?.manager.username}\n                  </p>\n                </span>\n", "                  <h1 className=\"ce-clubname\">{club.name}</h1>\n                  {/* The division, said properly (chat 42, Ola, the morning he\n                      woke up in Silver): it sat in grey small print under the\n                      club name, and a manager who has just been promoted\n                      should see where he is. */}\n                  <p className=\"ce-league\">{data?.league?.name ?? 'No league'}</p>\n                  <p className=\"ce-sub\">{data?.manager.username}</p>\n                </span>\n"], ["\n.ce-tier {\n", "\n.ce-league {\n  margin: 0.1rem 0 0.15rem;\n  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;\n  font-weight: 700;\n  font-size: 1.15rem;\n  letter-spacing: 0.01em;\n  color: var(--lamp);\n}\n\n.ce-tier {\n"]], "The division, said properly (chat 42"]];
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
