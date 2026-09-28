/**
 * install-counter-alerts.js -- Tactix FM, chat 42
 *
 * WHY (Ola): "when Dare counter bidded, I did not get any notification." The
 * alerts only covered bids FOR his players. A club asking MORE for one of
 * theirs needs answering just as much, and dies just as fast. The count on the
 * club page and the ticker now carry both.
 * Needs install-offer-alerts first.
 *
 *   app/api/dashboard/route.ts
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/api/dashboard/route.ts", [["        .select('id', { count: 'exact', head: true })\n        .eq('to_club_id', club.id)\n        .eq('status', 'pending')\n        .gt('expires_at', new Date().toISOString())\n", "        .select('id', { count: 'exact', head: true })\n        .or(`and(to_club_id.eq.${club.id},status.eq.pending),and(from_club_id.eq.${club.id},status.eq.countered)`)\n        .gt('expires_at', new Date().toISOString())\n"], ["    try {\n      const { data: bids } = await supabaseAdmin\n", "    try {\n      /**\n       * Both directions (chat 42, Ola: \"when Dare counter bidded, I did not\n       * get any notification\"). A bid FOR one of his men, and a club asking\n       * MORE for one of theirs, both need answering and both die in a day.\n       */\n      const { data: bids } = await supabaseAdmin\n"], ["        .from('offers')\n        .select('id, fee, player_id, from_club_id, created_at')\n        .eq('to_club_id', myClubId)\n        .eq('status', 'pending')\n        .gt('expires_at', new Date().toISOString())\n", "        .from('offers')\n        .select('id, fee, counter_fee, status, player_id, from_club_id, to_club_id, created_at')\n        .or(`and(to_club_id.eq.${myClubId},status.eq.pending),and(from_club_id.eq.${myClubId},status.eq.countered)`)\n        .gt('expires_at', new Date().toISOString())\n"], ["        const wantedIds = (bids ?? []).map((b) => b.player_id as string)\n        const fromIds = (bids ?? []).map((b) => b.from_club_id as string)\n\n", "        const wantedIds = (bids ?? []).map((b) => b.player_id as string)\n        const fromIds = (bids ?? []).flatMap((b) => [\n          b.from_club_id as string,\n          b.to_club_id as string,\n        ])\n\n"], ["        for (const b of bids ?? []) {\n          items.push({\n", "        for (const b of bids ?? []) {\n          const man = manName.get(b.player_id as string) ?? 'player'\n          const theirs = b.status === 'countered'\n          items.push({\n"], ["            mine: true,\n            text: `${clubName.get(b.from_club_id as string) ?? 'A club'} offer ${Number(\n              b.fee,\n            ).toLocaleString('en-GB')} for your ${manName.get(b.player_id as string) ?? 'player'}. Answer it within a day.`,\n          })\n", "            mine: true,\n            text: theirs\n              ? `${clubName.get(b.to_club_id as string) ?? 'A club'} want ${Number(\n                  b.counter_fee ?? b.fee,\n                ).toLocaleString('en-GB')} for ${man}. Pay it or let it go within a day.`\n              : `${clubName.get(b.from_club_id as string) ?? 'A club'} offer ${Number(\n                  b.fee,\n                ).toLocaleString('en-GB')} for your ${man}. Answer it within a day.`,\n          })\n"]], "Both directions (chat 42, Ola"]];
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
