/**
 * install-drawn-where-he-plays.js -- Tactix FM, chat 42
 *
 * WHY (Ola, after putting his right winger in midfield): the shape said 3-5-2,
 * but the pitch still drew the man among the strikers, because it grouped
 * players by their natural position rather than the slot they had been given.
 * His slot now decides his row, as it decides everything else. The slot label
 * stays gold when a man is out of his own line, which was already there.
 * Needs install-play-anywhere first.
 *
 *   app/squad/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/squad/page.tsx", [["    const shapeNow = shapes[savedFormation] ?? { def: 4, mid: 4, fwd: 2 }\n    const lines: { key: string; players: Player[] }[] = [\n", "    const shapeNow = shapes[savedFormation] ?? { def: 4, mid: 4, fwd: 2 }\n    /**\n     * DRAWN WHERE HE PLAYS, NOT WHERE HE WAS BORN (chat 42, Ola: \"see where it\n     * went and dropped it, i expected it to pull it backwards\").\n     *\n     * A man may now be put in any outfield slot, and the shape counts him\n     * there -- but the pitch was still drawing him by his natural position, so\n     * a winger told to play CM stood among the strikers in a side the game\n     * called 3-5-2. His slot decides his row, as it decides everything else.\n     * His slot label stays gold, so it is plain he is out of his own line.\n     */\n    const rowOf = (p: Player) => {\n      const at = spotOf(p)\n      if (at === 'GK') return 'gk'\n      if (['CB', 'LB', 'RB', 'LWB', 'RWB'].includes(at)) return 'def'\n      if (['CDM', 'CM', 'CAM', 'LM', 'RM'].includes(at)) return 'mid'\n      return 'fwd'\n    }\n    const lines: { key: string; players: Player[] }[] = [\n"], ["    const lines: { key: string; players: Player[] }[] = [\n      { key: 'fwd', players: xi.filter((p) => ['ST', 'CF', 'LW', 'RW'].includes(p.position)).sort(leftToRight) },\n      { key: 'mid', players: xi.filter((p) => ['CDM', 'CM', 'CAM', 'LM', 'RM'].includes(p.position)).sort(leftToRight) },\n      { key: 'def', players: xi.filter((p) => ['CB', 'LB', 'RB', 'LWB', 'RWB'].includes(p.position)).sort(leftToRight) },\n      { key: 'gk', players: xi.filter((p) => p.position === 'GK') },\n    ]\n", "    const lines: { key: string; players: Player[] }[] = [\n      { key: 'fwd', players: xi.filter((p) => rowOf(p) === 'fwd').sort(leftToRight) },\n      { key: 'mid', players: xi.filter((p) => rowOf(p) === 'mid').sort(leftToRight) },\n      { key: 'def', players: xi.filter((p) => rowOf(p) === 'def').sort(leftToRight) },\n      { key: 'gk', players: xi.filter((p) => rowOf(p) === 'gk') },\n    ]\n"]], "DRAWN WHERE HE PLAYS, NOT WHERE HE WAS BORN"]];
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
