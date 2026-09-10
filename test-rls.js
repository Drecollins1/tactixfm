// test-rls.js
// Pretends to be a browser: uses the PUBLIC key (the one every visitor has)
// and tries to read hidden tables and write to every table.
// Every attempt should be blocked.
//
// Run with:  node --env-file=.env.local test-rls.js

const { createClient } = require('@supabase/supabase-js');

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!url || !key) {
  console.log('STOP: could not read .env.local. Did you include --env-file=.env.local ?');
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false } });

const tables = [
  'clubs', 'league_clubs', 'leagues', 'managers',
  'matches', 'players', 'seasons', 'transfers',
];

(async () => {
  let problems = 0;

  console.log('--- 1. Hidden tables (should show 0 rows) ---');
  for (const t of ['managers', 'transfers']) {
    const { data, error } = await db.from(t).select('*').limit(5);
    if (error) {
      console.log(`${t}: blocked with error (${error.message})  OK`);
    } else if (data.length === 0) {
      console.log(`${t}: 0 rows  OK`);
    } else {
      console.log(`${t}: ${data.length} rows visible  PROBLEM`);
      problems++;
    }
  }

  console.log('');
  console.log('--- 2. Add a blank row to every table (should all be refused) ---');
  for (const t of tables) {
    const { error } = await db.from(t).insert({});
    if (error && error.code === '42501') {
      console.log(`${t}: refused  OK`);
    } else if (error) {
      console.log(`${t}: failed for a different reason (${error.code}: ${error.message})  CHECK`);
      problems++;
    } else {
      console.log(`${t}: ROW WAS ADDED  PROBLEM`);
      problems++;
    }
  }

  console.log('');
  console.log('--- 3. Change a club (should change 0 rows) ---');
  // Sets the name to the SAME value, so nothing is harmed even if it got through.
  const { data: upd, error: updErr } = await db
    .from('clubs')
    .update({ name: 'Kaduna Kings' })
    .eq('name', 'Kaduna Kings')
    .select('id');

  if (updErr) {
    console.log(`clubs: blocked with error (${updErr.message})  OK`);
  } else if (upd.length === 0) {
    console.log('clubs: 0 rows changed  OK');
  } else {
    console.log(`clubs: ${upd.length} row(s) changed  PROBLEM`);
    problems++;
  }

  console.log('');
  if (problems === 0) {
    console.log('RESULT: all writes blocked.');
  } else {
    console.log(`RESULT: ${problems} problem(s). Type this whole output back.`);
  }
})();
