/**
 * install-swap-anyone.js -- Tactix FM, chat 42
 *
 * WHY (Ola, and he is right): "allow me to swap as I deem fit... formation is
 * not your business, just do everything freely, if they lose, their luck."
 * Two men in the eleven could only trade places if they were of the same
 * line, so swapping a striker with a midfielder -- the move he wanted -- was
 * refused with "there is nothing to swap". Any two outfield men in the side
 * can now trade places. Only the keeper is fixed.
 *
 *   app/squad/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/squad/page.tsx", [["                          ? `Swap ${a.name} and ${b.name}?`\n                          : aIn && bIn && lineKeyOf(a.position) === lineKeyOf(b.position) && a.position !== 'GK'\n                            ? `Swap places: ${a.name} would play ${spotOf(b)} and ${b.name} ${spotOf(a)}.`\n", "                          ? `Swap ${a.name} and ${b.name}?`\n                          : aIn && bIn && a.position !== 'GK' && b.position !== 'GK'\n                            ? `Swap places: ${a.name} would play ${spotOf(b)} and ${b.name} ${spotOf(a)}.`\n"], ["                      <button onClick={clear}>Cancel</button>\n                      {aIn && bIn && lineKeyOf(a.position) === lineKeyOf(b.position) && a.position !== 'GK' ? (\n                        // two men of the same line trade places (chat 41)\n                        <button\n", "                      <button onClick={clear}>Cancel</button>\n                      {aIn && bIn && a.position !== 'GK' && b.position !== 'GK' ? (\n                        /* ANY TWO MEN IN THE SIDE CAN TRADE PLACES (chat 42,\n                           Ola: \"allow me to swap as I deem fit... formation is\n                           not your business, just do everything freely, if\n                           they lose, their luck\"). This used to allow it only\n                           within a line, so a striker and a midfielder --\n                           exactly the swap he wanted -- was refused with\n                           \"there is nothing to swap\". Only the keeper is\n                           fixed. */\n                        <button\n"]], "ANY TWO MEN IN THE SIDE CAN TRADE PLACES"]];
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
