/**
 * install-nav-icons.js -- Tactix FM, chat 42
 *
 * WHY (Ola, from a mock-up): the bottom menu was five words. Each tab now has
 * a small drawing above the word, and the tab you are on turns gold. Drawn in
 * code, so nothing extra is downloaded. Needs install-nav-room first.
 *
 *   components/Nav.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["components/Nav.tsx", [["const LINKS = [\n  { href: '/dashboard', label: 'Club' },\n  { href: '/squad', label: 'Squad' },\n  { href: '/fixtures', label: 'Fixtures' },\n  { href: '/table', label: 'Table' },\n  { href: '/market', label: 'Market' },\n]", "/**\n * A drawing above each word (chat 42, Ola, from a mock-up with icons). Line\n * art, drawn in the current colour, so the bar needs no image files and\n * nothing to download -- and a tab that is on simply turns gold.\n */\nconst LINKS = [\n  { href: '/dashboard', label: 'Club', icon: 'M12 3 4 6.5v5c0 4.4 3.2 8.2 8 9.5 4.8-1.3 8-5.1 8-9.5v-5L12 3Z' },\n  { href: '/squad', label: 'Squad', icon: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm0 2c-3.3 0-6 1.8-6 4v3h12v-3c0-2.2-2.7-4-6-4Zm8.5-2a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm.5 2c-.8 0-1.6.1-2.3.4 1.1.9 1.8 2.1 1.8 3.6v3h5v-3c0-2.2-2.4-4-4.5-4Z' },\n  { href: '/fixtures', label: 'Fixtures', icon: 'M7 3v2m10-2v2M4 8h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm3 7h3v3H8v-3Z' },\n  { href: '/table', label: 'Table', icon: 'M4 20V10h4v10H4Zm6 0V4h4v16h-4Zm6 0v-7h4v7h-4Z' },\n  { href: '/market', label: 'Market', icon: 'M4 5h2l2.2 9.2a2 2 0 0 0 2 1.5h6.9a2 2 0 0 0 1.9-1.4L21 8H7m2 12.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm8 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z' },\n]"], ["            {l.label}\n          </a>", "            <svg viewBox=\"0 0 24 24\" aria-hidden=\"true\" focusable=\"false\">\n              <path d={l.icon} />\n            </svg>\n            <span>{l.label}</span>\n          </a>"], ["  flex: 1;\n  padding: 1rem 0.5rem;\n  text-align: center;", "  flex: 1;\n  padding: 0.7rem 0.5rem 0.85rem;\n  text-align: center;\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  gap: 0.2rem;"], ["  font-size: 1rem;\n  color: #869A8D;", "  font-size: 0.85rem;\n  color: #869A8D;"], [".ce-nav a.on {\n  color: #EDE7D9;\n  border-top-color: #E9A13B;\n}", ".ce-nav a svg {\n  width: 1.35rem;\n  height: 1.35rem;\n  display: block;\n  fill: none;\n  stroke: currentColor;\n  stroke-width: 1.7;\n  stroke-linecap: round;\n  stroke-linejoin: round;\n}\n\n.ce-nav a.on {\n  color: #E9A13B;\n  border-top-color: #E9A13B;\n}"]], "A drawing above each word (chat 42"]];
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
