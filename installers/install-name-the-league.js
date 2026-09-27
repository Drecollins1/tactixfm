/**
 * install-name-the-league.js -- Tactix FM, chat 42
 *
 * WHY (Ola): "why are you saying 'and go up'? why not say promote to Silver?"
 * The game knows the tier, so it should name it. Champions are now champions
 * OF a named division, and a promoted club goes up TO a named one.
 * Needs install-champions-tonight first.
 *
 *   app/api/dashboard/route.ts
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/api/dashboard/route.ts", [[" */\nasync function leagueNews(leagueId: string, myClubId: string): Promise<NewsItem[]> {\n", " */\n/** The division above, so an announcement can name it (chat 42, Ola). */\nconst TIER_LADDER = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Elite']\nconst tierAbove = (tier: string | null) => {\n  const at = TIER_LADDER.indexOf(String(tier ?? ''))\n  return at >= 0 && at < TIER_LADDER.length - 1 ? TIER_LADDER[at + 1] : null\n}\nconst tierBelow = (tier: string | null) => {\n  const at = TIER_LADDER.indexOf(String(tier ?? ''))\n  return at > 0 ? TIER_LADDER[at - 1] : null\n}\n\nasync function leagueNews(leagueId: string, myClubId: string): Promise<NewsItem[]> {\n"], ["          .from('season_results')\n          .select('club_id, club_name, league_name, position, points, outcome')\n          .eq('season_id', closed.id)\n", "          .from('season_results')\n          .select('club_id, club_name, league_name, position, points, outcome, tier')\n          .eq('season_id', closed.id)\n"], ["          const where = String(r.outcome ?? '')\n          const ending =\n", "          const where = String(r.outcome ?? '')\n          const up = tierAbove(String(r.tier ?? ''))\n          const down = tierBelow(String(r.tier ?? ''))\n          const ending =\n"], ["          const ending =\n            where === 'promoted' ? ' and go up' : where === 'relegated' ? ' and go down' : ''\n          items.push({\n", "          const ending =\n            where === 'promoted'\n              ? up\n                ? ` and go up to ${up}`\n                : ' and go up'\n              : where === 'relegated'\n                ? down\n                  ? ` and go down to ${down}`\n                  : ' and go down'\n                : ''\n          items.push({\n"], ["    if (decided) {\n      const champion = standings[0]\n", "    if (decided) {\n      const { data: thisLeague } = await supabaseAdmin\n        .from('leagues')\n        .select('name, tier')\n        .eq('id', leagueId)\n        .maybeSingle()\n      const leagueName = (thisLeague?.name as string) ?? null\n      const upTier = tierAbove((thisLeague?.tier as string) ?? null)\n      const champion = standings[0]\n"], ["          mine: champion.club_id === myClubId,\n          text: `${name} are champions with ${champion.points} points. The season closes tonight.`,\n        })\n", "          mine: champion.club_id === myClubId,\n          text: `${name} are champions of ${leagueName ?? 'the league'} with ${champion.points} points. The season closes tonight.`,\n        })\n"], ["          mine: row.club_id === myClubId,\n          text: `${up} finish ${i === 0 ? '2nd' : '3rd'} on ${row.points} points and go up if they are eligible.`,\n        })\n", "          mine: row.club_id === myClubId,\n          text: `${up} finish ${i === 0 ? '2nd' : '3rd'} on ${row.points} points${\n            upTier ? ` and go up to ${upTier}` : ''\n          } if they are eligible.`,\n        })\n"]], "The division above, so an announcement can name it"]];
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
