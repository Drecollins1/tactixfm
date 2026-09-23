/**
 * install-stay-signed-in.js -- Tactix FM, chat 42
 *
 * WHY (Dare: "I have to sign in every time I come online"): the phone kept
 * him signed in all along, but tactixfm.com opened on the front door, which
 * showed "Sign in" to everyone. Now the front door and the login page send a
 * manager who is already signed in straight to his club.
 *
 *   components/SignedInRedirect.tsx   new
 *   app/page.tsx, app/login/page.tsx  use it
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/page.tsx", [["import ConfirmBanner from './ConfirmBanner'\n", "import ConfirmBanner from './ConfirmBanner'\nimport SignedInRedirect from '../components/SignedInRedirect'\n"], ["        <ConfirmBanner />\n", "        <ConfirmBanner />\n\n        {/* already signed in on this phone: straight to the club (chat 42) */}\n        <SignedInRedirect />\n"]]], ["app/login/page.tsx", [["import { supabase } from '../../lib/supabase'\n", "import { supabase } from '../../lib/supabase'\nimport SignedInRedirect from '../../components/SignedInRedirect'\n"], ["      <style>{css}</style>\n\n      <div className=\"ce-frame\">\n        <p className=\"ce-mark\">Tactix FM</p>\n\n        <h1 className=\"ce-title\">Back to work.</h1>", "      <style>{css}</style>\n      {/* already signed in on this phone: no need to sign in again (chat 42) */}\n      <SignedInRedirect />\n\n      <div className=\"ce-frame\">\n        <p className=\"ce-mark\">Tactix FM</p>\n\n        <h1 className=\"ce-title\">Back to work.</h1>"]]]];
const COMP = "'use client'\n\n/**\n * Tactix FM \u2014 already signed in? Straight to your club.  (chat 42)\n *\n * Dare: \"I have to sign in every time I come online.\" He didn't: the phone\n * had remembered him all along. But tactixfm.com opens on the front door,\n * which showed \"Sign in\" to everyone, so he signed in again every visit.\n *\n * Put on the front door and the login page. If this phone already has a\n * session, it goes to /dashboard (which sends a half-set-up manager on to\n * /setup or /squad/select as before). No session, nothing happens.\n */\n\nimport { useEffect } from 'react'\nimport { useRouter } from 'next/navigation'\nimport { supabase } from '../lib/supabase'\n\nexport default function SignedInRedirect() {\n  const router = useRouter()\n  useEffect(() => {\n    let gone = false\n    supabase.auth.getSession().then(({ data }) => {\n      if (!gone && data.session) router.replace('/dashboard')\n    })\n    return () => {\n      gone = true\n    }\n  }, [router])\n  return null\n}\n", CPATH = "components/SignedInRedirect.tsx";
const read = {};
for (const [p] of PLAN) {
  if (!fs.existsSync(p)) { console.log("STOPPED. " + p + " not found. Nothing was changed."); process.exit(1); }
  const raw = fs.readFileSync(p, "utf8"); read[p] = { crlf: raw.includes("\r\n"), t: raw.replace(/\r\n/g, "\n") };
}
const compDone = fs.existsSync(CPATH) && fs.readFileSync(CPATH, "utf8").replace(/\r\n/g, "\n") === COMP;
const filesDone = PLAN.every(([p, rs]) => rs.every(([, n]) => read[p].t.includes(n)));
if (compDone && filesDone) { console.log("Already installed. Nothing was changed."); process.exit(0); }
if (fs.existsSync(CPATH) && !compDone) { console.log("STOPPED. " + CPATH + " exists and is different. Nothing was changed."); process.exit(1); }
const out = {};
for (const [p, rs] of PLAN) {
  let t = read[p].t;
  for (const [o] of rs) if (t.split(o).length !== 2) { console.log("STOPPED. " + p + " is not the expected version. Nothing was changed."); process.exit(1); }
  for (const [o, n] of rs) t = t.replace(o, () => n);
  out[p] = read[p].crlf ? t.replace(/\n/g, "\r\n") : t;
}
fs.mkdirSync("components", { recursive: true });
fs.writeFileSync(CPATH, COMP); console.log("created  " + CPATH);
for (const [p] of PLAN) { fs.writeFileSync(p, out[p]); console.log("updated  " + p); }
console.log("DONE.");
