/**
 * install-bench-swap.js -- Tactix FM, chat 42
 *
 * WHY (from Dare, 21 Sept: "I can't rest a player on substitute to reserve"):
 * he tapped a tired substitute (K. Dembele, legs 63) and a fresh reserve and
 * the page said "Both are out of your Starting XI, so there is nothing to
 * swap." A substitute and a reserve can now trade places with Swap.
 *
 *   app/squad/page.tsx       Swap for a substitute + a reserve; the keeper
 *                            rule still applies (keep one on the bench)
 *   app/api/squad/route.ts   the same eleven, sent only because the bench
 *                            changed, is not re-judged on its shape
 *
 * The wider change (only keepers strict, the shape follows the players) is
 * engine work and comes after the live engine is proven.
 *
 * Safe to run twice. Changes nothing unless both files are the expected version.
 */
const fs = require("fs");
const PLAN = [["app/squad/page.tsx", [["  const canSwap = Boolean(a && b && aIn !== bIn)\n\n", "  const canSwap = Boolean(a && b && aIn !== bIn)\n\n  /**\n   * A substitute and a reserve trade places (chat 42, from Dare: \"I can't rest\n   * a player on substitute to reserve\"). He tapped a tired substitute and a\n   * fresh reserve and was told there was nothing to swap. Now there is. Only\n   * the keeper rule applies: a keeper stays among the substitutes if the\n   * squad has one to spare.\n   */\n  const benchSwap = Boolean(a && b && !aIn && !bIn && roleOf(a) !== roleOf(b))\n  const benchOut = benchSwap ? (roleOf(a!) === 'Bench' ? a : b) : null\n  const benchIn = benchSwap ? (roleOf(a!) === 'Bench' ? b : a) : null\n  function benchSwapProblem(): string | null {\n    if (!benchOut || !benchIn) return null\n    const next = players.filter((p) => roleOf(p) === 'Bench' && p.id !== benchOut.id)\n    next.push(benchIn)\n    const spareKeeper = players.some((p) => roleOf(p) !== 'Starting XI' && p.position === 'GK')\n    if (spareKeeper && !next.some((p) => p.position === 'GK')) {\n      return 'Keep one goalkeeper among your substitutes.'\n    }\n    return null\n  }\n  const benchProblem = benchSwapProblem()\n\n  async function swapBench() {\n    if (!benchOut || !benchIn || benchProblem) return\n    const next = players\n      .filter((p) => roleOf(p) === 'Bench' && p.id !== benchOut.id)\n      .map((p) => p.id)\n    next.push(benchIn.id)\n    const ok = await post(\n      { startingXI: players.filter((x) => roleOf(x) === 'Starting XI').map((x) => x.id), bench: next },\n      `${benchIn.name} is a substitute. ${benchOut.name} moves to the reserves.`,\n    )\n    if (ok) clear()\n  }\n\n"], ["                    <p className=\"ce-note\">\n                      {problem ??\n                        (canSwap\n", "                    <p className=\"ce-note\">\n                      {benchSwap\n                        ? benchProblem ??\n                          `${benchOut!.name} goes to the reserves and ${benchIn!.name} becomes a substitute.`\n                        : problem ??\n                        (canSwap\n"], ["                          {busy ? 'Saving' : 'Swap places'}\n                        </button>\n", "                          {busy ? 'Saving' : 'Swap places'}\n                        </button>\n                      ) : benchSwap ? (\n                        // a substitute and a reserve trade places (chat 42)\n                        <button\n                          className=\"primary\"\n                          onClick={() => void swapBench()}\n                          disabled={benchProblem !== null || busy}\n                        >\n                          {busy ? 'Saving' : 'Swap'}\n                        </button>\n"]]], ["app/api/squad/route.ts", [["      const outside = (squad ?? []).filter((p) => !chosenIds.has(p.id as string))\n      const wrong = lineupProblem(\n        chosen as { position: string; injured_for?: number | null }[],\n        outside,\n        xiRulesFor(formation ?? club.selected_formation),\n      )\n      if (wrong) {\n", "      const outside = (squad ?? []).filter((p) => !chosenIds.has(p.id as string))\n      // The same eleven as now, sent only because the SUBSTITUTES changed, is\n      // not judged again (chat 42, from Dare): moving a tired substitute to the\n      // reserves must never be refused over the shape of the side.\n      const sameEleven =\n        !formation &&\n        (squad ?? []).filter((p) => p.squad_role === 'Starting XI').length === XI_SIZE &&\n        (squad ?? []).every((p) => (p.squad_role === 'Starting XI') === chosenIds.has(p.id as string))\n      const wrong = sameEleven\n        ? null\n        : lineupProblem(\n            chosen as { position: string; injured_for?: number | null }[],\n            outside,\n            xiRulesFor(formation ?? club.selected_formation),\n          )\n      if (wrong) {\n"]]]];
const MARK = "chat 42";

const read = {};
for (const [path] of PLAN) {
  if (!fs.existsSync(path)) { console.log("STOPPED. " + path + " not found. Nothing was changed."); process.exit(1); }
  const raw = fs.readFileSync(path, "utf8");
  read[path] = { crlf: raw.includes("\r\n"), text: raw.replace(/\r\n/g, "\n") };
}

// already installed?
const done = PLAN.filter(([path, hunks]) => hunks.every(([, n]) => read[path].text.includes(n)));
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
