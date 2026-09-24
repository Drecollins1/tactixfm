/**
 * install-notice-kind.js -- Tactix FM, chat 42
 *
 * WHY: install-gift-notice added the 'notice' kind to the server's NewsItem
 * but not to the club page's own copy of that type, so the build stopped.
 * My mistake, the second of the same shape today: check BOTH ends of a type
 * that is written out twice.
 *
 *   app/dashboard/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PATH = "app/dashboard/page.tsx";
const OLD = "  kind: 'signing' | 'result' | 'top' | 'retirement'", NEW = "  // 'notice' is an announcement from the game itself (chat 42). This page\n  // keeps its own copy of the shape the server sends; when one gains a kind,\n  // so must the other.\n  kind: 'signing' | 'result' | 'top' | 'retirement' | 'notice'";
if (!fs.existsSync(PATH)) { console.log("STOPPED. " + PATH + " not found. Nothing was changed."); process.exit(1); }
const raw = fs.readFileSync(PATH, "utf8"), crlf = raw.includes("\r\n");
const text = raw.replace(/\r\n/g, "\n");
if (text.includes("| 'notice'")) { console.log("Already installed. Nothing was changed."); process.exit(0); }
if (text.split(OLD).length !== 2) { console.log("STOPPED. " + PATH + " is not the expected version. Nothing was changed."); process.exit(1); }
const out = text.replace(OLD, () => NEW);
fs.writeFileSync(PATH, crlf ? out.replace(/\n/g, "\r\n") : out);
console.log("updated  " + PATH);
console.log("DONE.");
