/**
 * install-squad-freedom.js -- Tactix FM, chat 42
 *
 * ONLY THE KEEPER IS STRICT.
 *
 * WHY: Dare first ("the substitute too strict"), then Ola, who paid 99,000
 * coins for a right winger his own game would not let him pick: "that was why
 * someone said the game is difficult to play". A manager may now field any
 * eleven he likes -- three at the back, five forwards, whatever he wants --
 * with exactly one goalkeeper. The code no longer decides for him.
 *
 * AND THE SHAPE FOLLOWS THE PLAYERS. The engine reads each line's AVERAGE
 * rating, so freedom alone would have let a manager keep a 4-3-3's attacking
 * boost while fielding one striker -- his best man's rating, undiluted.
 * shapeFor() works out which of the six shapes a side is actually playing and
 * the engine is given that; the manager's own choice still stands whenever his
 * eleven matches it.
 *
 * MEASURED, 20,000 matches each (one striker, five at the back, four in
 * midfield, against a proper 4-3-3):
 *   label kept (old)      won 58.9%, scored 2.92   <- the loophole
 *   shape follows (new)   won 50.8%, scored 2.04
 * Parking the bus still works as football. It is no longer a free 34% on the
 * attack.
 *
 *   lib/lineup.ts      the rule, and shapeFor()
 *   lib/playMatch.ts   the shape a match is played with
 *   lib/liveMatch.ts   the same, after a pause
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["lib/lineup.ts", [[" * ONE COPY OF THE RULE, USED BY BOTH THE PAGE AND THE ROUTE (chat 41).\n * The transfer window taught us what happens otherwise: three copies of the\n * same rule, one of them stale, and the page cheerfully offering something the\n * server would refuse.\n *\n", " * ONE COPY OF THE RULE, USED BY BOTH THE PAGE AND THE ROUTE (chat 41).\n *\n"], [" *\n * THE RULE (Ola's, chat 41)\n *\n", " *\n * THE RULE (chat 42: ONLY THE KEEPER IS STRICT)\n *\n"], [" *\n * A change is judged on its own terms. Swapping a keeper for a keeper, or a\n * striker for a striker, changes no line and is always allowed -- the old check\n * judged the whole eleven, so one line being short for any reason refused every\n * swap in the squad, keeper for keeper included.\n *\n", " *\n * Eleven men, exactly one goalkeeper. Everything else is the manager's\n * business: play three at the back, or five forwards, or nobody in midfield.\n *\n"], [" *\n * A line may go short ONLY when the squad genuinely cannot fill it: everyone\n * who plays there is injured, or there is nobody who plays there at all. Then\n * a player from another line takes the place, which is exactly what a real\n * manager does. If a fit player for that line is sitting on the bench, the\n * side is not short -- it is wrong, and the change is refused.\n *\n", " *\n * Until chat 42 a line could only go short when the squad genuinely could not\n * fill it. Dare hit it first -- \"the substitute too strict\" -- and then Ola,\n * having paid 99,000 coins for a right winger he could not put in his side:\n * \"that was why someone said the game is difficult to play\". The old rule was\n * the code deciding for the manager, which is the one thing this game does\n * not do.\n *\n"], [" *\n * Injured men do not count as available. They cannot be picked (chat 40).\n */\n", " *\n * THE SHAPE FOLLOWS THE PLAYERS. The engine reads each line's AVERAGE rating,\n * so a free hand without this would let a manager keep a 4-3-3's attacking\n * boost while fielding one striker -- his best man's rating, undiluted. So\n * shapeFor() below works out which formation a side is ACTUALLY playing from\n * the men in it, and the engine is given that. Field one forward and you get\n * a one-forward shape, with a one-forward shape's attack.\n *\n * Injured men still cannot be picked (chat 40).\n */\n"], ["  rest: LineupPlayer[],\n  rules: LineRule[],\n): string | null {\n", "  rest: LineupPlayer[],\n  _rules: LineRule[],\n): string | null {\n"], ["): string | null {\n  for (const rule of rules) {\n    const have = xi.filter((p) => rule.positions.includes(p.position)).length\n    const want = rule.min\n\n", "): string | null {\n  const keepers = xi.filter((p) => p.position === 'GK').length\n\n"], ["\n    if (have >= want) continue\n\n    // short: allowed only if nobody fit could have taken the place\n    const spare = rest.filter((p) => rule.positions.includes(p.position) && fit(p)).length\n    if (spare > 0) {\n      return want - have === 1\n        ? `That leaves you ${one(rule.label)} short. Bring one of your fit ${many(rule.label)} in.`\n        : `That leaves you ${want - have} ${many(rule.label)} short. Bring your fit ${many(rule.label)} in.`\n    }\n  }\n", "\n  if (keepers > 1) {\n    return 'Only one goalkeeper can start. Put the other among your substitutes.'\n  }\n"], ["\n  // A line can only be over if another is short, and every shortage here has\n  // already been shown to be unavoidable. So there is nothing left to refuse:\n  // the manager is covering a hole with whoever he has, which is allowed.\n  return null\n", "\n  if (keepers === 0) {\n    const spare = rest.some((p) => p.position === 'GK' && fit(p))\n    if (spare) return 'You need a goalkeeper. Bring one of your fit keepers in.'\n  }\n\n  // Everything else is the manager's to decide (chat 42).\n  return null\n"], ["  return null\n}\n\n", "  return null\n}\n\n/** Which line a position belongs to. */\nconst LINE_OF: Record<string, 'GK' | 'DEF' | 'MID' | 'FWD'> = {\n  GK: 'GK',\n  CB: 'DEF', LB: 'DEF', RB: 'DEF', LWB: 'DEF', RWB: 'DEF',\n  CDM: 'MID', CM: 'MID', CAM: 'MID', LM: 'MID', RM: 'MID',\n  ST: 'FWD', CF: 'FWD', LW: 'FWD', RW: 'FWD',\n}\n\n/** The shapes the engine knows, as defenders / midfielders / forwards. */\nconst SHAPES: [string, number, number, number][] = [\n  ['4-4-2', 4, 4, 2],\n  ['4-3-3', 4, 3, 3],\n  ['3-5-2', 3, 5, 2],\n  ['5-3-2', 5, 3, 2],\n  ['4-2-3-1', 4, 5, 1],\n  ['4-5-1', 4, 5, 1],\n]\n\n/**\n * WHAT SHAPE IS THIS SIDE ACTUALLY PLAYING (chat 42).\n *\n * The manager's chosen formation is used when the men in the side match it.\n * When they do not -- which is now allowed -- the nearest shape to what he has\n * actually picked is used instead, so the engine judges the side in front of\n * it rather than a label. A player's slot (`plays`) counts before his natural\n * position, because that is where his manager has put him.\n */\nexport function shapeFor(\n  xi: { position: string; plays?: string | null }[],\n  chosen: string | null | undefined,\n): string {\n  let def = 0\n  let mid = 0\n  let fwd = 0\n  for (const p of xi) {\n    const line = LINE_OF[String(p.plays ?? p.position)] ?? 'MID'\n    if (line === 'DEF') def++\n    else if (line === 'MID') mid++\n    else if (line === 'FWD') fwd++\n  }\n\n  if (def + mid + fwd === 0) return chosen ?? '4-4-2'\n\n  const asChosen = SHAPES.find(([name]) => name === chosen)\n  if (asChosen && asChosen[1] === def && asChosen[2] === mid && asChosen[3] === fwd) {\n    return asChosen[0]\n  }\n\n  let best = SHAPES[0]\n  let bestGap = Number.POSITIVE_INFINITY\n  for (const shape of SHAPES) {\n    // Forwards count most and defenders next: the number of men up front is\n    // what a formation's attack is really about, and a side with five at the\n    // back should not be read as a flat four (chat 42, measured against the\n    // six known shapes).\n    const gap =\n      2 * (shape[3] - fwd) ** 2 + 1.5 * (shape[1] - def) ** 2 + (shape[2] - mid) ** 2\n    if (gap < bestGap) {\n      bestGap = gap\n      best = shape\n    }\n  }\n  return best[0]\n}\n\n"]], "* THE RULE (chat 42: ONLY THE KEEPER IS STRICT)"], ["lib/playMatch.ts", [["import { simulateMatch } from './engine/match-engine'\nimport type { Team, Tactic, Position } from './engine/types'\n", "import { simulateMatch } from './engine/match-engine'\nimport { shapeFor } from './lineup'\nimport type { Team, Tactic, Position } from './engine/types'\n"], ["    name: club.name,\n    formation: club.selected_formation ?? '4-4-2',\n    // the home crowd (chat 40); only ever read for the side playing at home\n", "    name: club.name,\n    // THE SHAPE FOLLOWS THE PLAYERS (chat 42). The manager's choice stands\n    // when his eleven matches it; otherwise the side is judged as the shape he\n    // has actually put out.\n    formation: shapeFor(\n      players as unknown as { position: string; plays?: string | null }[],\n      club.selected_formation,\n    ),\n    // the home crowd (chat 40); only ever read for the side playing at home\n"]], "import { shapeFor } from './lineup'"], ["lib/liveMatch.ts", [["import type { MatchEvent, Team, Tactic, Position } from './engine/types'\nimport { SECONDS_PER_MINUTE } from './playMatch'\n", "import type { MatchEvent, Team, Tactic, Position } from './engine/types'\nimport { shapeFor } from './lineup'\nimport { SECONDS_PER_MINUTE } from './playMatch'\n"], ["    name: club.name,\n    formation: formationOverride ?? club.selected_formation ?? '4-4-2',\n    // a match that resumes after a pause must be played in the same ground\n", "    name: club.name,\n    // THE SHAPE FOLLOWS THE PLAYERS (chat 42): the chosen formation when the\n    // eleven matches it, otherwise the shape actually on the pitch.\n    formation: shapeFor(\n      (players ?? []) as unknown as { position: string; plays?: string | null }[],\n      formationOverride ?? club.selected_formation,\n    ),\n    // a match that resumes after a pause must be played in the same ground\n"]], "import { shapeFor } from './lineup'"]];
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
