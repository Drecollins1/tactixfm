/**
 * install-window-colours.js -- Tactix FM, chat 42
 *
 * WHY (a manager's suggestion, passed on by Ola): the colour should mean
 * something. Blue while the window is shut, green while it is open, and red
 * with a slow pulse and a LAST CALL tag for the final half hour. A phone set
 * to reduce motion gets the colour without the pulse.
 * Needs install-ticker-colon first.
 *
 *   app/dashboard/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/dashboard/page.tsx", [["\n  if (open) {\n", "\n  // COLOUR MEANS SOMETHING (chat 42, a manager's suggestion): blue while the\n  // window is shut, green while it is open, red for the last half hour.\n  if (open) {\n"], ["  if (open) {\n    return (\n", "  if (open) {\n    const left = open[1] - minute\n    const closing = left <= 30\n    return (\n"], ["    return (\n      <div className=\"ce-window open\" role=\"status\">\n        <span className=\"ce-wtag\">OPEN NOW</span>\n        {ticker(\n", "    return (\n      <div className={closing ? 'ce-window closing' : 'ce-window open'} role=\"status\">\n        <span className=\"ce-wtag\">{closing ? 'LAST CALL' : 'OPEN NOW'}</span>\n        {ticker(\n"], ["        {ticker(\n          `TRANSFER WINDOW IS OPEN \\u00b7 ${away(open[1] - minute)} LEFT \\u00b7 BUY AND SELL BEFORE IT SHUTS`,\n        )}\n", "        {ticker(\n          closing\n            ? `TRANSFER WINDOW SHUTS IN ${away(left)} \\u00b7 LAST CHANCE TO BUY AND SELL`\n            : `TRANSFER WINDOW IS OPEN \\u00b7 ${away(left)} LEFT \\u00b7 BUY AND SELL BEFORE IT SHUTS`,\n        )}\n"], ["\n.ce-window.open { background: linear-gradient(90deg, #7A1F14, #C43A22); }\n\n", "\n.ce-window.open { background: linear-gradient(90deg, #14532D, #2E9E5B); }\n\n/* the last half hour */\n.ce-window.closing {\n  background: linear-gradient(90deg, #7A1F14, #C43A22);\n  animation: ce-urgent 2s ease-in-out infinite;\n}\n\n@keyframes ce-urgent {\n  0%, 100% { filter: brightness(1); }\n  50%      { filter: brightness(1.28); }\n}\n\n@media (prefers-reduced-motion: reduce) {\n  .ce-window.closing { animation: none; }\n}\n\n"]], "COLOUR MEANS SOMETHING"]];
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
