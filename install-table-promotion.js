/**
 * install-table-promotion.js -- Tactix FM, chat 42
 *
 * WHY (Ola): the key should say "promotion", and there should be no
 * relegation marks at all. Going down is still stated in the line above the
 * table. Needs the earlier table installers first.
 *
 *   app/table/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/table/page.tsx", [["                  const up = anyPlayed && canGoUp && pos <= PROMOTED\n                  const down = anyPlayed && canGoDown && pos > rows.length - RELEGATED\n                  const faded = (up || down) && !r.eligible\n                  const gd = r.goalsFor - r.goalsAgainst\n", "                  const up = anyPlayed && canGoUp && pos <= PROMOTED\n                  // No relegation marks (chat 42, Ola): going down is in the\n                  // line above the table, and a red edge on the bottom rows\n                  // said nothing a manager wanted to look at.\n                  const down = false && canGoDown && pos > rows.length - RELEGATED\n                  const faded = up && !r.eligible\n                  const gd = r.goalsFor - r.goalsAgainst\n"], ["                  <span className=\"ce-keyitem\">\n                    <i className=\"up\" /> going up\n                  </span>\n                )}\n                {canGoDown && (\n                  <span className=\"ce-keyitem\">\n                    <i className=\"down\" /> going down\n                  </span>\n", "                  <span className=\"ce-keyitem\">\n                    <i className=\"up\" /> promotion\n                  </span>\n"], ["                </span>\n                <span className=\"ce-keyitem\">\n                  <i className=\"faded\" /> place taken by a club that cannot move\n                </span>\n              </p>\n", "                </span>\n                {canGoUp && (\n                  <span className=\"ce-keyitem\">\n                    <i className=\"faded\" /> place held by a club that cannot go up\n                  </span>\n                )}\n              </p>\n"]], "No relegation marks (chat 42, Ola)"]];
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
