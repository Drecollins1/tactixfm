/**
 * install-table-key.js -- Tactix FM, chat 42
 *
 * WHY (Ola): the promotion and relegation marks needed saying out loud. A key
 * under the table: green edge going up, red going down, gold your club. Only
 * managed, eligible clubs carry a mark -- an AI club top of Bronze does not go
 * up -- so the key only shows the parts that apply. Needs install-table-polish
 * and install-table-fit first.
 *
 *   app/table/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/table/page.tsx", [["            <p className=\"ce-note\">\n              Level on points is split by goal difference, then goals scored.\n            </p>", "            {/* What the coloured edges mean (chat 42, Ola). Only managed clubs\n                that are eligible are marked: an AI club top of the league does\n                not go up, so it carries no mark. */}\n            {anyPlayed && (\n              <p className=\"ce-key\">\n                {canGoUp && (\n                  <span className=\"ce-keyitem\">\n                    <i className=\"up\" /> going up\n                  </span>\n                )}\n                {canGoDown && (\n                  <span className=\"ce-keyitem\">\n                    <i className=\"down\" /> going down\n                  </span>\n                )}\n                <span className=\"ce-keyitem\">\n                  <i className=\"mine\" /> your club\n                </span>\n              </p>\n            )}\n\n            <p className=\"ce-note\">\n              Level on points is split by goal difference, then goals scored.\n            </p>"], [".ce-tag { font-size: 0.62rem; padding: 0.05rem 0.4rem; }\n`", ".ce-tag { font-size: 0.62rem; padding: 0.05rem 0.4rem; }\n\n/* the key to the coloured edges */\n.ce-key {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 0.9rem;\n  margin: 0.8rem 0 0;\n  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;\n  font-size: 0.78rem;\n  color: var(--muted);\n}\n\n.ce-keyitem { display: flex; align-items: center; gap: 0.35rem; }\n\n.ce-keyitem i {\n  width: 3px;\n  height: 0.85rem;\n  border-radius: 2px;\n  display: block;\n}\n.ce-keyitem i.up { background: var(--up); }\n.ce-keyitem i.down { background: var(--down); }\n.ce-keyitem i.mine { background: var(--lamp); }\n`"]], "className=\"ce-key\""]];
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
