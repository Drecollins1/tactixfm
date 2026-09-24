/**
 * install-fresh-pool.js -- Tactix FM, chat 42
 *
 * WHY: claiming a club cleared its setup and squad dates but left the old
 * manager's selection_pool. BARCA KINGS FC picked from a pool generated before
 * players had profiles, so his squad arrived with none and his keepers had no
 * keeping attributes. Needs install-fresh-claim first.
 *
 *   lib/claimClub.ts
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["lib/claimClub.ts", [["        setup_completed_at: null,\n        squad_selected_at: null,\n      })", "        setup_completed_at: null,\n        squad_selected_at: null,\n        /**\n         * AND THE POOL (chat 42, the same day, the same lesson twice).\n         *\n         * Clearing the two dates by hand freed six clubs but left their old\n         * selection_pool on them. BARCA KINGS FC then claimed one and was\n         * offered a pool generated before players had profiles at all, so his\n         * eighteen picks arrived with no profile and his keepers with no\n         * keeping. Freeing a club means clearing EVERYTHING the next manager\n         * should get fresh.\n         */\n        selection_pool: null,\n      })"]], "AND THE POOL (chat 42"]];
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
