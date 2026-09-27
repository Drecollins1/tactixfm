/**
 * install-champions-tonight.js -- Tactix FM, chat 42
 *
 * WHY (Ola, on the night of the first full season): the league is decided when
 * the last match ends at about 21:00, but the rollover does not run until
 * 22:00. For that hour the title was won and nothing said so. If no match is
 * left to play, the ticker now names the champions and the clubs going up,
 * read from the league table -- season_results does not exist until the
 * rollover writes it. Needs install-season-news first.
 *
 *   app/api/dashboard/route.ts
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/api/dashboard/route.ts", [["    const leader = standings[0]", "    /**\n     * CHAMPIONS BEFORE THE ROLLOVER (chat 42, Ola, two hours before the last\n     * whistle of the first full season: \"I want the announcement before the\n     * rollover\").\n     *\n     * The season is decided when the last match ends, but the rollover does\n     * not run until 22:00, so for an hour the league is won and nothing says\n     * so. If no match is left to play, we say it now: who are champions, and\n     * which clubs go up when the season closes tonight.\n     *\n     * The league table is the truth here, not season_results -- that is not\n     * written until the rollover.\n     */\n    const { count: leftToPlay } = await supabaseAdmin\n      .from('matches')\n      .select('id', { count: 'exact', head: true })\n      .eq('league_id', leagueId)\n      .neq('status', 'completed')\n\n    const decided = (leftToPlay ?? 0) === 0 && standings.length > 0\n\n    if (decided) {\n      const champion = standings[0]\n      const name = nameOf.get(champion.club_id as string)\n      if (name) {\n        items.push({\n          id: `champions-${champion.club_id}`,\n          kind: 'notice',\n          at: new Date().toISOString(),\n          clubId: champion.club_id as string,\n          mine: champion.club_id === myClubId,\n          text: `${name} are champions with ${champion.points} points. The season closes tonight.`,\n        })\n      }\n\n      for (const [i, row] of standings.slice(1, 3).entries()) {\n        const up = nameOf.get(row.club_id as string)\n        if (!up) continue\n        items.push({\n          id: `up-${row.club_id}`,\n          kind: 'notice',\n          at: new Date().toISOString(),\n          clubId: row.club_id as string,\n          mine: row.club_id === myClubId,\n          text: `${up} finish ${i === 0 ? '2nd' : '3rd'} on ${row.points} points and go up if they are eligible.`,\n        })\n      }\n    }\n\n    const leader = standings[0]"]], "CHAMPIONS BEFORE THE ROLLOVER"]];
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
