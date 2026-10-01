/**
 * install-no-refusals.js -- Tactix FM, chat 42
 *
 * WHY (Ola, angry, and right): "STOP forcing formation down their throat!!!
 * When they change to 5-3-2, give them 5-3-2." The squad page still refused a
 * shape the squad could not fill line-for-line -- "Your squad cannot field a
 * 4-5-1. Sign a player first." -- and left the side in its old formation.
 *
 * The page now fills whatever places are left with the best men available,
 * whatever their position, and the server slots them into the shape. The only
 * thing that can still be refused is having fewer than eleven fit players.
 * What each man out of his line plays at is shown on his shirt.
 * Needs install-pick-your-shape first.
 *
 *   app/squad/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/squad/page.tsx", [["\n    if (keep.length !== 11) {\n", "\n    /**\n     * NOBODY IS TOLD TO GO AND SIGN A PLAYER (chat 42, Ola: \"STOP forcing\n     * formation down their throat... when they change to 5-3-2, give them\n     * 5-3-2\").\n     *\n     * This used to give up when the squad had too few men of a line -- three\n     * midfielders and a 4-5-1 wanted five -- and refuse the whole shape. A\n     * manager may play anyone anywhere now, so the places left over are filled\n     * with the best men still available, whatever their position, and the\n     * server slots them into the shape. What it costs each of them is on his\n     * shirt.\n     */\n    for (const p of rest) {\n      if (keep.length >= 11) break\n      if (kept.has(p.id)) continue\n      keep.push(p)\n      kept.add(p.id)\n    }\n\n    if (keep.length !== 11) {\n"], ["    if (keep.length !== 11) {\n      setError(`Your squad cannot field a ${target}. Sign a player first.`)\n      return\n", "    if (keep.length !== 11) {\n      setError('You need eleven fit players.')\n      return\n"]], "NOBODY IS TOLD TO GO AND SIGN A PLAYER"]];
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
