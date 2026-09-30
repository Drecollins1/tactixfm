/**
 * install-pick-your-shape.js -- Tactix FM, chat 42
 *
 * THE SHAPE IS WHAT THE MANAGER PICKED.
 *
 * WHY (Ola): "people are really complaining about the stiffness of the
 * formation... if they are using 4-4-2 and they want to change to 3-5-2, let
 * the shape be 3-5-2. That is why some of the managers don't come online
 * again."
 *
 * Choosing a formation was REFUSED unless the eleven already matched it --
 * "3-5-2: that leaves you a midfielder short. Change your Starting XI first."
 * A manager had to rebuild his side by hand before the game would let him play
 * the shape he wanted. Now the choice stands and the men are moved into it:
 * each keeps his own line while that line has room, best first, and whoever is
 * left fills the gaps in the nearest line.
 *
 * AND THE PITCH SAYS WHAT IT COSTS. Ola: "if someone is playing off position,
 * that yellow colour cannot make sense" -- with a whole side slotted into a
 * shape, half of it can be out of line and a wall of gold says nothing. Each
 * shirt now shows what that man is worth IN THE SLOT HE HAS BEEN GIVEN, with
 * his own rating struck through beside it. The same figures the engine uses:
 * 0.90 one line away, 0.75 two.
 *
 *   app/api/squad/route.ts   the formation moves the men
 *   app/squad/page.tsx       what he plays at, on the shirt
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/api/squad/route.ts", [["  ]\n}\n", "  ]\n}\n\n/** Which line a position belongs to. */\nconst LINE_OF: Record<string, 'GK' | 'def' | 'mid' | 'fwd'> = {\n  GK: 'GK',\n  CB: 'def', LB: 'def', RB: 'def', LWB: 'def', RWB: 'def',\n  CDM: 'mid', CM: 'mid', CAM: 'mid', LM: 'mid', RM: 'mid',\n  ST: 'fwd', CF: 'fwd', LW: 'fwd', RW: 'fwd',\n}\n\n/** The slot a man takes when he is moved into a line that is not his own. */\nconst FILLER: Record<'def' | 'mid' | 'fwd', string> = { def: 'CB', mid: 'CM', fwd: 'ST' }\n\n/**\n * Put the eleven into the shape the manager has chosen (chat 42).\n *\n * A man stays in his own line while that line has room, best first; the rest\n * fill whatever is still empty, nearest line first, so a winger covers\n * midfield before a centre-back does. Nobody is refused and nothing is\n * rearranged behind the manager's back beyond the shape he asked for.\n */\nasync function slotIntoShape(clubId: string, formation: string) {\n  const shape = (SHAPES[formation] ?? SHAPES[DEFAULT_FORMATION]).shape\n  const room: Record<'def' | 'mid' | 'fwd', number> = {\n    def: shape.def,\n    mid: shape.mid,\n    fwd: shape.fwd,\n  }\n\n  const { data: xi } = await supabaseAdmin\n    .from('players')\n    .select('id, position, overall_rating, plays')\n    .eq('club_id', clubId)\n    .eq('squad_role', 'Starting XI')\n\n  const men = (xi ?? [])\n    .filter((p) => p.position !== 'GK')\n    .sort((a, b) => (b.overall_rating ?? 0) - (a.overall_rating ?? 0))\n\n  const order: ('def' | 'mid' | 'fwd')[] = ['def', 'mid', 'fwd']\n  const distance = (from: string, to: string) =>\n    Math.abs(order.indexOf(from as 'def') - order.indexOf(to as 'def'))\n\n  const placed = new Map<string, string | null>()\n  const spare: typeof men = []\n\n  // his own line first, best men first\n  for (const p of men) {\n    const line = LINE_OF[p.position] ?? 'mid'\n    if (line !== 'GK' && room[line] > 0) {\n      room[line]--\n      placed.set(p.id as string, null)\n    } else {\n      spare.push(p)\n    }\n  }\n\n  // then the rest, into whatever is left, nearest line first\n  for (const p of spare) {\n    const from = LINE_OF[p.position] ?? 'mid'\n    const target = order\n      .filter((line) => room[line] > 0)\n      .sort((a, b) => distance(from, a) - distance(from, b))[0]\n    if (!target) {\n      placed.set(p.id as string, null)\n      continue\n    }\n    room[target]--\n    placed.set(p.id as string, FILLER[target])\n  }\n\n  for (const [id, plays] of placed) {\n    await supabaseAdmin.from('players').update({ plays }).eq('id', id)\n  }\n}\n"], ["\n    // Changing formation alone must leave a legal side, so the XI is checked\n    // against the new shape even when no XI was sent. A line is allowed to be\n    // short only when the squad cannot fill it, so the rest of the squad has to\n    // be read too, not just the eleven (chat 41).\n    if (formation && !startingXI) {\n", "\n    /**\n     * THE SHAPE IS WHAT THE MANAGER PICKED (chat 42, Ola: \"people are really\n     * complaining about the stiffness of the formation... if they are using\n     * 4-4-2 and they want to change to 3-5-2, let the shape be 3-5-2. That is\n     * why some of the managers don't come online again\").\n     *\n     * Choosing a formation used to be REFUSED unless the eleven already\n     * matched it -- \"3-5-2: that leaves you a midfielder short. Change your\n     * Starting XI first.\" So a manager had to rebuild his side by hand before\n     * the game would let him play the shape he wanted, which is the code\n     * making him do its work.\n     *\n     * Now the choice stands and the men are moved into it. Each man keeps his\n     * own line where the shape has room for him, by rating; whoever is left\n     * fills the gaps in the nearest line, which costs him something in the\n     * engine (0.90 one line away, 0.75 two) and is shown on the pitch.\n     */\n    if (formation && !startingXI) {\n"], ["    if (formation && !startingXI) {\n      const { data: current } = await supabaseAdmin\n        .from('players')\n        .select('position, squad_role, injured_for')\n        .eq('club_id', club.id)\n\n      const all = current ?? []\n      const inXi = all.filter((p) => p.squad_role === 'Starting XI')\n      const outside = all.filter((p) => p.squad_role !== 'Starting XI')\n\n      const wrong = lineupProblem(inXi, outside, xiRulesFor(formation))\n      if (wrong) {\n        return NextResponse.json(\n          { ok: false, error: `${formation}: ${wrong} Change your Starting XI first.` },\n          { status: 400 },\n        )\n      }\n    }\n", "    if (formation && !startingXI) {\n      await slotIntoShape(club.id, formation)\n    }\n"], ["        .neq('squad_role', 'Starting XI')\n    }\n", "        .neq('squad_role', 'Starting XI')\n\n      // the new eleven takes the shape the manager has chosen (chat 42)\n      await slotIntoShape(club.id, formation ?? club.selected_formation ?? DEFAULT_FORMATION)\n    }\n"]], "/** Which line a position belongs to. */"], ["app/squad/page.tsx", [["        : 'gk'\n\n", "        : 'gk'\n\n/** How far a man is from his own line: 0 in it, 1 next to it, 2 beyond. */\nfunction linesApart(p: { position: string; plays?: string | null }): number {\n  const order = ['def', 'mid', 'fwd']\n  const own = lineKeyOf(p.position)\n  const at = lineKeyOf(p.plays ?? p.position)\n  if (own === 'gk' || at === 'gk') return own === at ? 0 : 2\n  return Math.abs(order.indexOf(own) - order.indexOf(at))\n}\n\nconst outOfLine = (p: { position: string; plays?: string | null }) => linesApart(p) > 0\n\n/** What he is worth in the slot he has been given (chat 42). */\nfunction playingAt(p: {\n  position: string\n  plays?: string | null\n  overall_rating: number\n}): number {\n  const gap = linesApart(p)\n  const factor = gap === 0 ? 1 : gap === 1 ? 0.9 : 0.75\n  return Math.round((p.overall_rating ?? 0) * factor)\n}\n\n"], ["                >\n                  <span className=\"ce-num\">{p.overall_rating}</span>\n                  <span className=\"ce-shirtname\">{p.name}</span>\n", "                >\n                  {/* WHAT HE ACTUALLY PLAYS AT (chat 42, Ola: \"if someone is\n                      playing off position, that yellow colour cannot make\n                      sense\" -- once a whole side is slotted into a chosen\n                      shape, half of it can be out of line and a wall of gold\n                      says nothing). The big number is what he is worth in the\n                      slot he has been given, his own rating struck through\n                      beside it. Same figures the engine uses: 0.90 one line\n                      away, 0.75 two. */}\n                  <span className={outOfLine(p) ? 'ce-num lowered' : 'ce-num'}>\n                    {playingAt(p)}\n                  </span>\n                  {outOfLine(p) && <span className=\"ce-was\">{p.overall_rating}</span>}\n                  <span className=\"ce-shirtname\">{p.name}</span>\n"], [".ce-shirtpos.moved { color: #FFD27A; }\n.ce-retiring { color: #D98B6A; margin-left: 0.35rem; font-weight: 600; }\n", ".ce-shirtpos.moved { color: #FFD27A; }\n.ce-num.lowered { color: #FFD27A; }\n.ce-was {\n  position: absolute;\n  top: 0.05rem;\n  right: 0.3rem;\n  font-size: 0.58rem;\n  font-weight: 600;\n  color: rgba(255, 255, 255, 0.55);\n  text-decoration: line-through;\n}\n.ce-retiring { color: #D98B6A; margin-left: 0.35rem; font-weight: 600; }\n"], [".ce-shirt {\n  flex: 1;\n", ".ce-shirt {\n  position: relative;\n  flex: 1;\n"]], "/** How far a man is from his own line: 0 in it, 1 next to it, 2 beyond. */"]];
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
