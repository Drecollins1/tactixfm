/**
 * install-window-banner.js -- Tactix FM, chat 42
 *
 * WHY (Ola): the window countdown was "too small and does not look like an
 * information". It is now a full-width banner that crawls across the top of
 * the club page: deep blue with BREAKING while the window is shut, red with
 * OPEN NOW while it is open. A phone set to reduce motion gets the same words
 * standing still. Needs install-window-clock first.
 *
 *   app/dashboard/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/dashboard/page.tsx", [["\n  if (open) {\n", "\n  // A BANNER, NOT A FOOTNOTE (chat 42, Ola: \"too small and does not look like\n  // an information... use all the space, bold, colourful, something catchy\").\n  // It scrolls, so it moves on a page where nothing else does.\n  if (open) {\n"], ["    return (\n      <p className=\"ce-window open\">\n        Transfer window &middot; <b>{away(open[1] - minute)}</b> left\n      </p>\n    )\n", "    return (\n      <div className=\"ce-window open\" role=\"status\">\n        <span className=\"ce-wtag\">OPEN NOW</span>\n        <span className=\"ce-wtrack\">\n          <span className=\"ce-wtext\">\n            TRANSFER WINDOW IS OPEN &nbsp;&middot;&nbsp; {away(open[1] - minute)} LEFT\n            &nbsp;&middot;&nbsp; BUY AND SELL BEFORE IT SHUTS &nbsp;&middot;&nbsp;\n          </span>\n        </span>\n      </div>\n    )\n"], ["  return (\n    <p className=\"ce-window\">\n      Transfer window opens {day} {hh}:{mm} &middot; <b>{away(soonest)}</b>\n    </p>\n  )\n", "  return (\n    <div className=\"ce-window\" role=\"status\">\n      <span className=\"ce-wtag\">BREAKING</span>\n      <span className=\"ce-wtrack\">\n        <span className=\"ce-wtext\">\n          TRANSFER WINDOW OPENS {day.toUpperCase()} {hh}:{mm} &nbsp;&middot;&nbsp;{' '}\n          {away(soonest)} TO GO &nbsp;&middot;&nbsp; GET YOUR COINS READY\n          &nbsp;&middot;&nbsp;\n        </span>\n      </span>\n    </div>\n  )\n"], ["\n.ce-window {\n", "\n/* the transfer window banner (chat 42) */\n.ce-window {\n"], [".ce-window {\n  margin: 0 0 0.6rem;\n  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;\n", ".ce-window {\n  display: flex;\n  align-items: stretch;\n  gap: 0;\n  margin: 0 0 0.9rem;\n  border-radius: 10px;\n  overflow: hidden;\n  background: linear-gradient(90deg, #12315C, #1D4E8F);\n  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;\n"], ["  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;\n  font-weight: 600;\n  font-size: 0.82rem;\n  letter-spacing: 0.02em;\n  color: var(--muted);\n}\n", "  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;\n}\n"], ["\n.ce-window b { color: var(--cream); font-weight: 700; }\n\n", "\n.ce-window.open { background: linear-gradient(90deg, #7A1F14, #C43A22); }\n\n"], ["\n.ce-window.open { color: var(--lamp); }\n.ce-window.open b { color: var(--lamp); }\n\n", "\n.ce-wtag {\n  flex: none;\n  display: flex;\n  align-items: center;\n  padding: 0.5rem 0.7rem;\n  background: rgba(0, 0, 0, 0.32);\n  color: #FFFFFF;\n  font-weight: 700;\n  font-size: 0.78rem;\n  letter-spacing: 0.08em;\n}\n\n.ce-wtrack {\n  flex: 1;\n  min-width: 0;\n  overflow: hidden;\n  display: flex;\n  align-items: center;\n  padding: 0.5rem 0;\n}\n\n.ce-wtext {\n  display: inline-block;\n  white-space: nowrap;\n  color: #FFFFFF;\n  font-weight: 700;\n  font-size: 0.9rem;\n  letter-spacing: 0.04em;\n  padding-left: 100%;\n  animation: ce-crawl 16s linear infinite;\n}\n\n@keyframes ce-crawl {\n  from { transform: translateX(0); }\n  to   { transform: translateX(-100%); }\n}\n\n/* a phone that asks for less movement gets the words, standing still */\n@media (prefers-reduced-motion: reduce) {\n  .ce-wtext { animation: none; padding-left: 0.7rem; }\n}\n\n"]], "A BANNER, NOT A FOOTNOTE"]];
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
