/**
 * install-window-pinned.js -- Tactix FM, chat 42
 *
 * WHY (Ola): the banner scrolled away with the page, and "GET YOUR COINS
 * READY" was a line too many. It now stays pinned at the top of the screen
 * wherever the manager has scrolled to. Needs install-window-banner first.
 *
 *   app/dashboard/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/dashboard/page.tsx", [["            TRANSFER WINDOW IS OPEN &nbsp;&middot;&nbsp; {away(open[1] - minute)} LEFT\n            &nbsp;&middot;&nbsp; BUY AND SELL BEFORE IT SHUTS &nbsp;&middot;&nbsp;\n          </span>\n", "            TRANSFER WINDOW IS OPEN &nbsp;&middot;&nbsp; {away(open[1] - minute)} LEFT\n            &nbsp;&middot;&nbsp; BUY AND SELL BEFORE IT SHUTS &nbsp;&middot;&nbsp;&nbsp;\n          </span>\n"], ["          TRANSFER WINDOW OPENS {day.toUpperCase()} {hh}:{mm} &nbsp;&middot;&nbsp;{' '}\n          {away(soonest)} TO GO &nbsp;&middot;&nbsp; GET YOUR COINS READY\n          &nbsp;&middot;&nbsp;\n        </span>\n", "          TRANSFER WINDOW OPENS {day.toUpperCase()} {hh}:{mm} &nbsp;&middot;&nbsp;{' '}\n          {away(soonest)} TO GO &nbsp;&middot;&nbsp;&nbsp;\n        </span>\n"], ["\n/* the transfer window banner (chat 42) */\n.ce-window {\n", "\n/* The transfer window banner (chat 42). Pinned to the top of the screen\n   (Ola): it scrolled away with the page, and a manager halfway down his squad\n   is exactly the one who needs to know the window is coming. */\n.ce-window {\n"], [".ce-window {\n  display: flex;\n", ".ce-window {\n  position: sticky;\n  top: 0;\n  z-index: 5;\n  display: flex;\n"]], "Pinned to the top of the screen"]];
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
