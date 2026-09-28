/**
 * install-own-line-green.js -- Tactix FM, chat 42
 *
 * WHY (Ola): the slots showed which were OUT of a man's line, in gold, but
 * nothing said where he is strong. His own line is now green, the slots
 * outside it gold, and his natural position carries a small "his own".
 * Needs install-tidy-slots first.
 *
 *   app/squad/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/squad/page.tsx", [["                                    simply gold. */}\n                                <b\n", "                                    simply gold. */}\n                                {/* Green is his own line, where he is at his\n                                    best; gold is outside it (chat 42, Ola:\n                                    \"put 'his own' or 'strong' or something in\n                                    players area of strength\"). */}\n                                <b\n"], ["                                  className={\n                                    lineKeyOf(slot) !== lineKeyOf(a.position) ? 'far' : undefined\n                                  }\n", "                                  className={\n                                    lineKeyOf(slot) !== lineKeyOf(a.position) ? 'far' : 'near'\n                                  }\n"], ["                                </b>\n                              </button>\n", "                                </b>\n                                {slot === a.position && <small>his own</small>}\n                              </button>\n"], [".ce-rolerow button b.far { color: var(--lamp); }\n.ce-rolerow button.on b.far { color: inherit; }\n", ".ce-rolerow button b.far { color: var(--lamp); }\n.ce-rolerow button b.near { color: #6FC79A; }\n.ce-rolerow button small { display: block; font-size: 0.6rem; color: var(--muted); }\n.ce-rolerow button.on b.near, .ce-rolerow button.on small { color: inherit; }\n.ce-rolerow button.on b.far { color: inherit; }\n"]], "Green is his own line, where he is at his"]];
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
