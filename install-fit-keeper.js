/**
 * install-fit-keeper.js -- Tactix FM, chat 42
 *
 * WHY (Opefc, via Ola: "the swap button works but the swap will not happen"):
 * the rule that keeps a keeper among the substitutes counted an INJURED
 * keeper as cover, and the refusal did not say what to do instead. His only
 * bench keeper was injured, so every swap was refused -- and when his starting
 * keeper was hurt two minutes before kickoff, his side took the field with no
 * goalkeeper at all. Now the rule wants a FIT keeper and says which man to
 * move. cover_injuries in the database was fixed at the same time.
 *
 *   app/squad/page.tsx
 *   app/api/squad/route.ts
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/squad/page.tsx", [["    next.push(benchIn)\n    const spareKeeper = players.some((p) => roleOf(p) !== 'Starting XI' && p.position === 'GK')\n    if (spareKeeper && !next.some((p) => p.position === 'GK')) {\n      return 'Keep one goalkeeper among your substitutes.'\n    }\n", "    next.push(benchIn)\n    /**\n     * A FIT keeper, and say what to do about it (chat 42, from Opefc: the\n     * Swap button worked and nothing happened). The rule counted an injured\n     * keeper as cover, and the refusal said only that a keeper must stay on\n     * the bench -- not which man to move instead.\n     */\n    const fitSpare = players.some(\n      (p) => roleOf(p) !== 'Starting XI' && p.position === 'GK' && (p.injured_for ?? 0) === 0,\n    )\n    const fitOnBench = next.some((p) => p.position === 'GK' && (p.injured_for ?? 0) === 0)\n    if (fitSpare && !fitOnBench) {\n      return 'Keep a fit goalkeeper among your substitutes. Swap him for one of your reserve keepers instead.'\n    }\n"]], "A FIT keeper, and say what to do"], ["app/api/squad/route.ts", [["        }\n        // keep a substitute goalkeeper if the squad has a spare one at all\n        const benchKeepers = rest.filter(\n", "        }\n        /**\n         * Keep a FIT substitute keeper, if the squad has one to spare (chat\n         * 42). An injured keeper counted as cover, which is how Opefc ended up\n         * with an injured man holding the only bench keeper's place -- and,\n         * when his starting keeper was hurt two minutes before kickoff, with\n         * no keeper on the pitch at all.\n         */\n        const fit = (p: { injured_for?: number | null }) => (p.injured_for ?? 0) === 0\n        const benchKeepers = rest.filter(\n"], ["        const benchKeepers = rest.filter(\n          (p) => bench.includes(p.id as string) && p.position === 'GK',\n        ).length\n", "        const benchKeepers = rest.filter(\n          (p) => bench.includes(p.id as string) && p.position === 'GK' && fit(p),\n        ).length\n"], ["        ).length\n        if (benchKeepers < 1 && rest.some((p) => p.position === 'GK')) {\n          return NextResponse.json(\n", "        ).length\n        if (benchKeepers < 1 && rest.some((p) => p.position === 'GK' && fit(p))) {\n          return NextResponse.json(\n"], ["          return NextResponse.json(\n            { ok: false, error: 'Keep one goalkeeper among your substitutes.' },\n            { status: 400 },\n", "          return NextResponse.json(\n            {\n              ok: false,\n              error:\n                'Keep a fit goalkeeper among your substitutes. Swap him for one of your reserve keepers instead.',\n            },\n            { status: 400 },\n"]], "Keep a FIT substitute keeper"]];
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
