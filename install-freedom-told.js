/**
 * install-freedom-told.js -- Tactix FM, chat 42
 *
 * WHY (Ola): tell the managers that only the keeper is strict now.
 *
 *   - a purple NOTICE turn in the ticker, for when the game itself speaks:
 *     "New: pick any eleven you like. Only the goalkeeper is fixed." It runs
 *     for a week, and the coin-gift notice moves into the same turn.
 *   - the guide, which still described the old rule. The banner disappears in
 *     a week; the guide is where a manager checks.
 *
 *   app/api/dashboard/route.ts   the announcement
 *   app/dashboard/page.tsx       the purple turn
 *   app/guide/page.tsx           the rule, written down
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/api/dashboard/route.ts", [["     */\n    const NOTICE_UNTIL = Date.parse('2026-10-01T23:00:00Z')\n", "     */\n    /** Only the keeper is strict, from 28 September (chat 42). */\n    const FREEDOM_UNTIL = Date.parse('2026-10-05T23:00:00Z')\n    if (Date.now() < FREEDOM_UNTIL) {\n      items.push({\n        id: 'notice-squad-freedom',\n        kind: 'notice',\n        at: new Date().toISOString(),\n        clubId: null,\n        mine: false,\n        // Short, because it goes past at speed. The detail is in the guide.\n        text: 'New: pick any eleven you like. Only the goalkeeper is fixed.',\n      })\n    }\n\n    const NOTICE_UNTIL = Date.parse('2026-10-01T23:00:00Z')\n"]], "/** Only the keeper is strict, from 28 September (chat 42). */"], ["app/dashboard/page.tsx", [["   */\n  const [turn, setTurn] = useState<'window' | 'champions' | 'news'>('window')\n\n", "   */\n  const [turn, setTurn] = useState<'window' | 'champions' | 'notice' | 'news'>('window')\n\n"], ["  )\n  const titleLine = titleNews.map((n) => n.text.toUpperCase()).join('  \\u2502  ')\n", "  )\n\n  /**\n   * A word from the game itself (chat 42): a new rule, or an apology. Purple,\n   * under NOTICE, so it is plainly the game talking rather than the league.\n   */\n  const noticeNews = news.filter((n) => n.id.startsWith('notice-'))\n  const noticeLine = noticeNews.map((n) => n.text.toUpperCase()).join('  \\u2502  ')\n  const titleLine = titleNews.map((n) => n.text.toUpperCase()).join('  \\u2502  ')\n"], ["  const showTitle = turn === 'champions' && titleLine.length > 0\n  const showNews = turn === 'news' && newsLine.length > 0\n", "  const showTitle = turn === 'champions' && titleLine.length > 0\n  const showNotice = turn === 'notice' && noticeLine.length > 0\n  const showNews = turn === 'news' && newsLine.length > 0\n"], ["            setTurn((t) => {\n              if (t === 'window') return titleLine ? 'champions' : newsLine ? 'news' : 'window'\n              if (t === 'champions') return newsLine ? 'news' : 'window'\n              return 'window'\n", "            setTurn((t) => {\n              if (t === 'window')\n                return titleLine ? 'champions' : noticeLine ? 'notice' : newsLine ? 'news' : 'window'\n              if (t === 'champions') return noticeLine ? 'notice' : newsLine ? 'news' : 'window'\n              if (t === 'notice') return newsLine ? 'news' : 'window'\n              return 'window'\n"], ["            ? 'ce-window champions'\n            : showNews\n              ? 'ce-window news'\n              : closing\n                ? 'ce-window closing'\n                : 'ce-window open'\n        }\n", "            ? 'ce-window champions'\n            : showNotice\n              ? 'ce-window notice'\n              : showNews\n                ? 'ce-window news'\n                : closing\n                  ? 'ce-window closing'\n                  : 'ce-window open'\n        }\n"], ["        <span className=\"ce-wtag\">\n          {showTitle ? 'CHAMPIONS' : showNews ? 'LATEST' : closing ? 'LAST CALL' : 'OPEN NOW'}\n        </span>\n", "        <span className=\"ce-wtag\">\n          {showTitle\n            ? 'CHAMPIONS'\n            : showNotice\n              ? 'NOTICE'\n              : showNews\n                ? 'LATEST'\n                : closing\n                  ? 'LAST CALL'\n                  : 'OPEN NOW'}\n        </span>\n"], ["            ? titleLine\n            : showNews\n              ? newsLine\n              : closing\n                ? `TRANSFER WINDOW SHUTS IN ${away(left)} \\u00b7 LAST CHANCE TO BUY AND SELL`\n", "            ? titleLine\n            : showNotice\n              ? noticeLine\n              : showNews\n                ? newsLine\n                : closing\n                ? `TRANSFER WINDOW SHUTS IN ${away(left)} \\u00b7 LAST CHANCE TO BUY AND SELL`\n"], ["      className={\n        showTitle ? 'ce-window champions' : showNews ? 'ce-window news' : 'ce-window'\n      }\n", "      className={\n        showTitle\n          ? 'ce-window champions'\n          : showNotice\n            ? 'ce-window notice'\n            : showNews\n              ? 'ce-window news'\n              : 'ce-window'\n      }\n"], ["      <span className=\"ce-wtag\">\n        {showTitle ? 'CHAMPIONS' : showNews ? 'LATEST' : 'BREAKING'}\n      </span>\n", "      <span className=\"ce-wtag\">\n        {showTitle ? 'CHAMPIONS' : showNotice ? 'NOTICE' : showNews ? 'LATEST' : 'BREAKING'}\n      </span>\n"], ["          ? titleLine\n          : showNews\n            ? newsLine\n            : `TRANSFER WINDOW OPENS ${day.toUpperCase()} ${hh}:${mm} \\u00b7 ${away(soonest)} TO GO`,\n      )}\n", "          ? titleLine\n          : showNotice\n            ? noticeLine\n            : showNews\n              ? newsLine\n              : `TRANSFER WINDOW OPENS ${day.toUpperCase()} ${hh}:${mm} \\u00b7 ${away(soonest)} TO GO`,\n      )}\n"], ["\n/* a title, and the clubs going up: gold, and it says so */\n", "\n/* the game speaking for itself: a new rule, or an apology */\n.ce-window.notice { background: linear-gradient(90deg, #3B1D6B, #7B3FBF); }\n\n/* a title, and the clubs going up: gold, and it says so */\n"]], "const [turn, setTurn] = useState<'window' | 'champions' | 'notice' | 'news'>('window')"], ["app/guide/page.tsx", [["      'Eleven start, seven sit on the bench, and the rest are reserves, who stay at home.',\n      'Injured players cannot be picked.',\n", "      'Eleven start, seven sit on the bench, and the rest are reserves, who stay at home.',\n      'You pick any eleven you like. Only the goalkeeper is fixed: one in the side, and keep a fit one among your substitutes. Play three at the back or three up front if you want to.',\n      'The game reads the side you actually field, not the formation you chose: put one man up front and you attack like a side with one man up front.',\n      'Injured players cannot be picked.',\n"]], "'You pick any eleven you like. Only the goalkeeper is fixed: one in the side, and keep a fit one among your substitutes. Play three at the back or three up front if you want to.',"]];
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
