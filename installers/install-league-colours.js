/**
 * install-league-colours.js -- Tactix FM, chat 42
 *
 * WHY (Ola): "silver league should be written in silver, not gold." Each
 * division now wears its own metal -- bronze, silver, gold, platinum, elite --
 * so a promotion changes the colour at the top of the club card.
 * Needs install-tighter-card first.
 *
 *   app/dashboard/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/dashboard/page.tsx", [["                      is before anything else. */}\n                  <p className=\"ce-league\">{data?.league?.name ?? 'No league'}</p>\n                  <h1 className=\"ce-clubname\">{club.name}</h1>\n", "                      is before anything else. */}\n                  <p className={`ce-league ${(club.league_tier ?? '').toLowerCase()}`}>\n                    {data?.league?.name ?? 'No league'}\n                  </p>\n                  <h1 className=\"ce-clubname\">{club.name}</h1>\n"], ["\n/*\n", "\n/* Each division in its own metal (chat 42, Ola: \"silver league should be\n   written in silver, not gold\"). */\n.ce-league.bronze   { color: #C4793D; }\n.ce-league.silver   { color: #C9CFD6; }\n.ce-league.gold     { color: #E9A13B; }\n.ce-league.platinum { color: #D9E3EC; }\n.ce-league.elite    { color: #9FD8FF; }\n\n/*\n"]], "Each division in its own metal"]];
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
