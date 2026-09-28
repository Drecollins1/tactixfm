/**
 * install-fixture-times.js -- Tactix FM, chat 42
 *
 * WHY: the evening rounds moved to 18:00 and 20:00 a week ago, but only the
 * matches that already existed were moved. The fixture maker still wrote 19:00
 * and 22:00, so every rollover built the new season with the old times and 240
 * matches had to be shifted by hand on the Monday -- twice now. Season 8
 * onwards comes out right.
 *
 * The Thursday transfer window (chat 42) is added to the TypeScript copy of
 * the window rule at the same time, so it matches transfer_window_open() in
 * the database.
 *
 *   lib/fixtureGenerator.ts
 *
 * Only new seasons are affected; nothing already scheduled changes.
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["lib/fixtureGenerator.ts", [["/** WAT kickoff hours for a normal Mon-Sat matchday. */\nconst WEEKDAY_SLOTS_WAT = [10, 12, 14, 16, 19, 22]", "/**\n * WAT kickoff hours for a normal Mon-Sat matchday.\n *\n * The evening rounds moved from 19:00 and 22:00 to 18:00 and 20:00 in chat 42\n * (Ola: \"my last match is 10:48pm, that is too late in the night\"). A round is\n * staggered over 54 minutes, so a 20:00 round is finished by about 21:01.\n *\n * Until now this list still said 19 and 22, so every rollover built the new\n * season with the old times and they had to be moved by hand on the Monday --\n * 240 matches, twice.\n */\nconst WEEKDAY_SLOTS_WAT = [10, 12, 14, 16, 18, 20]"], [" * Monday-Saturday: 6 rounds per day  (10:00, 12:00, 14:00, 16:00, 19:00, 22:00 WAT)", " * Monday-Saturday: 6 rounds per day  (10:00, 12:00, 14:00, 16:00, 18:00, 20:00 WAT)"], ["/** The last round of a 38-round week: every match together, at 22:00. */", "/** The last round of a 38-round week: every match together, at 14:00. */"], ["export function transferWindowForDay(dayIndex: number): TransferWindowState {\n  // 0=Mon 1=Tue 2=Wed 3=Thu 4=Fri 5=Sat 6=Sun\n  // Sunday opens at 09:15 WAT, once the staggered morning round is over (chat 41); by day alone\n  // it counts as open\n  return dayIndex <= 1 || dayIndex === 6 ? 'open' : 'locked'\n}", "export function transferWindowForDay(dayIndex: number): TransferWindowState {\n  // 0=Mon 1=Tue 2=Wed 3=Thu 4=Fri 5=Sat 6=Sun\n  // Sunday opens at 09:15 WAT, once the staggered morning round is over (chat\n  // 41); Thursday opens 18:00 to 22:00 (chat 42, Ola, to mirror a deadline\n  // day). By day alone both count as open.\n  return dayIndex <= 1 || dayIndex === 3 || dayIndex === 6 ? 'open' : 'locked'\n}"]], "The evening rounds moved from 19:00 and 22:00"]];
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
