/**
 * install-last-seen.js -- Tactix FM, chat 42
 *
 * WHY (Ola: "can I check how many times managers have logged in this week?"):
 * Supabase keeps only the last SIGN-IN, and a phone keeps a manager signed in
 * for weeks -- Ola's own row read 15 September on a day he had played all
 * morning. Every page passes through /api/me, so that is where the clock is
 * stamped: managers.last_seen_at, at most once every five minutes, and never
 * in the way of the answer.
 *
 * Needs the column first:
 *   alter table public.managers add column if not exists last_seen_at timestamptz;
 *
 *   app/api/me/route.ts
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/api/me/route.ts", [["    let { data: manager, error: managerErr } = await supabaseAdmin\n      .from('managers')\n      .select('id, username, email, coins, cash_balance')\n      .eq('id', managerId)\n      .maybeSingle()", "    let { data: manager, error: managerErr } = await supabaseAdmin\n      .from('managers')\n      .select('id, username, email, coins, cash_balance, last_seen_at')\n      .eq('id', managerId)\n      .maybeSingle()"], ["      const { data: fresh } = await supabaseAdmin\n        .from('managers')\n        .select('id, username, email, coins, cash_balance')\n        .eq('id', managerId)\n        .maybeSingle()", "      const { data: fresh } = await supabaseAdmin\n        .from('managers')\n        .select('id, username, email, coins, cash_balance, last_seen_at')\n        .eq('id', managerId)\n        .maybeSingle()"], ["    const { data: club, error: clubErr } = await supabaseAdmin\n      .from('clubs')", "    /**\n     * LAST SEEN (chat 42).\n     *\n     * Ola asked how often his managers play. Supabase records only the last\n     * SIGN-IN, and since a phone keeps a manager signed in for weeks, his own\n     * row said 15 September on a day he had played all morning. Counting\n     * pauses was no better: it misses anyone who does not pause.\n     *\n     * Every page passes through here, so here is where the clock is stamped.\n     * At most once every five minutes per manager, so a page that polls costs\n     * nothing extra, and never in the way of the answer.\n     */\n    const seenAt = manager.last_seen_at ? new Date(manager.last_seen_at).getTime() : 0\n    if (Date.now() - seenAt > 5 * 60 * 1000) {\n      void supabaseAdmin\n        .from('managers')\n        .update({ last_seen_at: new Date().toISOString() })\n        .eq('id', managerId)\n        .then(() => undefined)\n    }\n\n    const { data: club, error: clubErr } = await supabaseAdmin\n      .from('clubs')"]], "LAST SEEN (chat 42)"]];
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
