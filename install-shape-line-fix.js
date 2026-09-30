/**
 * install-shape-line-fix.js -- Tactix FM, chat 42
 *
 * WHY: install-pick-your-shape added a LINE_OF that the squad route already
 * had further down, so the build stopped. My mistake, the second of this shape
 * -- check a name is free before adding it at the top level of a file. Mine is
 * now SHAPE_LINE.
 *
 *   app/api/squad/route.ts
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PATH = "app/api/squad/route.ts";
const PAIRS = [["/** Which line a position belongs to. */\nconst LINE_OF: Record<string, 'GK' | 'def' | 'mid' | 'fwd'> = {", "/** Which line a position belongs to. (LINE_OF is already taken further down.) */\nconst SHAPE_LINE: Record<string, 'GK' | 'def' | 'mid' | 'fwd'> = {"], ["    const line = LINE_OF[p.position] ?? 'mid'", "    const line = SHAPE_LINE[p.position] ?? 'mid'"], ["    const from = LINE_OF[p.position] ?? 'mid'", "    const from = SHAPE_LINE[p.position] ?? 'mid'"]];
if (!fs.existsSync(PATH)) { console.log("STOPPED. " + PATH + " not found. Nothing was changed."); process.exit(1); }
const raw = fs.readFileSync(PATH, "utf8"), crlf = raw.includes("\r\n");
let t = raw.replace(/\r\n/g, "\n");
if (t.includes("SHAPE_LINE")) { console.log("Already installed. Nothing was changed."); process.exit(0); }
for (const [o] of PAIRS) if (t.split(o).length !== 2) { console.log("STOPPED. " + PATH + " is not the expected version. Nothing was changed."); process.exit(1); }
for (const [o, n] of PAIRS) t = t.replace(o, () => n);
fs.writeFileSync(PATH, crlf ? t.replace(/\n/g, "\r\n") : t);
console.log("updated  " + PATH);
console.log("DONE.");
