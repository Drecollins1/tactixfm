/**
 * install-tighter-card.js -- Tactix FM, chat 42
 *
 * WHY (Ola, the morning after promotion): the division should come first and
 * stand out, and the club card had too much air -- the next match was below
 * the fold. SILVER LEAGUE 1 now sits above the club name in gold capitals,
 * and every gap down to the fixture is trimmed so the next match is on screen
 * at a glance. Needs install-league-headline first.
 *
 *   app/dashboard/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/dashboard/page.tsx", [["                <span className=\"ce-names\">\n                  <h1 className=\"ce-clubname\">{club.name}</h1>\n", "                <span className=\"ce-names\">\n                  {/* The division first, and big (chat 42, Ola, the morning he\n                      woke up in Silver). It was grey small print under the club\n                      name; a manager who has just gone up should see where he\n                      is before anything else. */}\n                  <p className=\"ce-league\">{data?.league?.name ?? 'No league'}</p>\n                  <h1 className=\"ce-clubname\">{club.name}</h1>\n"], ["                  <h1 className=\"ce-clubname\">{club.name}</h1>\n                  {/* The division, said properly (chat 42, Ola, the morning he\n                      woke up in Silver): it sat in grey small print under the\n                      club name, and a manager who has just been promoted\n                      should see where he is. */}\n                  <p className=\"ce-league\">{data?.league?.name ?? 'No league'}</p>\n                  <p className=\"ce-sub\">{data?.manager.username}</p>\n", "                  <h1 className=\"ce-clubname\">{club.name}</h1>\n                  <p className=\"ce-sub\">{data?.manager.username}</p>\n"], [".ce-league {\n  margin: 0.1rem 0 0.15rem;\n  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;\n", ".ce-league {\n  margin: 0 0 0.1rem;\n  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;\n"], ["  font-weight: 700;\n  font-size: 1.15rem;\n  letter-spacing: 0.01em;\n  color: var(--lamp);\n", "  font-weight: 700;\n  font-size: 0.82rem;\n  letter-spacing: 0.14em;\n  text-transform: uppercase;\n  color: var(--lamp);\n"], ["  color: var(--lamp);\n}\n\n.ce-tier {\n", "  color: var(--lamp);\n}\n\n/*\n  A TIGHTER CARD (chat 42, Ola: \"it has too much space, maybe Next match can\n  show at a single glance\"). Every gap above the fixture trimmed, so the next\n  match is on screen without scrolling.\n*/\n.ce-top { padding: 0.8rem 0.85rem; }\n.ce-who { margin-bottom: 0.7rem; }\n.ce-clubname { line-height: 1; margin: 0; }\n.ce-sub { margin: 0.15rem 0 0; }\n.ce-money { padding: 0.55rem 0.7rem; }\n.ce-boxes { gap: 0.4rem; margin-bottom: 0.45rem; }\n.ce-box { padding: 0.6rem 0.3rem; }\n.ce-strip { padding: 0.55rem 0.4rem; }\n.ce-setup { margin-bottom: 1rem; }\n.ce-h2 { margin-top: 1.1rem; }\n\n.ce-tier {\n"]], "A TIGHTER CARD (chat 42"]];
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
