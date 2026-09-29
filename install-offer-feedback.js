/**
 * install-offer-feedback.js -- Tactix FM, chat 42
 *
 * WHY (Ola): "I asked for more but the page remains like this, so I am not
 * sure if it went through." It had gone through -- the page simply showed the
 * same three buttons afterwards, because it did not look at what the offer had
 * become. An answered offer now says what was asked and whose move it is, the
 * buttons go, and every action says plainly what happened.
 * Needs install-haggling first.
 *
 *   app/offers/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/offers/page.tsx", [["      setCounter('')\n      await load()\n", "      setCounter('')\n      // say what happened, rather than leaving the same buttons on screen\n      const r = (body.result ?? {}) as { status?: string; fee?: number }\n      setNotice(\n        r.status === 'accepted'\n          ? `Done${r.fee ? ` at ${fmt(Number(r.fee))}` : ''}.`\n          : r.status === 'rejected'\n            ? 'They said no.'\n            : r.status === 'countered'\n              ? 'Sent. It is with them now.'\n              : r.status === 'withdrawn'\n                ? 'Withdrawn.'\n                : 'Sent.',\n      )\n      await load()\n"], ["                    </p>\n                    <p className=\"ce-when\">{hoursLeft(o.expires_at)}</p>\n                    {countering === o.id ? (\n                      <div className=\"ce-form\">\n", "                    </p>\n                    <p className=\"ce-when\">\n                      {o.status === 'countered'\n                        ? `You asked for ${fmt(Number(o.counter_fee))} \u00b7 waiting for them`\n                        : hoursLeft(o.expires_at)}\n                    </p>\n                    {/* An offer already answered is theirs to move, not his\n                        (chat 42, Ola: \"I asked for more but the page remains\n                        like this, so I am not sure if it went through\"). */}\n                    {o.status === 'countered' ? null : countering === o.id ? (\n                      <div className=\"ce-form\">\n"]], "An offer already answered is theirs to move"]];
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
