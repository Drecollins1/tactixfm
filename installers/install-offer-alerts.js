/**
 * install-offer-alerts.js -- Tactix FM, chat 42
 *
 * WHY (Ola): "how will managers know that they have an offer?" An offer dies
 * unanswered after a day, so a manager who never opens the offers page would
 * lose every deal without knowing one had been made. Two places tell him now:
 * the Offers link on his club page carries a red count, and each bid for one
 * of his men rides in the ticker until he answers it.
 * Needs install-tell-them-offers first.
 *
 *   app/api/dashboard/route.ts   the count, and the bids as news
 *   app/dashboard/page.tsx       the count on the link
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/api/dashboard/route.ts", [["\n    return NextResponse.json({\n", "\n    /** how many bids are waiting for an answer (chat 42) */\n    let offersWaiting = 0\n    if (club?.id) {\n      const { count } = await supabaseAdmin\n        .from('offers')\n        .select('id', { count: 'exact', head: true })\n        .eq('to_club_id', club.id)\n        .eq('status', 'pending')\n        .gt('expires_at', new Date().toISOString())\n      offersWaiting = count ?? 0\n    }\n\n    return NextResponse.json({\n"], ["      ok: true,\n      stadium,\n", "      ok: true,\n      offersWaiting,\n      stadium,\n"], ["     */\n    /** Club-to-club offers, from 28 September (chat 42). */\n", "     */\n    /**\n     * SOMEBODY WANTS ONE OF YOUR MEN (chat 42, Ola: \"how will managers know\n     * that they have an offer?\").\n     *\n     * An offer dies unanswered after 24 hours, so a manager who never opens\n     * the offers page would lose every deal without knowing one had been\n     * made. Each bid for one of his players is news until he answers it.\n     */\n    try {\n      const { data: bids } = await supabaseAdmin\n        .from('offers')\n        .select('id, fee, player_id, from_club_id, created_at')\n        .eq('to_club_id', myClubId)\n        .eq('status', 'pending')\n        .gt('expires_at', new Date().toISOString())\n        .order('created_at', { ascending: false })\n        .limit(5)\n\n      if ((bids ?? []).length > 0) {\n        const wantedIds = (bids ?? []).map((b) => b.player_id as string)\n        const fromIds = (bids ?? []).map((b) => b.from_club_id as string)\n\n        const { data: wanted } = await supabaseAdmin\n          .from('players')\n          .select('id, name')\n          .in('id', wantedIds)\n        const { data: bidders } = await supabaseAdmin\n          .from('clubs')\n          .select('id, name')\n          .in('id', fromIds)\n\n        const manName = new Map((wanted ?? []).map((p) => [p.id as string, p.name as string]))\n        const clubName = new Map((bidders ?? []).map((c) => [c.id as string, c.name as string]))\n\n        for (const b of bids ?? []) {\n          items.push({\n            id: `notice-offer-${b.id}`,\n            kind: 'notice',\n            at: (b.created_at as string) ?? new Date().toISOString(),\n            clubId: myClubId,\n            mine: true,\n            text: `${clubName.get(b.from_club_id as string) ?? 'A club'} offer ${Number(\n              b.fee,\n            ).toLocaleString('en-GB')} for your ${manName.get(b.player_id as string) ?? 'player'}. Answer it within a day.`,\n          })\n        }\n      }\n    } catch {\n      // an offer notice must never stop the club page loading\n    }\n\n    /** Club-to-club offers, from 28 September (chat 42). */\n"]], "/** how many bids are waiting for an answer (chat 42) */"], ["app/dashboard/page.tsx", [["    news: NewsItem[]\n    nextMatch: Fixture | null\n", "    news: NewsItem[]\n    offersWaiting?: number\n    nextMatch: Fixture | null\n"], ["              {/* offers made and received (chat 42) */}\n              <a className=\"ce-offers\" href=\"/offers\">\n                Offers &rarr;\n              </a>\n", "              {/* offers made and received (chat 42) */}\n              {/* a count, so a manager knows before he taps (chat 42) */}\n              <a\n                className={data?.offersWaiting ? 'ce-offers waiting' : 'ce-offers'}\n                href=\"/offers\"\n              >\n                Offers{data?.offersWaiting ? ` (${data.offersWaiting})` : ''} &rarr;\n              </a>\n"], [".ce-guide { display: flex; gap: 1rem; }\n.ce-guide a { color: var(--lamp); text-decoration: none; font-weight: 500; }\n", ".ce-guide { display: flex; gap: 1rem; }\n.ce-guide a.waiting {\n  background: #7A1F14;\n  color: #FFFFFF;\n  border-radius: 999px;\n  padding: 0.1rem 0.6rem;\n  font-weight: 700;\n}\n.ce-guide a { color: var(--lamp); text-decoration: none; font-weight: 500; }\n"]], "{/* a count, so a manager knows before he taps (chat 42) */}"]];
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
