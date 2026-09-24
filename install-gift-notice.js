/**
 * install-gift-notice.js -- Tactix FM, chat 42
 *
 * WHY: every club has been gifted 30,000 coins after keepers at the newer
 * clubs spent days without their keeping attributes. A gift nobody is told
 * about is no apology, so it goes in the news and leads the ticker. It stops
 * showing itself after a week.
 *
 *   app/api/dashboard/route.ts   the notice
 *   app/dashboard/page.tsx       it leads the ticker
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/api/dashboard/route.ts", [["  id: string\n  kind: 'signing' | 'result' | 'top' | 'retirement'\n  at: string | null\n", "  id: string\n  kind: 'signing' | 'result' | 'top' | 'retirement' | 'notice'\n  at: string | null\n"], ["    if (ids.length === 0) return []\n\n", "    if (ids.length === 0) return []\n\n    /**\n     * A NOTICE FROM THE GAME (chat 42).\n     *\n     * Goalkeepers at every club founded after the middle of September were\n     * saved without their keeping attributes -- handling, reflexes, kicking --\n     * so the engine read them as ordinary players in goal. It went unnoticed\n     * for days. Ola gifted every club 30,000 coins by way of apology, and a\n     * gift nobody is told about is no apology at all.\n     *\n     * Written here, in code, rather than in a table: it is one announcement,\n     * it expires on its own, and nothing else in the game needs to know about\n     * it. If this becomes a habit, it wants a table of its own.\n     */\n    const NOTICE_UNTIL = Date.parse('2026-10-01T23:00:00Z')\n    if (Date.now() < NOTICE_UNTIL) {\n      items.push({\n        id: 'notice-keeper-gift',\n        kind: 'notice',\n        at: null,\n        clubId: null,\n        mine: false,\n        text:\n          'Every club has been gifted 30,000 coins. Goalkeepers at the newer clubs were ' +\n          'missing their keeping attributes for a few days. That is fixed, and this is the apology.',\n      })\n    }\n\n"]], "A NOTICE FROM THE GAME"], ["app/dashboard/page.tsx", [["  // longer the line, the slower it must crawl, or it would fly past.\n  const headlines = news.slice(0, 8).map((n) => n.text.toUpperCase())\n  const ticker = (lead: string) => {\n", "  // longer the line, the slower it must crawl, or it would fly past.\n  // A notice from the game leads the ticker while it lasts (chat 42).\n  const headlines = [\n    ...news.filter((n) => n.kind === 'notice'),\n    ...news.filter((n) => n.kind !== 'notice'),\n  ]\n    .slice(0, 8)\n    .map((n) => n.text.toUpperCase())\n  const ticker = (lead: string) => {\n"]], "A notice from the game leads the ticker"]];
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
