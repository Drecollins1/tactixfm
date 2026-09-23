/**
 * install-fresh-claim.js -- Tactix FM, chat 42
 *
 * WHY: a club freed back to the AI keeps setup_completed_at and
 * squad_selected_at from its old manager. Mac claimed Closola Fc tonight,
 * was walked past naming his club and picking his squad, inherited a side he
 * never chose, and his club read as ready since 18 September -- which would
 * have made him eligible for promotion and prize money this Sunday.
 * Claiming a club now clears both.
 *
 *   lib/claimClub.ts
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["lib/claimClub.ts", [["    const { data, error } = await supabaseAdmin\n      .from('clubs')\n      .update({ claimed_by: managerId })\n      .eq('id', clubId)\n      .is('claimed_by', null)\n      .is('manager_id', null)\n      .select('id, name')", "    const { data, error } = await supabaseAdmin\n      .from('clubs')\n      .update({\n        claimed_by: managerId,\n        /**\n         * A CLUB HANDED ON STARTS AGAIN (chat 42).\n         *\n         * Closola Fc had been a test club, freed back to the AI when those\n         * accounts were deleted. Freeing it cleared the owner but left\n         * setup_completed_at and squad_selected_at from the old one, so when\n         * Mac claimed it tonight the game believed he had already named his\n         * club and picked his squad: he was walked past both, inherited\n         * someone else's side, and his club looked -- to the rollover -- as\n         * though it had been ready since 18 September.\n         *\n         * Whoever takes a club, takes it fresh.\n         */\n        setup_completed_at: null,\n        squad_selected_at: null,\n      })\n      .eq('id', clubId)\n      .is('claimed_by', null)\n      .is('manager_id', null)\n      .select('id, name')"]], "A CLUB HANDED ON STARTS AGAIN (chat 42)"]];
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
