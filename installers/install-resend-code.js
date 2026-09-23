/**
 * install-resend-code.js -- Tactix FM, chat 42
 *
 * WHY: a manager never got his code and could not see how to ask for another.
 * "Send another" was plain text at the end of the spam note. It is now a
 * button of its own under Confirm, and the note says a code can take a few
 * minutes.
 *
 *   app/confirm/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/confirm/page.tsx", [["      </button>\n\n      <p className=\"ce-note\">\n        No code? Look in your spam folder \u2014 it comes from hello@tactixfm.com.{' '}\n", "      </button>\n\n      {/* A BUTTON, NOT A WORD IN A SENTENCE (chat 42). This was plain text at\n          the end of the spam note, so a manager who never got his code did not\n          see that he could ask for another one. */}\n      <button\n        className=\"ce-again\"\n        onClick={() => void resend()}\n        disabled={busy || !email}\n      >\n        {busy ? 'Working' : 'Send another code'}\n      </button>\n\n      <p className=\"ce-note\">\n        No code? Look in your spam folder \u2014 it comes from hello@tactixfm.com.{' '}\n"], ["      <p className=\"ce-note\">\n        No code? Look in your spam folder \u2014 it comes from hello@tactixfm.com.{' '}\n        <button className=\"ce-plain\" onClick={resend} disabled={busy || !email}>\n          Send another\n        </button>\n      </p>\n", "      <p className=\"ce-note\">\n        No code? Look in your spam folder \u2014 it comes from hello@tactixfm.com. A\n        code can take a few minutes to arrive.\n      </p>\n"], ["\n.ce-note {\n", "\n.ce-again {\n  width: 100%;\n  margin-top: 1rem;\n  background: transparent;\n  color: var(--cream);\n  border: 1px solid var(--rule);\n  border-radius: 2px;\n  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;\n  font-weight: 700;\n  font-size: 1.05rem;\n  padding: 0.85rem 1rem;\n  cursor: pointer;\n}\n\n.ce-again:disabled { opacity: 0.5; cursor: default; }\n.ce-again:focus-visible { outline: 2px solid var(--lamp); outline-offset: 3px; }\n\n.ce-note {\n"]], "{/* A BUTTON, NOT A WORD IN A SENTENCE (chat 42). This was plain text at"]];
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
