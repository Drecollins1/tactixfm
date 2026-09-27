/**
 * install-champions-tag.js -- Tactix FM, chat 42
 *
 * WHY (Ola, on the night of the first championship): a title should not scroll
 * past under LATEST beside somebody's signing. Champions and promotions now
 * take the bar to themselves, in gold, under a CHAMPIONS tag -- a third turn
 * between the transfer window and the league news. Needs
 * install-champions-tonight and install-ticker-turns first.
 *
 *   app/dashboard/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/dashboard/page.tsx", [["   */\n  const [turn, setTurn] = useState<'window' | 'news'>('window')\n\n", "   */\n  const [turn, setTurn] = useState<'window' | 'champions' | 'news'>('window')\n\n"], ["    : ''\n  const showNews = turn === 'news' && newsLine.length > 0\n", "    : ''\n\n  /**\n   * A TITLE GETS ITS OWN TURN (chat 42, Ola, on the night his club won the\n   * first championship). Champions and promotions are not \"latest news\" beside\n   * a signing: they take the bar to themselves, in gold, under CHAMPIONS.\n   */\n  const titleNews = news.filter(\n    (n) =>\n      n.id.startsWith('champions-') || n.id.startsWith('up-') || n.id.startsWith('season-'),\n  )\n  const titleLine = titleNews.map((n) => n.text.toUpperCase()).join('  \\u2502  ')\n  const showTitle = turn === 'champions' && titleLine.length > 0\n  const showNews = turn === 'news' && newsLine.length > 0\n"], ["            // hand over at the end of a pass, never in the middle of a word\n            if (newsLine) setTurn((t) => (t === 'window' ? 'news' : 'window'))\n          }}\n", "            // hand over at the end of a pass, never in the middle of a word\n            setTurn((t) => {\n              if (t === 'window') return titleLine ? 'champions' : newsLine ? 'news' : 'window'\n              if (t === 'champions') return newsLine ? 'news' : 'window'\n              return 'window'\n            })\n          }}\n"], ["        className={\n          showNews ? 'ce-window news' : closing ? 'ce-window closing' : 'ce-window open'\n        }\n", "        className={\n          showTitle\n            ? 'ce-window champions'\n            : showNews\n              ? 'ce-window news'\n              : closing\n                ? 'ce-window closing'\n                : 'ce-window open'\n        }\n"], ["        <span className=\"ce-wtag\">\n          {showNews ? 'LATEST' : closing ? 'LAST CALL' : 'OPEN NOW'}\n        </span>\n", "        <span className=\"ce-wtag\">\n          {showTitle ? 'CHAMPIONS' : showNews ? 'LATEST' : closing ? 'LAST CALL' : 'OPEN NOW'}\n        </span>\n"], ["        {ticker(\n          showNews\n            ? newsLine\n            : closing\n              ? `TRANSFER WINDOW SHUTS IN ${away(left)} \\u00b7 LAST CHANCE TO BUY AND SELL`\n              : `TRANSFER WINDOW IS OPEN \\u00b7 ${away(left)} LEFT \\u00b7 BUY AND SELL BEFORE IT SHUTS`,\n        )}\n", "        {ticker(\n          showTitle\n            ? titleLine\n            : showNews\n              ? newsLine\n              : closing\n                ? `TRANSFER WINDOW SHUTS IN ${away(left)} \\u00b7 LAST CHANCE TO BUY AND SELL`\n                : `TRANSFER WINDOW IS OPEN \\u00b7 ${away(left)} LEFT \\u00b7 BUY AND SELL BEFORE IT SHUTS`,\n        )}\n"], ["  return (\n    <div className={showNews ? 'ce-window news' : 'ce-window'} role=\"status\">\n      <span className=\"ce-wtag\">{showNews ? 'LATEST' : 'BREAKING'}</span>\n      {ticker(\n", "  return (\n    <div\n      className={\n        showTitle ? 'ce-window champions' : showNews ? 'ce-window news' : 'ce-window'\n      }\n      role=\"status\"\n    >\n      <span className=\"ce-wtag\">\n        {showTitle ? 'CHAMPIONS' : showNews ? 'LATEST' : 'BREAKING'}\n      </span>\n      {ticker(\n"], ["      {ticker(\n        showNews\n          ? newsLine\n          : `TRANSFER WINDOW OPENS ${day.toUpperCase()} ${hh}:${mm} \\u00b7 ${away(soonest)} TO GO`,\n      )}\n", "      {ticker(\n        showTitle\n          ? titleLine\n          : showNews\n            ? newsLine\n            : `TRANSFER WINDOW OPENS ${day.toUpperCase()} ${hh}:${mm} \\u00b7 ${away(soonest)} TO GO`,\n      )}\n"], ["\n/* the last half hour */\n", "\n/* a title, and the clubs going up: gold, and it says so */\n.ce-window.champions {\n  background: linear-gradient(90deg, #6B4A0E, #E9A13B);\n}\n.ce-window.champions .ce-wtag { color: #14100A; background: rgba(255, 255, 255, 0.45); }\n.ce-window.champions .ce-wtext { color: #14100A; }\n\n/* the last half hour */\n"]], "A TITLE GETS ITS OWN TURN"]];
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
