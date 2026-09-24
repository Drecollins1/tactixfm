/**
 * install-guide-what-it-is.js -- Tactix FM, chat 42
 *
 * WHY: a new manager said "some of the features were making it look like a
 * betting platform to me", in the same breath as "I'm just trying to
 * understand how the whole thing works". Nothing on the site says plainly what
 * the game IS, so coins and prizes fill the gap. The guide now opens with it.
 *
 *   app/guide/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/guide/page.tsx", [["        <h1 className=\"ce-title\">How it works</h1>\n        <p className=\"ce-lede\">The rules every manager plays by. All times WAT.</p>", "        <h1 className=\"ce-title\">How it works</h1>\n        {/*\n          Said plainly, first (chat 42). A new manager: \"some of the features\n          were making it look like a betting platform to me\". He was not\n          objecting -- he simply had no idea what the game was, and coins and\n          prizes fill that gap badly. So: what it is, before any of the rules.\n        */}\n        <p className=\"ce-lede\">\n          Tactix FM is a football management game. You take over a club, pick\n          your side and choose how it plays, and the matches are simulated.\n          There is nothing to wager and nothing to lose: coins are won by\n          managing well and spent on players, training and your ground. It is\n          free to play.\n        </p>\n        <p className=\"ce-lede\">The rules every manager plays by. All times WAT.</p>"]], "Tactix FM is a football management game."]];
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
