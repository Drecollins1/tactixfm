/**
 * install-ftinjury.js -- Tactix FM, chat 42
 *
 * WHY: second-half stoppage time was re-rolled (2-6 minutes) every time a
 * match resumed during stoppage. A pause late on, or playing a match a minute
 * at a time, therefore ended matches early: 96.0' on average instead of 96.5'.
 * Now it is decided once, saved in the match state (ftInjury), and reused.
 *
 * MEASURED, 20,000 matches each way (60 v 60):
 *   before  whole 96.48'   minute-by-minute 96.00'
 *   after   whole 96.50'   minute-by-minute 96.49'
 *   goals 2.63, draws ~25.5%, home wins ~43% -- unchanged.
 * Old saved match states (no ftInjury) read it as 0, i.e. "not yet decided".
 *
 * Safe to run twice. Changes lib/engine/match-engine.ts only.
 */
const fs = require("fs");
const path = "lib/engine/match-engine.ts";
const REPS = [
 [
  "  htInjury: number;        // first-half stoppage time, once it is known (0 = not yet)\n",
  "  htInjury: number;        // first-half stoppage time, once it is known (0 = not yet)\n  ftInjury?: number;       // second-half stoppage time, once it is known (0 = not yet) -- chat 42\n"
 ],
 [
  "  let htInjury = resume ? resume.htInjury : 0;\n",
  "  let htInjury = resume ? resume.htInjury : 0;\n  let ftInjury = resume ? (resume.ftInjury ?? 0) : 0;\n"
 ],
 [
  "      const ftInjury = Math.max(randInt(2, 6), ftFrom - secondHalfEnd);\n",
  "      // Decided ONCE (chat 42). It used to be re-rolled every time the match\n      // resumed during stoppage, so a match resumed there ended early.\n      if (ftInjury === 0) ftInjury = randInt(2, 6);\n      ftInjury = Math.max(ftInjury, ftFrom - secondHalfEnd);\n"
 ],
 [
  "               stats: { home: homeStats, away: awayStats }, htInjury, halfTimeDone },\n",
  "               stats: { home: homeStats, away: awayStats }, htInjury, ftInjury, halfTimeDone },\n"
 ],
 [
  "      htInjury, halfTimeDone,\n    },\n",
  "      htInjury, ftInjury, halfTimeDone,\n    },\n"
 ]
];
const MARKER = "let ftInjury = resume ? (resume.ftInjury ?? 0) : 0;";
if (!fs.existsSync(path)) { console.log("STOPPED. " + path + " not found. Nothing was changed."); process.exit(1); }
let src = fs.readFileSync(path, "utf8");
const crlf = src.includes("\r\n");
src = src.replace(/\r\n/g, "\n");
if (src.includes(MARKER)) { console.log("Already installed. Nothing was changed."); process.exit(0); }
for (const [o] of REPS) {
  if (src.split(o).length !== 2) { console.log("STOPPED. match-engine.ts is not the expected version. Nothing was changed."); process.exit(1); }
}
for (const [o, n] of REPS) src = src.replace(o, () => n);
if (crlf) src = src.replace(/\n/g, "\r\n");
fs.writeFileSync(path, src);
console.log("updated  " + path);
console.log("DONE. 1 files updated.");
