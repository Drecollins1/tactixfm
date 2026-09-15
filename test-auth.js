// test-auth.js
// Knocks on every API route WITHOUT being logged in and WITHOUT the secret.
// Every route (except signup and the front door) should refuse.
//
// The dev server must be running (npm run dev in the other window).
// Run with:  node test-auth.js

const BASE = 'http://localhost:3000';

const checks = [
  ['GET',  '/api/me'],
  ['GET',  '/api/dashboard'],
  ['GET',  '/api/fixtures'],
  ['GET',  '/api/squad'],
  ['POST', '/api/squad'],
  ['GET',  '/api/squad-pool'],
  ['POST', '/api/squad-pool'],
  ['POST', '/api/squad-select'],
  ['POST', '/api/club-setup'],
  ['POST', '/api/play'],
  ['POST', '/api/simulate-due'],
  ['POST', '/api/simulate-due', 'Bearer wrong-secret'],
  ['POST', '/api/create-league'],

  // added in chat 40: everything built since this script was written
  ['GET',  '/api/market'],
  ['POST', '/api/market'],
  ['GET',  '/api/match'],
  ['POST', '/api/match'],
  ['POST', '/api/stadium'],
  ['POST', '/api/stadium', 'Bearer not-a-real-token'],
  ['GET',  '/api/rollover'],
  ['GET',  '/api/rollover', 'Bearer wrong-secret'],
  ['POST', '/api/rollover'],
  ['GET',  '/api/dashboard', 'Bearer not-a-real-token'],
  ['GET',  '/api/squad', 'Bearer not-a-real-token'],
  ['POST', '/api/market', 'Bearer not-a-real-token'],
];

// The one-off that rebuilt every player's attributes. Removed in chat 40; if it
// ever comes back, this is the test that says so.
const SHOULD_BE_GONE = ['/api/regenerate-attributes', '/api/create-league'];

(async () => {
  let problems = 0;

  for (const [method, path, auth] of checks) {
    const headers = { 'Content-Type': 'application/json' };
    if (auth) headers.Authorization = auth;

    let status;
    try {
      const res = await fetch(BASE + path, {
        method,
        headers,
        body: method === 'POST' ? '{}' : undefined,
      });
      status = res.status;
    } catch (e) {
      console.log('STOP: could not reach localhost:3000. Is npm run dev running?');
      process.exit(1);
    }

    const bad = auth ? ' (bad credentials)' : '';
    const label = `${method.padEnd(4)} ${path}${bad}`;

    let verdict;
    if (status === 401 || status === 403) verdict = 'refused  OK';
    else if (status === 404 && SHOULD_BE_GONE.includes(path)) verdict = 'gone  OK';
    else if (status === 405) verdict = 'method not used  OK';
    else if (status >= 200 && status < 300) { verdict = 'LET IN  PROBLEM'; problems++; }
    else { verdict = 'unexpected  CHECK'; problems++; }

    console.log(`${label.padEnd(52)} ${status}  ${verdict}`);
  }

  console.log('');
  console.log('--- routes that should no longer exist ---');
  for (const path of SHOULD_BE_GONE) {
    const res = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (res.status === 404) {
      console.log(`${path.padEnd(52)} 404  gone  OK`);
    } else {
      console.log(`${path.padEnd(52)} ${res.status}  STILL THERE  PROBLEM`);
      problems++;
    }
  }

  console.log('');
  if (problems === 0) {
    console.log('RESULT: every route refused.');
  } else {
    console.log(`RESULT: ${problems} to look at. Type this whole output back.`);
  }
})();
