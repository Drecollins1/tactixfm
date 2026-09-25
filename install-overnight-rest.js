/**
 * install-overnight-rest.js -- Tactix FM, chat 42
 *
 * WHY (Dare): "whenever I wake up I still see them tired and they didn't do
 * anything throughout the night." Legs only came back when a club played, so
 * the hours between the last whistle and the first kickoff counted for
 * nothing. Every club now gets a third of what it is missing back once a day,
 * before the first round. Ola chose a third rather than a full recovery so
 * that resting men during the day still matters.
 *
 * Needs apply_overnight_rest() and the daily_rest table in the database.
 *
 *   app/api/simulate-due/route.ts
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/api/simulate-due/route.ts", [["    // ---- 1b. cover injuries in sides about to play ------------------------\n    const covered = await coverInjuriesSoon()", "    /**\n     * A NIGHT'S REST (chat 42, from Dare: \"whenever I wake up I still see them\n     * tired and they didn't do anything throughout the night\").\n     *\n     * Legs came back only when a club played, so the fourteen hours between\n     * the last whistle at night and the first kickoff in the morning counted\n     * for nothing. Now every club gets a THIRD of what it is missing back,\n     * once a day, before the first round -- enough that a tired side wakes up\n     * better, not so much that resting men during the day stops mattering.\n     * Ola chose the third over a full recovery for exactly that reason.\n     *\n     * The database claims the day, so this can run on every tick and only the\n     * first one does anything.\n     */\n    const { data: rested } = await supabaseAdmin.rpc('apply_overnight_rest')\n\n    // ---- 1b. cover injuries in sides about to play ------------------------\n    const covered = await coverInjuriesSoon()"], ["      ok: true,\n      finished,", "      ok: true,\n      rested,\n      finished,"]], "A NIGHT'S REST (chat 42"]];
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
