/**
 * install-no-blink.js -- Tactix FM, chat 42
 *
 * WHY (Dare): the sign-in page blinked. A session the phone still held but the
 * server no longer accepted bounced him between /login and /dashboard for
 * ever. The jump to the club now happens at most once in thirty seconds, so a
 * bad session leaves him on the sign-in page instead of in a loop.
 *
 *   components/SignedInRedirect.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["components/SignedInRedirect.tsx", [["export default function SignedInRedirect() {\n  const router = useRouter()\n  useEffect(() => {\n    let gone = false\n    supabase.auth.getSession().then(({ data }) => {\n      if (!gone && data.session) router.replace('/dashboard')\n    })\n    return () => {\n      gone = true\n    }\n  }, [router])\n  return null\n}", "/**\n * ONCE, NEVER IN A CIRCLE (chat 42, Dare: the sign-in page \"blinking\").\n *\n * A session that the phone still holds but the server no longer accepts sent\n * the manager round a loop: login sees a session and jumps to the club, the\n * club asks the server, is told the session is no good, and sends him back to\n * login, which sees the session again. On screen that is a flicker with no\n * way out.\n *\n * So the jump is allowed once. If we land back here within half a minute, the\n * session is not to be trusted: stay put and let him sign in.\n */\nconst KEY = 'ce-sent-to-club'\n\nexport default function SignedInRedirect() {\n  const router = useRouter()\n  useEffect(() => {\n    let gone = false\n\n    let bounced = false\n    try {\n      const last = Number(sessionStorage.getItem(KEY) ?? 0)\n      bounced = Number.isFinite(last) && Date.now() - last < 30_000\n    } catch {\n      // a browser that refuses storage simply never jumps\n      bounced = true\n    }\n    if (bounced) return\n\n    supabase.auth.getSession().then(({ data }) => {\n      if (gone || !data.session) return\n      try {\n        sessionStorage.setItem(KEY, String(Date.now()))\n      } catch {\n        return\n      }\n      router.replace('/dashboard')\n    })\n\n    return () => {\n      gone = true\n    }\n  }, [router])\n  return null\n}"]], "ONCE, NEVER IN A CIRCLE"]];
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
