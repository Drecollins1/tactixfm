/**
 * install-season-news.js -- Tactix FM, chat 42
 *
 * WHY (Ola, an hour before the first automatic rollover): nothing announced
 * who had won a division or who had gone up. The table simply emptied and the
 * new season began. Every human club's finish is now announced for three days
 * -- where they came, their points, and whether they went up or down -- and
 * shown in every division, so the managers left behind see it too.
 *
 * Read from season_results, which the rollover writes as it closes a season.
 * That table holds human clubs only, so an AI champion cannot yet be
 * announced.
 *
 *   app/api/dashboard/route.ts
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/api/dashboard/route.ts", [["    // ---- signings --------------------------------------------------------", "    /**\n     * THE SEASON JUST GONE (chat 42, Ola, an hour before the first rollover:\n     * \"is there an announcement who wins the league and promotes to silver?\").\n     *\n     * There was none. The table simply emptied on Sunday night and Monday\n     * began, so a manager who had just won his division was told nothing at\n     * all. Every human club's finish is now announced for three days: where\n     * they came, and whether they went up or down.\n     *\n     * Read from season_results, which the rollover writes as it closes the\n     * season. It holds a row per HUMAN club, so an AI champion cannot be\n     * announced -- worth fixing when a division is not mostly people.\n     *\n     * Deliberately not limited to the manager's own league: a manager who has\n     * gone up should see it, and so should the managers he left behind.\n     */\n    try {\n      const { data: closed } = await supabaseAdmin\n        .from('seasons')\n        .select('id, season_number, aged_at')\n        .eq('is_active', false)\n        .order('season_number', { ascending: false })\n        .limit(1)\n        .maybeSingle()\n\n      const agedAt = closed?.aged_at ? new Date(closed.aged_at as string).getTime() : 0\n      const threeDays = 3 * 24 * 60 * 60 * 1000\n\n      if (closed?.id && agedAt > 0 && Date.now() - agedAt < threeDays) {\n        const { data: finishes } = await supabaseAdmin\n          .from('season_results')\n          .select('club_id, club_name, league_name, position, points, outcome')\n          .eq('season_id', closed.id)\n          .order('position', { ascending: true })\n          .limit(6)\n\n        const place = (n: number) => {\n          const suffix = n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'\n          return `${n}${suffix}`\n        }\n\n        for (const r of finishes ?? []) {\n          const where = String(r.outcome ?? '')\n          const ending =\n            where === 'promoted' ? ' and go up' : where === 'relegated' ? ' and go down' : ''\n          items.push({\n            id: `season-${closed.season_number}-${r.club_id}`,\n            kind: 'notice',\n            at: closed.aged_at as string,\n            clubId: r.club_id as string,\n            mine: r.club_id === myClubId,\n            text:\n              Number(r.position) === 1\n                ? `${r.club_name} won ${r.league_name} with ${r.points} points${ending}.`\n                : `${r.club_name} finished ${place(Number(r.position))} in ${r.league_name} on ${r.points} points${ending}.`,\n          })\n        }\n      }\n    } catch {\n      // an announcement must never stop the club page loading\n    }\n\n    // ---- signings --------------------------------------------------------"]], "THE SEASON JUST GONE"]];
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
