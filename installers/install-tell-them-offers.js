/**
 * install-tell-them-offers.js -- Tactix FM, chat 42
 *
 * WHY (Ola): "how will managers know that they can tap any club name to make
 * an offer?" They would not have. Three places say so: a line on the table
 * page, a purple NOTICE in the ticker for a week, and the guide, which is
 * where it still says so once the notice has gone.
 * Needs install-club-offers first.
 *
 *   app/table/page.tsx
 *   app/api/dashboard/route.ts
 *   app/guide/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/table/page.tsx", [["\n            <p className=\"ce-worth\">\n", "\n            {/* nobody knows a club name is tappable unless it says so\n                (chat 42, Ola) */}\n            <p className=\"ce-hint\">Tap a club to see its squad and bid for a player.</p>\n\n            <p className=\"ce-worth\">\n"], ["\n.ce-clublink { color: inherit; text-decoration: none; border-bottom: 1px dotted #3C4F44; }\n", "\n.ce-hint { margin: 0 0 0.7rem; font-size: 0.82rem; color: var(--muted); }\n\n.ce-clublink { color: inherit; text-decoration: none; border-bottom: 1px dotted #3C4F44; }\n"]], "{/* nobody knows a club name is tappable unless it says so"], ["app/api/dashboard/route.ts", [["     */\n    /** Only the keeper is strict, from 28 September (chat 42). */\n", "     */\n    /** Club-to-club offers, from 28 September (chat 42). */\n    const OFFERS_UNTIL = Date.parse('2026-10-05T23:00:00Z')\n    if (Date.now() < OFFERS_UNTIL) {\n      items.push({\n        id: 'notice-club-offers',\n        kind: 'notice',\n        at: new Date().toISOString(),\n        clubId: null,\n        mine: false,\n        text: 'New: tap any club in the table to see its squad and bid for a player.',\n      })\n    }\n\n    /** Only the keeper is strict, from 28 September (chat 42). */\n"]], "/** Club-to-club offers, from 28 September (chat 42). */"], ["app/guide/page.tsx", [["      'Open Sunday from 09:15 WAT, all Monday and all Tuesday, and again on Thursday between 18:00 and 22:00. Closed the rest of the week.',\n      'Players over 29 get cheaper each year.',\n", "      'Open Sunday from 09:15 WAT, all Monday and all Tuesday, and again on Thursday between 18:00 and 22:00. Closed the rest of the week.',\n      'You can also buy from another club: tap any club in the table to see its squad and bid for a player. A computer club answers at once; a manager has a day to accept, refuse or ask for more. Nobody can be sold below 18 players or a second goalkeeper.',\n      'Players over 29 get cheaper each year.',\n"]], "'You can also buy from another club: tap any club in the table to see its squad and bid for a player. A computer club answers at once; a manager has a day to accept, refuse or ask for more. Nobody can be sold below 18 players or a second goalkeeper.',"]];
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
