/**
 * install-guide-back.js -- Tactix FM, chat 42
 * Ola: "Back to your club" at the top of the guide as well as the bottom.
 * Safe to run twice.
 */
const fs = require("fs");
const PATH = "app/guide/page.tsx";
const REPS = [["        <p className=\"ce-mark\">Tactix FM</p>\n        <h1 className=\"ce-title\">How it works</h1>", "        <p className=\"ce-top\">\n          <a href=\"/dashboard\">&larr; Back to your club</a>\n        </p>\n        <p className=\"ce-mark\">Tactix FM</p>\n        <h1 className=\"ce-title\">How it works</h1>"], [".ce-back { margin: 2.5rem 0 0; font-size: 0.9rem; }", ".ce-back { margin: 2.5rem 0 0; font-size: 0.9rem; }\n.ce-top { margin: 0 0 1.5rem; font-size: 0.9rem; }\n.ce-top a { color: var(--muted); }"]];
if (!fs.existsSync(PATH)) { console.log("STOPPED. " + PATH + " not found. Nothing was changed."); process.exit(1); }
const raw = fs.readFileSync(PATH, "utf8"), crlf = raw.includes("\r\n");
let t = raw.replace(/\r\n/g, "\n");
if (REPS.every(([, n]) => t.includes(n))) { console.log("Already installed. Nothing was changed."); process.exit(0); }
for (const [o] of REPS) if (t.split(o).length !== 2) { console.log("STOPPED. " + PATH + " is not the expected version. Nothing was changed."); process.exit(1); }
for (const [o, n] of REPS) t = t.replace(o, () => n);
fs.writeFileSync(PATH, crlf ? t.replace(/\n/g, "\r\n") : t);
console.log("updated  " + PATH);
console.log("DONE.");
