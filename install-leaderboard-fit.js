/**
 * install-leaderboard-fit.js -- Tactix FM, chat 42
 *
 * WHY (Ola's screenshot): on the Leaderboard the player names ran off the
 * left and the Goals column off the right. Its headings are wider than the
 * league table's -- Apps, Goals, Per game -- so it now has its own column
 * widths. Needs the earlier table installers first.
 *
 *   app/table/page.tsx
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/table/page.tsx", [["                ) : (\n                  <table className=\"ce-table\">\n                    <thead>\n", "                ) : (\n                  <table className=\"ce-table board\">\n                    <thead>\n"], ["            ) : boardTab === 'season' ? (\n              <table className=\"ce-table\">\n                <thead>\n", "            ) : boardTab === 'season' ? (\n              <table className=\"ce-table board\">\n                <thead>\n"], ["            ) : (\n              <table className=\"ce-table\">\n                <thead>\n", "            ) : (\n              <table className=\"ce-table board\">\n                <thead>\n"], ["\n/* your club keeps the gold name and the warm row; the left edge belongs to\n", "\n/* The leaderboard has wider headings than the league table -- Apps, Goals,\n   Per game -- and the fixed narrow columns cut them off at both edges\n   (chat 42, Ola's screenshot). Its own widths, and the tag under the name. */\n.ce-table.board .num { width: 2.9rem; }\n.ce-table.board .pts { width: 3.6rem; font-size: 1rem; }\n.ce-table.board th { font-size: 0.68rem; }\n.ce-table.board td { font-size: 0.92rem; }\n.ce-table.board .club { flex-wrap: wrap; gap: 0.3rem 0.4rem; }\n\n/* your club keeps the gold name and the warm row; the left edge belongs to\n"]], ".ce-table.board .num"]];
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
