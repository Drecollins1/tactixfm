/**
 * install-compare-tidy.js -- Tactix FM, chat 42
 *
 * WHY (Ola's screenshots): two Target Men printed the same description twice
 * and ate a third of the panel; the cards did not line up because appearances
 * showed on one side only; a line of advice sat where information should be;
 * and the pinned Swap bar showed a squad row around it. Needs
 * install-squad-panel and install-swap-at-thumb first.
 *
 *   app/squad/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/squad/page.tsx", [["  function card(p: Player, other: Player | null) {\n    const better = other ? p.overall_rating > other.overall_rating : false\n    return (\n      <div className=\"ce-card\">", "  /**\n   * One man's card, beside another's (chat 42, Ola's screenshot).\n   *\n   *  - the same rows in the same order on both sides, so the eye can run\n   *    across: appearances showed on one card and not the other\n   *  - what a profile MEANS is printed only when the two differ: two Target\n   *    Men said \"wins every header\" twice and took a third of the panel\n   */\n  function card(p: Player, other: Player | null) {\n    const better = other ? p.overall_rating > other.overall_rating : false\n    const sameKind = Boolean(other && p.profile && other.profile === p.profile)\n    return (\n      <div className=\"ce-card\">"], ["          {/* young players grow by playing (chat 41) */}\n          {p.age <= 29 && (\n            <>\n              {p.apps ?? 0} {(p.apps ?? 0) === 1 ? 'appearance' : 'appearances'} this season\n              <br />\n            </>\n          )}", "          {/* shown either side so the rows line up, even past 29 */}\n          {p.apps ?? 0} {(p.apps ?? 0) === 1 ? 'app' : 'apps'} this season\n          <br />"], ["        {p.profile && (\n          <p className=\"ce-kind\">\n            <b>{p.profile}</b>\n            {profileByName(p.profile) ? <span>{profileByName(p.profile)!.blurb}</span> : null}\n          </p>\n        )}", "        {p.profile && (\n          <p className=\"ce-kind\">\n            <b>{p.profile}</b>\n            {!sameKind && profileByName(p.profile) ? (\n              <span>{profileByName(p.profile)!.blurb}</span>\n            ) : null}\n          </p>\n        )}"], ["                        (canSwap\n                          ? 'Rating says how good he is; his profile says what he is good at. Swap them?'", "                        (canSwap\n                          ? `Swap ${a.name} and ${b.name}?`"], ["  box-shadow: 0 0.75rem 2rem rgba(0, 0, 0, 0.55);\n}", "  box-shadow: 0 0.75rem 2rem rgba(0, 0, 0, 0.55);\n}\n\n/* a dark strip behind the pinned bar, so a squad row does not show around it */\n.ce-compare-actions::before {\n  content: '';\n  position: absolute;\n  left: -0.75rem;\n  right: -0.75rem;\n  top: -0.75rem;\n  bottom: -0.75rem;\n  background: var(--pitch);\n  border-radius: 999px;\n  z-index: -1;\n}"]], "One man's card, beside another's (chat 42"]];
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
