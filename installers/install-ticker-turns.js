/**
 * install-ticker-turns.js -- Tactix FM, chat 42
 *
 * WHY (Ola): "OPEN NOW remains and it talks about signings, transfers,
 * results". The tag stood still while everything scrolled past it. The ticker
 * now takes two turns: the window's line under OPEN NOW (or BREAKING, or LAST
 * CALL), then the league's news under LATEST, then round again. Each turn ends
 * when its own words have crossed, so the tag can never drift from the text.
 *
 *   app/dashboard/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/dashboard/page.tsx", [["  const [now, setNow] = useState(() => Date.now())\n\n  useEffect(() => {\n    const tick = setInterval(() => setNow(Date.now()), 30_000)\n", "  const [now, setNow] = useState(() => Date.now())\n\n  /**\n   * THE TAG KEEPS UP WITH THE WORDS (chat 42, Ola: \"open now remains and it\n   * talks about signings, transfers, results\").\n   *\n   * The tag stood still while everything scrolled past it, so OPEN NOW ended\n   * up beside somebody's signing. The ticker takes two turns instead: the\n   * window's own line under its own tag, then the league's news under LATEST,\n   * then round again. Each turn lasts exactly as long as its words take to\n   * cross, so the two can never drift apart.\n   */\n  const [turn, setTurn] = useState<'window' | 'news'>('window')\n\n  useEffect(() => {\n    const tick = setInterval(() => setNow(Date.now()), 30_000)\n"], ["    .map((n) => n.text.toUpperCase())\n  const ticker = (lead: string) => {\n    // Ola: bars, not dots -- and the news keeps the heading it had on the page\n    // below, which has gone now that it rides up here.\n    const line =\n      [lead, ...(headlines.length ? ['AROUND THE LEAGUE'] : [])].join('  \\u2502  ') +\n      // a colon after the heading, bars between the headlines themselves\n      (headlines.length ? ':  ' + headlines.join('  \\u2502  ') : '')\n    const seconds = Math.max(16, Math.round(line.length / 7))\n    return (\n", "    .map((n) => n.text.toUpperCase())\n  // Ola: bars between the headlines, a colon after the heading.\n  const newsLine = headlines.length\n    ? 'AROUND THE LEAGUE:  ' + headlines.join('  \\u2502  ')\n    : ''\n  const showNews = turn === 'news' && newsLine.length > 0\n\n  const ticker = (line: string) => {\n    const seconds = Math.max(12, Math.round(line.length / 7))\n    return (\n"], ["      <span className=\"ce-wtrack\">\n        <span className=\"ce-wtext\" style={{ animationDuration: `${seconds}s` }}>\n          {line} &nbsp;&nbsp;\n", "      <span className=\"ce-wtrack\">\n        <span\n          key={line}\n          className=\"ce-wtext\"\n          style={{ animationDuration: `${seconds}s` }}\n          onAnimationIteration={() => {\n            // hand over at the end of a pass, never in the middle of a word\n            if (newsLine) setTurn((t) => (t === 'window' ? 'news' : 'window'))\n          }}\n        >\n          {line} &nbsp;&nbsp;\n"], ["    return (\n      <div className={closing ? 'ce-window closing' : 'ce-window open'} role=\"status\">\n        <span className=\"ce-wtag\">{closing ? 'LAST CALL' : 'OPEN NOW'}</span>\n        {ticker(\n", "    return (\n      <div\n        className={\n          showNews ? 'ce-window news' : closing ? 'ce-window closing' : 'ce-window open'\n        }\n        role=\"status\"\n      >\n        <span className=\"ce-wtag\">\n          {showNews ? 'LATEST' : closing ? 'LAST CALL' : 'OPEN NOW'}\n        </span>\n        {ticker(\n"], ["        {ticker(\n          closing\n            ? `TRANSFER WINDOW SHUTS IN ${away(left)} \\u00b7 LAST CHANCE TO BUY AND SELL`\n            : `TRANSFER WINDOW IS OPEN \\u00b7 ${away(left)} LEFT \\u00b7 BUY AND SELL BEFORE IT SHUTS`,\n        )}\n", "        {ticker(\n          showNews\n            ? newsLine\n            : closing\n              ? `TRANSFER WINDOW SHUTS IN ${away(left)} \\u00b7 LAST CHANCE TO BUY AND SELL`\n              : `TRANSFER WINDOW IS OPEN \\u00b7 ${away(left)} LEFT \\u00b7 BUY AND SELL BEFORE IT SHUTS`,\n        )}\n"], ["  return (\n    <div className=\"ce-window\" role=\"status\">\n      <span className=\"ce-wtag\">BREAKING</span>\n      {ticker(\n", "  return (\n    <div className={showNews ? 'ce-window news' : 'ce-window'} role=\"status\">\n      <span className=\"ce-wtag\">{showNews ? 'LATEST' : 'BREAKING'}</span>\n      {ticker(\n"], ["      {ticker(\n        `TRANSFER WINDOW OPENS ${day.toUpperCase()} ${hh}:${mm} \\u00b7 ${away(soonest)} TO GO`,\n      )}\n", "      {ticker(\n        showNews\n          ? newsLine\n          : `TRANSFER WINDOW OPENS ${day.toUpperCase()} ${hh}:${mm} \\u00b7 ${away(soonest)} TO GO`,\n      )}\n"], ["\n/* the last half hour */\n", "\n/* the league's news takes its turn in the same bar */\n.ce-window.news { background: linear-gradient(90deg, #14251D, #1F3A2C); }\n\n/* the last half hour */\n"]], "THE TAG KEEPS UP WITH THE WORDS"]];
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
