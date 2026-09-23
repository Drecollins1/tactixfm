/**
 * install-table-zones.js -- Tactix FM, chat 42
 *
 * WHY (Ola): the promotion places carried no mark, because only a managed,
 * eligible club was marked -- and an AI club sat top of Bronze. Now the ZONE
 * is marked: every club in a promotion or relegation place gets the edge, and
 * one that cannot take it (AI, or a manager who joined this week) gets a faded
 * one. Your own club keeps the gold name and row, so its zone edge shows too.
 * Needs the table polish, fit and key installers first.
 *
 *   app/table/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/table/page.tsx", [["                  const mine = club?.id === r.clubId\n                  const up = anyPlayed && canGoUp && r.eligible && pos <= PROMOTED\n                  const down =\n                    anyPlayed && canGoDown && r.eligible && pos > rows.length - RELEGATED\n                  const gd = r.goalsFor - r.goalsAgainst\n", "                  const mine = club?.id === r.clubId\n                  // THE ZONE IS MARKED, NOT JUST THE CLUB (chat 42, Ola:\n                  // \"nothing beside top 3 clubs\"). Every club in a promotion\n                  // or relegation place gets the edge; one that cannot take it\n                  // -- an AI club, or a manager who joined this week -- gets a\n                  // faded one, so the places are visible and the rule is still\n                  // honest.\n                  const up = anyPlayed && canGoUp && pos <= PROMOTED\n                  const down = anyPlayed && canGoDown && pos > rows.length - RELEGATED\n                  const faded = (up || down) && !r.eligible\n                  const gd = r.goalsFor - r.goalsAgainst\n"], ["                      key={r.clubId}\n                      className={[mine ? 'mine' : '', up ? 'up' : '', down ? 'down' : '']\n                        .filter(Boolean)\n", "                      key={r.clubId}\n                      className={[\n                        mine ? 'mine' : '',\n                        up ? 'up' : '',\n                        down ? 'down' : '',\n                        faded ? 'faded' : '',\n                      ]\n                        .filter(Boolean)\n"], ["                  <i className=\"mine\" /> your club\n                </span>\n", "                  <i className=\"mine\" /> your club\n                </span>\n                <span className=\"ce-keyitem\">\n                  <i className=\"faded\" /> place taken by a club that cannot move\n                </span>\n"], [".ce-keyitem i.mine { background: var(--lamp); }\n`\n", ".ce-keyitem i.mine { background: var(--lamp); }\n.ce-keyitem i.faded { background: var(--up); opacity: 0.3; }\n\n/* your club keeps the gold name and the warm row; the left edge belongs to\n   the zone now, so both can be seen at once (chat 42) */\ntr.mine td:first-child { box-shadow: none; }\ntr.mine.up td:first-child { box-shadow: inset 3px 0 0 var(--up); }\ntr.mine.down td:first-child { box-shadow: inset 3px 0 0 var(--down); }\ntr.faded td:first-child { opacity: 0.4; }\n`\n"]], "THE ZONE IS MARKED, NOT JUST THE CLUB"]];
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
