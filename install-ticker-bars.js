/**
 * install-ticker-bars.js -- Tactix FM, chat 42
 *
 * WHY (Ola): bars instead of dots between items, the news keeps its "AROUND
 * THE LEAGUE" heading inside the ticker, and the list that used to sit further
 * down the club page is gone -- the page should not say the same thing twice.
 * Needs install-news-ticker first.
 *
 *   app/dashboard/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/dashboard/page.tsx", [["\n            {news.length > 0 && (\n              <>\n                <h2 className=\"ce-h2\">Around the league</h2>\n                <ul className=\"ce-news\">\n                  {news.map((n) => (\n                    <li key={n.id} className={n.mine ? 'mine' : undefined}>\n                      <span className={`ce-newskind ${n.kind}`}>\n                        {n.kind === 'signing'\n                          ? 'Signing'\n                          : n.kind === 'result'\n                            ? 'Result'\n                            : n.kind === 'retirement'\n                              ? 'Retired'\n                              : 'Table'}\n                      </span>\n                      <span className=\"ce-newstext\">{n.text}</span>\n                    </li>\n                  ))}\n                </ul>\n              </>\n            )}\n\n", "\n            {/* \"Around the league\" lived here as a list. It is in the ticker\n                at the top now (chat 42, Ola), so the page does not say the\n                same thing twice. */}\n\n"], ["  const ticker = (lead: string) => {\n    const line = [lead, ...headlines].join('  \\u00b7  ')\n    const seconds = Math.max(16, Math.round(line.length / 7))\n", "  const ticker = (lead: string) => {\n    // Ola: bars, not dots -- and the news keeps the heading it had on the page\n    // below, which has gone now that it rides up here.\n    const line = [lead, ...(headlines.length ? ['AROUND THE LEAGUE'] : []), ...headlines].join(\n      '  \\u2502  ',\n    )\n    const seconds = Math.max(16, Math.round(line.length / 7))\n"]], "bars, not dots"]];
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
