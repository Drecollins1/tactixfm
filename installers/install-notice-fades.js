/**
 * install-notice-fades.js -- Tactix FM, chat 42
 *
 * WHY (Ola, mid-match): "Play has already restarted" was on screen next to
 * "Drey Fc is making changes. Play resumes in 21s", and he had tapped nothing
 * -- not recently. A refused action's message was only cleared by the next
 * tap, so it outlived the moment it belonged to by half a match. It now
 * clears itself after eight seconds. Needs install-match-swap-thumb first.
 *
 *   app/match/[id]/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/match/[id]/page.tsx", [["  const [notice, setNotice] = useState<string | null>(null)", "  const [notice, setNotice] = useState<string | null>(null)\n\n  /**\n   * A MESSAGE BELONGS TO ITS MOMENT (chat 42, Ola, watching his club play his\n   * brother's): \"Play has already restarted\" sat on screen beside \"Play\n   * resumes in 21s\", and he was sure he had tapped nothing. He had -- minutes\n   * earlier. The message was only ever cleared by the NEXT tap, so a refusal\n   * from the 20th minute was still there at the 52nd, next to somebody else's\n   * pause. It now clears itself after eight seconds.\n   */\n  useEffect(() => {\n    if (!notice) return\n    const timer = setTimeout(() => setNotice(null), 8000)\n    return () => clearTimeout(timer)\n  }, [notice])"]], "A MESSAGE BELONGS TO ITS MOMENT"]];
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
