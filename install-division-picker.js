/**
 * install-division-picker.js -- Tactix FM, chat 42
 *
 * WHY (a Bronze manager, via Ola): "I want to dey see other divisions oo. Am
 * very sure there should be something attractive in other divisions." Nothing
 * showed a manager what he was climbing towards. The Table page now has a
 * dropdown of every division, and above each table a line saying what that
 * division pays: the title, second, third, and what a win and a draw are
 * worth there -- the same scale the game actually pays by.
 *
 *   app/table/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/table/page.tsx", [["\n  const load = useCallback(async (leagueId: string) => {\n", "\n  /**\n   * LOOK AT ANY DIVISION (chat 42, from a Bronze manager: \"I want to dey see\n   * other divisions oo. Am very sure there should be something attractive in\n   * other divisions\").\n   *\n   * He is right that nothing showed a manager what he is climbing towards.\n   * Every league can now be opened from a dropdown, and above each table is\n   * what that division pays: the title, second, third, and what a win is worth\n   * there. The numbers come from the same scale the game pays by.\n   */\n  const [leagues, setLeagues] = useState<{ id: string; name: string; tier: string }[]>([])\n  const [showing, setShowing] = useState<string | null>(null)\n\n  useEffect(() => {\n    if (authLoading || !signedIn) return\n    let gone = false\n    supabase\n      .from('leagues')\n      .select('id, name, tier')\n      .then(({ data }) => {\n        if (gone || !data) return\n        const order = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Elite']\n        setLeagues(\n          [...data].sort(\n            (a, b) =>\n              order.indexOf(String(a.tier)) - order.indexOf(String(b.tier)) ||\n              String(a.name).localeCompare(String(b.name)),\n          ) as { id: string; name: string; tier: string }[],\n        )\n      })\n    return () => {\n      gone = true\n    }\n  }, [authLoading, signedIn])\n\n  const load = useCallback(async (leagueId: string) => {\n"], ["    }\n    load(league.id)\n  }, [authLoading, signedIn, league, load])\n\n", "    }\n    load(showing ?? league.id)\n  }, [authLoading, signedIn, league, showing, load])\n\n"], ["\n  const tier = league?.tier ?? ''\n  const canGoUp = tier !== 'Elite'\n", "\n  const shown = leagues.find((l) => l.id === (showing ?? league?.id)) ?? league\n  const tier = shown?.tier ?? ''\n  const canGoUp = tier !== 'Elite'\n"], ["  const anyPlayed = rows.some((r) => r.played > 0)\n\n", "  const anyPlayed = rows.some((r) => r.played > 0)\n\n  /** What a division is worth: the same scale the game pays by (chat 42). */\n  const SCALE: Record<string, number> = {\n    Bronze: 1, Silver: 2.5, Gold: 5.5, Platinum: 11.25, Elite: 22.5,\n  }\n  const scale = SCALE[tier] ?? 1\n  const prize = [40000, 25000, 15000].map((p) => Math.round(p * scale))\n  const fmt = (n: number) => n.toLocaleString('en-GB')\n\n"], ["\n            <h1 className=\"ce-title\">{league.name}</h1>\n            <p className=\"ce-lede\">\n", "\n            <h1 className=\"ce-title\">{shown?.name ?? league.name}</h1>\n\n            {leagues.length > 1 && (\n              <p className=\"ce-pick\">\n                <label htmlFor=\"division\">Division</label>\n                <select\n                  id=\"division\"\n                  value={showing ?? league.id}\n                  onChange={(e) => setShowing(e.target.value)}\n                >\n                  {leagues.map((l) => (\n                    <option key={l.id} value={l.id}>\n                      {l.name}\n                      {l.id === league.id ? ' (yours)' : ''}\n                    </option>\n                  ))}\n                </select>\n              </p>\n            )}\n\n            <p className=\"ce-worth\">\n              <b>{tier || 'This division'}</b> pays {fmt(prize[0])} to the champions,{' '}\n              {fmt(prize[1])} for second and {fmt(prize[2])} for third. A win is worth{' '}\n              {fmt(Math.round(3000 * scale))} coins, a draw {fmt(Math.round(1000 * scale))}.\n            </p>\n\n            <p className=\"ce-lede\">\n"], [".ce-tag { border-radius: 999px; padding: 0.1rem 0.5rem; }\n\n.ce-table th {\n  font-size: 0.72rem;\n", ".ce-tag { border-radius: 999px; padding: 0.1rem 0.5rem; }\n\n/* the division picker, and what that division is worth (chat 42) */\n.ce-pick {\n  display: flex;\n  align-items: center;\n  gap: 0.6rem;\n  margin: 0 0 0.75rem;\n  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;\n  font-size: 0.85rem;\n  color: var(--muted);\n}\n\n.ce-pick select {\n  flex: 1;\n  min-width: 0;\n  background: var(--raised);\n  color: var(--cream);\n  border: 1px solid var(--rule);\n  border-radius: 999px;\n  padding: 0.4rem 0.7rem;\n  font-family: inherit;\n  font-size: 0.9rem;\n  font-weight: 600;\n}\n\n.ce-worth {\n  margin: 0 0 0.9rem;\n  padding: 0.6rem 0.75rem;\n  background: linear-gradient(90deg, #3A2B1233, var(--raised));\n  border: 1px solid #E9A13B33;\n  border-radius: 12px;\n  font-size: 0.88rem;\n  line-height: 1.5;\n  color: var(--cream);\n}\n\n.ce-worth b { color: var(--lamp); }\n\n.ce-table th {\n  font-size: 0.72rem;\n"]], "LOOK AT ANY DIVISION (chat 42"]];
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
