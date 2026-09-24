/**
 * install-fit-bench.js -- Tactix FM, chat 42
 *
 * WHY (Ola, an hour before playing his brother): he moved his injured 73-rated
 * midfielder to the reserves and the game kept putting him back among the
 * substitutes, leaving him six men on a bench of seven. When only the eleven
 * is sent, the server picks the bench itself -- the best seven outside the XI,
 * injuries ignored, and the injured man was the best of them. Fit players are
 * now preferred; an injured one only fills a place nobody else can.
 *
 *   app/api/squad/route.ts
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/api/squad/route.ts", [["      } else {\n        bench = rest\n          .sort((a, b) => (b.overall_rating ?? 0) - (a.overall_rating ?? 0))\n          .slice(0, BENCH_SIZE)\n          .map((p) => p.id as string)\n      }", "      } else {\n        /**\n         * AN INJURED MAN IS NOT A SUBSTITUTE (chat 42, Ola: \"I am moving\n         * injured A. Diallo to reserves but he is coming back to substitute\").\n         *\n         * When only the eleven is sent, the bench is chosen here: the best\n         * seven outside the XI. It took the highest ratings and ignored\n         * injuries, so Ola's injured 73 -- the best man in the squad -- was\n         * picked again every time he changed anything, taking one of the seven\n         * places for a player who cannot come on. A fit man is always\n         * preferred; an injured one only fills a place nobody else can.\n         */\n        const fit = rest.filter((p) => (p.injured_for ?? 0) === 0)\n        const hurt = rest.filter((p) => (p.injured_for ?? 0) > 0)\n        const byRating = (a: { overall_rating?: number | null }, b: { overall_rating?: number | null }) =>\n          (b.overall_rating ?? 0) - (a.overall_rating ?? 0)\n        bench = [...fit.sort(byRating), ...hurt.sort(byRating)]\n          .slice(0, BENCH_SIZE)\n          .map((p) => p.id as string)\n      }"]], "AN INJURED MAN IS NOT A SUBSTITUTE"]];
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
