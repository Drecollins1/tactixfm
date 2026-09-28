/**
 * install-pay-shown-right.js -- Tactix FM, chat 42
 *
 * WHY (Ola, having won in Silver): the match page said "+3,000 coins earned"
 * when he had actually been paid 7,500. Match pay scales with the division
 * now, and this page still held Bronze's numbers. The guide said the same
 * thing, so both are fixed.
 *
 *   app/match/[id]/page.tsx   what it tells you you earned
 *   app/guide/page.tsx        what the rules say
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/match/[id]/page.tsx", [["\n  // what the manager's own club earned from this result -- the same figures\n  // finish_matches() pays: 3,000 a win, 1,000 a draw since chat 41 (Ola; it\n  // was 1,500 and 500)\n  const myScore = mine === 'home' ? homeScore : mine === 'away' ? awayScore : null\n", "\n  /**\n   * What the manager's own club earned from this result.\n   *\n   * The same figures finish_matches() pays -- and since chat 42 that scales\n   * with the division: a Silver win is 7,500, not 3,000. This page said 3,000\n   * whatever league it was, so Ola won in Silver, was paid 7,500, and was told\n   * he had earned 3,000 (chat 42). Two places holding the same numbers: when\n   * one changes, change the other.\n   */\n  const PAY_SCALE: Record<string, number> = {\n    Bronze: 1, Silver: 2.5, Gold: 5.5, Platinum: 11.25, Elite: 22.5,\n  }\n  const payScale = PAY_SCALE[String(club?.league_tier ?? '')] ?? 1\n  const myScore = mine === 'home' ? homeScore : mine === 'away' ? awayScore : null\n"], ["      : myScore > theirScore\n        ? 3000\n        : myScore === theirScore\n", "      : myScore > theirScore\n        ? Math.round(3000 * payScale)\n        : myScore === theirScore\n"], ["        : myScore === theirScore\n          ? 1000\n          : 0\n", "        : myScore === theirScore\n          ? Math.round(1000 * payScale)\n          : 0\n"]], "* What the manager's own club earned from this result."], ["app/guide/page.tsx", [["    lines: [\n      '3,000 coins for a win, 1,000 for a draw.',\n      'The top three in each Bronze league win 40,000, 25,000 and 15,000.',\n", "    lines: [\n      'In Bronze, 3,000 coins for a win and 1,000 for a draw. Every division up pays more: Silver 7,500 and 2,500, Gold 16,500 and 5,500, and so on.',\n      'The top three in each Bronze league win 40,000, 25,000 and 15,000.',\n"]], "'In Bronze, 3,000 coins for a win and 1,000 for a draw. Every division up pays more: Silver 7,500 and 2,500, Gold 16,500 and 5,500, and so on.',"]];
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
