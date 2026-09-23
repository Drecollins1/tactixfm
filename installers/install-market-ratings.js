/**
 * install-market-ratings.js -- Tactix FM, chat 42
 *
 * WHY (Ola, from the screenshot): a star had no rating badge -- the first
 * number a manager looks at was small grey text -- and "Window closed" was
 * repeated under every button when the header already says it. Now every row
 * carries a rating badge (with potential underneath on the buy list), and the
 * buttons simply go dead. Needs install-market-polish first.
 *
 *   app/market/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/market/page.tsx", [["  function buyBlock(p: PoolPlayer): string | null {\n    if (!windowOpen) return 'Window closed'", "  /**\n   * Why a deal cannot be done. NOT the window (chat 42, Ola): the header\n   * already carries \"Window closed\", and repeating it under every button on\n   * every row said the same thing thirty times. The buttons still go dead.\n   */\n  function buyBlock(p: PoolPlayer): string | null {\n    if (!windowOpen) return ''"], ["  function sellBlock(p: SquadPlayer): string | null {\n    if (!windowOpen) return 'Window closed'", "  function sellBlock(p: SquadPlayer): string | null {\n    if (!windowOpen) return ''"], ["                        <small>\n                          {p.profile ? <b className=\"ce-profile\">{p.profile}</b> : null}\n                          {p.age} yrs &middot; rated {p.overall_rating}, potential {p.potential_rating}\n                        </small>\n                      </span>", "                        <small>\n                          {p.profile ? <b className=\"ce-profile\">{p.profile}</b> : null}\n                          {p.age} yrs\n                        </small>\n                      </span>\n                      {/* the number a manager looks at first (chat 42) */}\n                      <span className=\"ce-rate\">\n                        {p.overall_rating}\n                        <small>{p.potential_rating}</small>\n                      </span>"], ["                        <small>\n                          {p.profile ? <b className=\"ce-profile\">{p.profile}</b> : null}\n                          {p.age} yrs &middot; rated {p.overall_rating} &middot; {p.squad_role ?? 'Reserve'}\n                        </small>\n                      </span>", "                        <small>\n                          {p.profile ? <b className=\"ce-profile\">{p.profile}</b> : null}\n                          {p.age} yrs &middot; {p.squad_role ?? 'Reserve'}\n                        </small>\n                      </span>\n                      <span className=\"ce-rate\">{p.overall_rating}</span>"], [".ce-star { border-radius: 999px; padding: 0.05rem 0.45rem; }\n`", ".ce-star { border-radius: 999px; padding: 0.05rem 0.45rem; }\n\n/* the rating badge: what he is now, and what he could be */\n.ce-rate {\n  flex: none;\n  min-width: 2.5rem;\n  text-align: center;\n  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;\n  font-weight: 700;\n  font-size: 1.15rem;\n  line-height: 1;\n  color: var(--cream);\n  background: var(--raised);\n  border: 1px solid var(--rule);\n  border-radius: 10px;\n  padding: 0.3rem 0.35rem;\n}\n\n.ce-rate small {\n  display: block;\n  font-size: 0.68rem;\n  font-weight: 600;\n  color: var(--muted);\n  margin-top: 0.1rem;\n}\n\n/* nothing to say under a dead button */\n.ce-why:empty { display: none; }\n`"]], "the rating badge: what he is now"]];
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
