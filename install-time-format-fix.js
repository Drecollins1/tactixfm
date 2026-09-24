/**
 * install-time-format-fix.js -- Tactix FM, chat 42
 *
 * WHY: install-league-today added a TIME_FORMAT the fixtures page already had,
 * so the build stopped with "Cannot redeclare block-scoped variable". My
 * mistake -- I patched from a copy and did not check the names already in the
 * file. The duplicate is removed; the page uses the one that was always there.
 *
 *   app/fixtures/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PATH = "app/fixtures/page.tsx";
const OLD = "  mine: boolean\n}\n\nconst TIME_FORMAT = new Intl.DateTimeFormat('en-GB', {\n  timeZone: 'Africa/Lagos',\n  hour: '2-digit',\n  minute: '2-digit',\n})", NEW = "  mine: boolean\n}";
if (!fs.existsSync(PATH)) { console.log("STOPPED. " + PATH + " not found. Nothing was changed."); process.exit(1); }
const raw = fs.readFileSync(PATH, "utf8"), crlf = raw.includes("\r\n");
const text = raw.replace(/\r\n/g, "\n");
const copies = (text.match(/const TIME_FORMAT/g) || []).length;
if (copies < 2) { console.log("Already installed. Nothing was changed."); process.exit(0); }
if (text.split(OLD).length !== 2) { console.log("STOPPED. " + PATH + " is not the expected version. Nothing was changed."); process.exit(1); }
const out = text.replace(OLD, () => NEW);
fs.writeFileSync(PATH, crlf ? out.replace(/\n/g, "\r\n") : out);
console.log("updated  " + PATH);
console.log("DONE.");
