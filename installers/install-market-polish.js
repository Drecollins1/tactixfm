/**
 * install-market-polish.js -- Tactix FM, chat 42
 *
 * WHY: the market is the busiest screen of the week and read as a wall of
 * names. Position chips in colour (keepers gold, defenders blue, midfielders
 * green, forwards red), rounded rows, pill buttons and filters, a warmer row
 * for a star. Prices, rules and who is listed are untouched.
 *
 *   app/market/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/market/page.tsx", [["const fmt = (n: number) => n.toLocaleString('en-GB')", "const fmt = (n: number) => n.toLocaleString('en-GB')\n\n/**\n * Which line a position belongs to, for the colour of its chip (chat 42):\n * keepers gold, defenders blue, midfielders green, forwards red. The market is\n * a long list of names, and the colour is how a manager finds his way down it.\n */\nconst lineOf = (position: string) =>\n  GROUPS.find((g) => g.positions.includes(position))?.key.toLowerCase() ?? 'mid'"], ["                      <span className=\"ce-pos\">{p.position}</span>\n                      <span className=\"ce-name\">\n                        {p.name}\n                        {p.is_star && <span className=\"ce-star\">Star</span>}", "                      <span className={`ce-pos ${lineOf(p.position)}`}>{p.position}</span>\n                      <span className=\"ce-name\">\n                        {p.name}\n                        {p.is_star && <span className=\"ce-star\">Star</span>}"], ["                      <span className=\"ce-pos\">{p.position}</span>\n                      <span className=\"ce-name\">\n                        {p.name}\n                        <small>", "                      <span className={`ce-pos ${lineOf(p.position)}`}>{p.position}</span>\n                      <span className=\"ce-name\">\n                        {p.name}\n                        <small>"], ["  line-height: 1.45;\n}\n`", "  line-height: 1.45;\n}\n\n/* ===========================================================================\n   POLISH (chat 42)\n   The market is the busiest screen of the week and read as a wall of names.\n   Position chips in colour, the rating as a badge, prices as pills, rounded\n   rows. Colour only -- prices, rules and who is listed are untouched.\n=========================================================================== */\n.ce-pos {\n  width: auto;\n  min-width: 2.6rem;\n  text-align: center;\n  font-size: 0.72rem;\n  padding: 0.2rem 0.4rem;\n  border-radius: 999px;\n  background: var(--raised);\n  border: 1px solid var(--rule);\n  color: var(--cream);\n}\n.ce-pos.gk  { background: #3A2B12; border-color: #E9A13B66; color: #E9A13B; }\n.ce-pos.def { background: #16283A; border-color: #4A7FB066; color: #7FB3E3; }\n.ce-pos.mid { background: #1B3427; border-color: #3E9A6866; color: #6FC79A; }\n.ce-pos.fwd { background: #3A1E18; border-color: #D4674A66; color: #E28A70; }\n\n.ce-list li {\n  gap: 0.6rem;\n  padding: 0.6rem 0.5rem;\n  border-bottom: 1px solid #1C2A22;\n  border-radius: 12px;\n}\n.ce-list li.star {\n  background: linear-gradient(90deg, #3A2B1233, var(--raised));\n  border-bottom-color: #E9A13B33;\n}\n\n.ce-rating { font-size: 1.25rem; }\n\n.ce-deal {\n  border-radius: 999px;\n  padding: 0.45rem 0.85rem;\n  min-width: 6.2rem;\n}\n.ce-deal.confirm { border-radius: 999px; }\n\n.ce-filter { border-radius: 999px; }\n.ce-tabs button { border-radius: 999px; }\n.ce-bank { border-radius: 14px; }\n.ce-star { border-radius: 999px; padding: 0.05rem 0.45rem; }\n`"]], "POLISH (chat 42)"]];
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
