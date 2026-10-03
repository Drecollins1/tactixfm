/**
 * install-fit-men-only.js -- Tactix FM, chat 42
 *
 * WHY (Ola): "O. Ndlovu is injured and I have moved him to reserve, so what is
 * your formation code's business saying I cannot use 3-5-2?" Right: when I
 * made the shape builder fill the gaps with whoever was left, I forgot to
 * leave out the injured -- so it picked a hurt man, and the server refused the
 * whole formation. Only fit men are picked now.
 * Needs install-no-refusals first.
 *
 *   app/squad/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/squad/page.tsx", [["\n    // keep the best of the current XI in each line, up to what the shape wants\n", "\n    /**\n     * AN INJURED MAN IS NOT AVAILABLE (chat 42, Ola: \"O. Ndlovu is injured and\n     * I have moved him to reserve, so what is your formation code's business\n     * saying I cannot use 3-5-2?\"). He was right: this picked a side without\n     * looking at who was fit, so an injured man was put in the eleven and the\n     * server refused the whole shape. Nobody hurt is picked now.\n     */\n    const available = (p: Player) => (p.injured_for ?? 0) === 0\n\n    // keep the best of the current XI in each line, up to what the shape wants\n"], ["    // keep the best of the current XI in each line, up to what the shape wants\n    for (const p of xi) byGroup[groupOf(p)].push(p)\n    for (const g of Object.keys(need)) {\n", "    // keep the best of the current XI in each line, up to what the shape wants\n    for (const p of xi.filter(available)) byGroup[groupOf(p)].push(p)\n    for (const g of Object.keys(need)) {\n"], ["    const rest = players\n      .filter((p) => !kept.has(p.id))\n      .sort((x, y) => y.overall_rating - x.overall_rating)\n", "    const rest = players\n      .filter((p) => !kept.has(p.id) && available(p))\n      .sort((x, y) => y.overall_rating - x.overall_rating)\n"], ["    if (keep.length !== 11) {\n      setError('You need eleven fit players.')\n      return\n", "    if (keep.length !== 11) {\n      setError('You do not have eleven fit players.')\n      return\n"]], "AN INJURED MAN IS NOT AVAILABLE"]];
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
