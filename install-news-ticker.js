/**
 * install-news-ticker.js -- Tactix FM, chat 42
 *
 * WHY (Ola): "can we add Around the league to it? So we don't have to scroll
 * down to read the news." The pinned banner now carries the window message
 * and then the league's headlines, results, signings and retirements, and
 * crawls slower the more there is to say. The full list stays where it was
 * further down the page. Needs install-window-pinned first.
 *
 *   app/dashboard/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/dashboard/page.tsx", [["          <>\n            <TransferWindow />\n\n", "          <>\n            <TransferWindow news={news} />\n\n"], ["\nfunction TransferWindow() {\n  const [now, setNow] = useState(() => Date.now())\n", "\nfunction TransferWindow({ news }: { news: NewsItem[] }) {\n  const [now, setNow] = useState(() => Date.now())\n"], ["  // It scrolls, so it moves on a page where nothing else does.\n  if (open) {\n", "  // It scrolls, so it moves on a page where nothing else does.\n  // The league's news rides along with it (chat 42, Ola: \"can we add Around\n  // the league to it? So we don't have to scroll down to read the news\"). The\n  // longer the line, the slower it must crawl, or it would fly past.\n  const headlines = news.slice(0, 8).map((n) => n.text.toUpperCase())\n  const ticker = (lead: string) => {\n    const line = [lead, ...headlines].join('  \\u00b7  ')\n    const seconds = Math.max(16, Math.round(line.length / 7))\n    return (\n      <span className=\"ce-wtrack\">\n        <span className=\"ce-wtext\" style={{ animationDuration: `${seconds}s` }}>\n          {line} &nbsp;&nbsp;\n        </span>\n      </span>\n    )\n  }\n\n  if (open) {\n"], ["        <span className=\"ce-wtag\">OPEN NOW</span>\n        <span className=\"ce-wtrack\">\n          <span className=\"ce-wtext\">\n            TRANSFER WINDOW IS OPEN &nbsp;&middot;&nbsp; {away(open[1] - minute)} LEFT\n            &nbsp;&middot;&nbsp; BUY AND SELL BEFORE IT SHUTS &nbsp;&middot;&nbsp;&nbsp;\n          </span>\n        </span>\n      </div>\n", "        <span className=\"ce-wtag\">OPEN NOW</span>\n        {ticker(\n          `TRANSFER WINDOW IS OPEN \\u00b7 ${away(open[1] - minute)} LEFT \\u00b7 BUY AND SELL BEFORE IT SHUTS`,\n        )}\n      </div>\n"], ["      <span className=\"ce-wtag\">BREAKING</span>\n      <span className=\"ce-wtrack\">\n        <span className=\"ce-wtext\">\n          TRANSFER WINDOW OPENS {day.toUpperCase()} {hh}:{mm} &nbsp;&middot;&nbsp;{' '}\n          {away(soonest)} TO GO &nbsp;&middot;&nbsp;&nbsp;\n        </span>\n      </span>\n    </div>\n", "      <span className=\"ce-wtag\">BREAKING</span>\n      {ticker(\n        `TRANSFER WINDOW OPENS ${day.toUpperCase()} ${hh}:${mm} \\u00b7 ${away(soonest)} TO GO`,\n      )}\n    </div>\n"]], "The league's news rides along with it"]];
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
