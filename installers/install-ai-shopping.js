/**
 * install-ai-shopping.js -- Tactix FM, chat 42
 *
 * WHY (Ola: "can AI clubs also approach teams?"): offers ran one way only.
 * Computer clubs now bid for managers' players during a window, at 105 to 125
 * per cent of a man's worth, and the manager has his usual day to accept,
 * refuse or ask for more.
 *
 * The database decides when: the window must be open, a club is left alone for
 * 20 hours after the last approach, a man in a side is never asked for, and a
 * squad of 19 or fewer is not touched. Needs ai_offers_round() and the new
 * complete_offer() in the database.
 *
 *   app/api/simulate-due/route.ts
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/api/simulate-due/route.ts", [["\n    // ---- 1b. cover injuries in sides about to play ------------------------\n", "\n    /**\n     * COMPUTER CLUBS GO SHOPPING (chat 42, Ola). Offers used to run one way:\n     * a manager bid, an AI club answered. Now they come the other way too,\n     * which is what makes a window feel like a window. The database decides\n     * whether it is the right moment: the window must be open, a club is left\n     * alone for 20 hours after the last approach, a man in a side is never\n     * asked for, and a squad of 19 or fewer is not touched.\n     */\n    const { data: aiOffers } = await supabaseAdmin.rpc('ai_offers_round', { p_max: 2 })\n\n    // ---- 1b. cover injuries in sides about to play ------------------------\n"], ["      rested,\n      liveMoved: live.moved,\n", "      rested,\n      aiOffers,\n      liveMoved: live.moved,\n"]], "COMPUTER CLUBS GO SHOPPING"]];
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
