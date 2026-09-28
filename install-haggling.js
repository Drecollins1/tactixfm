/**
 * install-haggling.js -- Tactix FM, chat 42
 *
 * WHY (Ola, mid-negotiation with his brother): "when Dare counter offers,
 * there should be room for me to either increase or decrease the offer from
 * this page, then maybe after 2 bargains, only pay and withdraw would remain."
 *
 * A buyer can now come back with a new number when a club asks for more, and
 * either side can haggle three times; after that only Pay and Withdraw are
 * left. A computer club answers a raised bid at once. The 24-hour clock does
 * not reset, so a haggle cannot be used to keep an offer alive for ever.
 * Needs the rounds column and the new respond_offer in the database.
 *
 *   app/offers/page.tsx
 *   app/api/offers/route.ts
 *
 * Safe to run twice.
 */
const fs = require("fs");
const PLAN = [["app/offers/page.tsx", [["  counter_fee: number | null\n  status: string\n", "  counter_fee: number | null\n  rounds?: number\n  status: string\n"], ["                        </button>\n                        <button\n                          className=\"ce-pill\"\n                          disabled={busy}\n                          onClick={() => {\n                            setCountering(o.id)\n                            setCounter(String(Math.round(o.fee * 1.3)))\n                          }}\n                        >\n                          Ask for more\n                        </button>\n                        <button className=\"ce-pill\" disabled={busy} onClick={() => void act(o.id, 'reject')}>\n", "                        </button>\n                        {(o.rounds ?? 0) < 3 && (\n                          <button\n                            className=\"ce-pill\"\n                            disabled={busy}\n                            onClick={() => {\n                              setCountering(o.id)\n                              setCounter(String(Math.round(o.fee * 1.3)))\n                            }}\n                          >\n                            Ask for more\n                          </button>\n                        )}\n                        <button className=\"ce-pill\" disabled={busy} onClick={() => void act(o.id, 'reject')}>\n"], ["                      {hoursLeft(o.expires_at)}\n                    </p>\n", "                      {hoursLeft(o.expires_at)}\n                      {(o.rounds ?? 0) >= 3 ? ' \u00b7 no more haggling' : ''}\n                    </p>\n"], ["                    </p>\n                    <div className=\"ce-actions\">\n                      {o.status === 'countered' && (\n                        <button className=\"ce-go\" disabled={busy} onClick={() => void act(o.id, 'pay')}>\n                          Pay {fmt(Number(o.counter_fee))}\n                        </button>\n", "                    </p>\n                    {/* A BUYER CAN COME BACK (chat 42, Ola: \"there should be\n                        room for me to either increase or decrease the offer\n                        from this page, then maybe after 2 bargains, only pay\n                        and withdraw would remain\"). Three rounds each, then\n                        the haggling is over. */}\n                    {countering === o.id ? (\n                      <div className=\"ce-form\">\n                        <input\n                          inputMode=\"numeric\"\n                          value={counter}\n                          onChange={(e) => setCounter(e.target.value.replace(/[^0-9]/g, ''))}\n                        />\n                        <button\n                          className=\"ce-go\"\n                          disabled={busy}\n                          onClick={() => void act(o.id, 'raise', Number(counter))}\n                        >\n                          Offer it\n                        </button>\n"], ["                        </button>\n                      )}\n                      <button className=\"ce-pill\" disabled={busy} onClick={() => void act(o.id, 'withdraw')}>\n                        Withdraw\n                      </button>\n                    </div>\n                  </li>\n", "                        </button>\n                        <button className=\"ce-pill\" onClick={() => setCountering(null)}>\n                          Cancel\n                        </button>\n                      </div>\n                    ) : (\n                      <div className=\"ce-actions\">\n                        {o.status === 'countered' && (\n                          <button className=\"ce-go\" disabled={busy} onClick={() => void act(o.id, 'pay')}>\n                            Pay {fmt(Number(o.counter_fee))}\n                          </button>\n                        )}\n                        {o.status === 'countered' && (o.rounds ?? 0) < 3 && (\n                          <button\n                            className=\"ce-pill\"\n                            disabled={busy}\n                            onClick={() => {\n                              setCountering(o.id)\n                              setCounter(String(o.fee))\n                            }}\n                          >\n                            New offer\n                          </button>\n                        )}\n                        <button className=\"ce-pill\" disabled={busy} onClick={() => void act(o.id, 'withdraw')}>\n                          Withdraw\n                        </button>\n                      </div>\n                    )}\n                  </li>\n"]], "setCounter(String(Math.round(o.fee * 1.3)))"], ["app/api/offers/route.ts", [["        .from('offers')\n        .select('player_id, fee, status, counter_fee')\n        .eq('from_club_id', mine?.id ?? '')\n", "        .from('offers')\n        .select('player_id, fee, status, counter_fee, rounds')\n        .eq('from_club_id', mine?.id ?? '')\n"], ["      .from('offers')\n      .select('id, player_id, from_club_id, to_club_id, fee, counter_fee, status, message, expires_at, created_at')\n      .or(`from_club_id.eq.${mine.id},to_club_id.eq.${mine.id}`)\n", "      .from('offers')\n      .select('id, player_id, from_club_id, to_club_id, fee, counter_fee, rounds, status, message, expires_at, created_at')\n      .or(`from_club_id.eq.${mine.id},to_club_id.eq.${mine.id}`)\n"]], ".select('player_id, fee, status, counter_fee, rounds')"]];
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
