/**
 * install-window-clock.js -- Tactix FM, chat 42
 *
 * WHY (Ola): a countdown at the top of the club page. Open: how long is left.
 * Closed: when it next opens and how far away -- he asked for nothing when
 * shut, then chose this, because a manager who cannot see a window coming has
 * no reason to come back for it.
 *
 * Worked out in the browser (WAT is UTC+1 all year, no daylight saving), so it
 * costs no server call. It must match transfer_window_open() in the database:
 * Sunday from 09:15, all Monday and Tuesday, and Thursday 18:00 to 22:00.
 * If one changes, change both.
 *
 *   app/dashboard/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/dashboard/page.tsx", [["          <>\n            {/* The rules, written down once (chat 42). Moved above the club\n", "          <>\n            <TransferWindow />\n\n            {/* The rules, written down once (chat 42). Moved above the club\n"], ["    </main>\n  )\n", "    </main>\n  )\n}\n\n/**\n * THE WINDOW, AT THE TOP OF THE CLUB PAGE (chat 42, Ola).\n *\n * Open: how long is left, so a manager knows whether to hurry. Closed: when it\n * next opens, and how long away -- he asked for nothing at all when shut, then\n * chose this instead, because a manager who cannot see a window coming has no\n * reason to come back for it.\n *\n * Worked out here rather than asked of the server: WAT is UTC+1 all year, with\n * no daylight saving, so the browser can do it exactly and for nothing. It\n * must match transfer_window_open() in the database -- if one changes, change\n * both.\n *\n *   Sunday from 09:15, all Monday, all Tuesday\n *   Thursday 18:00 to 22:00\n */\nconst WINDOWS: [number, number][] = [\n  [0 * 1440 + 555, 3 * 1440], // Sun 09:15 -> Wed 00:00\n  [4 * 1440 + 1080, 4 * 1440 + 1320], // Thu 18:00 -> 22:00\n]\nconst WEEK = 7 * 1440\n\nfunction lagosWeekMinute(at = Date.now()): number {\n  const l = new Date(at + 60 * 60 * 1000) // WAT = UTC+1\n  return l.getUTCDay() * 1440 + l.getUTCHours() * 60 + l.getUTCMinutes()\n}\n\nconst DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']\n\nfunction away(minutes: number): string {\n  if (minutes < 60) return `${Math.max(1, minutes)}m`\n  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`\n  return `${Math.floor(minutes / 1440)}d ${Math.floor((minutes % 1440) / 60)}h`\n}\n\nfunction TransferWindow() {\n  const [now, setNow] = useState(() => Date.now())\n\n  useEffect(() => {\n    const tick = setInterval(() => setNow(Date.now()), 30_000)\n    return () => clearInterval(tick)\n  }, [])\n\n  const minute = lagosWeekMinute(now)\n  const open = WINDOWS.find(([from, to]) => minute >= from && minute < to)\n\n  if (open) {\n    return (\n      <p className=\"ce-window open\">\n        Transfer window &middot; <b>{away(open[1] - minute)}</b> left\n      </p>\n    )\n  }\n\n  let soonest = WEEK\n  let opensAt = WINDOWS[0][0]\n  for (const [from] of WINDOWS) {\n    const wait = (from - minute + WEEK) % WEEK\n    if (wait < soonest) {\n      soonest = wait\n      opensAt = from\n    }\n  }\n  const day = DAYS[Math.floor(opensAt / 1440)]\n  const hh = String(Math.floor((opensAt % 1440) / 60)).padStart(2, '0')\n  const mm = String(opensAt % 60).padStart(2, '0')\n\n  return (\n    <p className=\"ce-window\">\n      Transfer window opens {day} {hh}:{mm} &middot; <b>{away(soonest)}</b>\n    </p>\n  )\n"], ["\n.ce-guide { margin: 0 0 0.85rem; font-size: 0.9rem; }\n", "\n.ce-window {\n  margin: 0 0 0.6rem;\n  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;\n  font-weight: 600;\n  font-size: 0.82rem;\n  letter-spacing: 0.02em;\n  color: var(--muted);\n}\n\n.ce-window b { color: var(--cream); font-weight: 700; }\n\n.ce-window.open { color: var(--lamp); }\n.ce-window.open b { color: var(--lamp); }\n\n.ce-guide { margin: 0 0 0.85rem; font-size: 0.9rem; }\n"]], "THE WINDOW, AT THE TOP OF THE CLUB PAGE"]];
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
