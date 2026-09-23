/**
 * install-late-league.js -- Tactix FM, chat 42
 *
 * WHY: when Bronze League 1 fills, sign-up 21 gets a new Bronze League 2.
 * It was given a full 38 rounds from the season's start (last Monday), so the
 * rounds already past were overdue and the scheduler would have played them
 * all at once -- the new manager's club playing match after match before he
 * had picked a man. Now a league built mid-season plays only the rounds that
 * are left (whole rounds, so the table stays fair).
 *
 * Tested: built on a Tuesday 20 minutes into the third round -> rounds 10 to
 * 38 kept, no round split.
 *
 *   lib/leagueCreator.ts   createLeagueInstance only; the rollover does not
 *                          use it
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["lib/leagueCreator.ts", [["  // -------- fixtures ----------------------------------------------------\n  const scheduled = scheduleFixtures(generateRounds(clubIds, true), seasonStart)\n\n", "  // -------- fixtures ----------------------------------------------------\n  const allRounds = scheduleFixtures(generateRounds(clubIds, true), seasonStart)\n\n"], ["\n  const { error: fixtureErr } = await db.from('matches').insert(\n    scheduled.map((f) => ({\n", "\n  /**\n   * A LEAGUE BUILT MID-SEASON PLAYS ONLY THE ROUNDS THAT ARE LEFT (chat 42).\n   *\n   * When a tier fills up, the 21st signup gets a brand-new league. Its season\n   * start is the ACTIVE season's -- last Monday -- so every round already in\n   * the past was being created as overdue, and the scheduler plays overdue\n   * matches at once: the new manager's first minutes would have been his\n   * club playing round after round back to back, before he had picked a man.\n   *\n   * So a whole round is left out if its first kickoff is in the past or less\n   * than ten minutes away (a round is staggered over 54 minutes, so judging\n   * match by match would split a round and leave the table uneven). Every club\n   * in the league plays the same rounds; next season it runs a full 38.\n   */\n  const cutoff = Date.now() + 10 * 60 * 1000\n  const firstKickoff = new Map<number, number>()\n  for (const f of allRounds) {\n    const t = f.kickoff.getTime()\n    firstKickoff.set(f.round, Math.min(firstKickoff.get(f.round) ?? t, t))\n  }\n  const scheduled = allRounds.filter((f) => (firstKickoff.get(f.round) ?? 0) >= cutoff)\n\n  // late on a Sunday there may be no rounds left at all: nothing to insert\n  const { error: fixtureErr } = scheduled.length === 0 ? { error: null } : await db.from('matches').insert(\n    scheduled.map((f) => ({\n"]]]];
const MARK = "chat 42";

const read = {};
for (const [path] of PLAN) {
  if (!fs.existsSync(path)) { console.log("STOPPED. " + path + " not found. Nothing was changed."); process.exit(1); }
  const raw = fs.readFileSync(path, "utf8");
  read[path] = { crlf: raw.includes("\r\n"), text: raw.replace(/\r\n/g, "\n") };
}

// already installed?
const done = PLAN.filter(([path, hunks]) => hunks.every(([, n]) => read[path].text.includes(n)));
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
