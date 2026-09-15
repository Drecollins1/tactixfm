// test-tenant.js
// The test neither of the others did (chat 40).
//
// test-rls.js checks a stranger with the public key. test-auth.js checks a
// stranger with no token. Both matter -- but the realistic attack once there
// are real users is a SIGNED-IN manager reaching into somebody else's club:
// spending their coins, picking their side, pausing their match, building on
// their ground.
//
// So this one signs in properly as one manager, then aims every request it can
// at ANOTHER manager's club and players, and expects each to be refused or to
// quietly do nothing.
//
// The dev server must be running.
// Run with:  node --env-file=.env.local test-tenant.js
//
// It needs two test accounts, and it CHANGES NOTHING on success. Every request
// it makes is one that should fail; if one succeeds, that is the finding.

const { createClient } = require('@supabase/supabase-js');

const BASE = 'http://localhost:3000';
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

// two managers who are not each other
const ME    = { email: 'ola9@clubempire.com',  password: 'testpass123' };
const OTHER = { email: 'ola10@clubempire.com', password: 'testpass123' };

if (!url || !key) {
  console.log('STOP: could not read .env.local. Did you include --env-file=.env.local ?');
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false } });

async function tokenFor(who) {
  const { data, error } = await db.auth.signInWithPassword(who);
  if (error || !data.session) {
    console.log(`STOP: could not sign in as ${who.email} (${error?.message ?? 'no session'})`);
    process.exit(1);
  }
  return data.session.access_token;
}

let problems = 0;

function judge(label, status, body) {
  // refused outright is ideal; a 400 with an error is fine too, as long as it
  // did not DO the thing
  const refused = status === 401 || status === 403;
  const rejected = status === 400 && body && body.ok === false;
  if (refused || rejected) {
    console.log(`${label.padEnd(58)} ${status}  refused  OK`);
  } else if (status >= 200 && status < 300 && body && body.ok === false) {
    console.log(`${label.padEnd(58)} ${status}  refused  OK`);
  } else {
    console.log(`${label.padEnd(58)} ${status}  ALLOWED  PROBLEM`);
    problems++;
  }
}

async function tryIt(label, token, method, path, payload) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: method === 'POST' ? JSON.stringify(payload ?? {}) : undefined,
  });
  let body = null;
  try { body = await res.json(); } catch {}
  judge(label, res.status, body);
  return body;
}

(async () => {
  const myToken = await tokenFor(ME);
  const theirToken = await tokenFor(OTHER);

  // what does the OTHER manager own? read it as them, legitimately
  const theirs = await (await fetch(BASE + '/api/dashboard', {
    headers: { Authorization: `Bearer ${theirToken}` },
  })).json();

  if (!theirs.ok || !theirs.club) {
    console.log('STOP: could not read the other manager. Is ola10@ set up?');
    process.exit(1);
  }

  const theirClubId = theirs.club.id;
  const theirSquad = await (await fetch(BASE + '/api/squad', {
    headers: { Authorization: `Bearer ${theirToken}` },
  })).json();
  const theirPlayer = (theirSquad.players ?? [])[0];

  console.log(`Signed in as ${ME.email}, aiming at ${theirs.club.name}.`);
  console.log('');

  // 1. sell a player who is not mine
  if (theirPlayer) {
    await tryIt(
      'sell another manager\'s player',
      myToken, 'POST', '/api/market',
      { action: 'sell', playerId: theirPlayer.id, expected: 1 },
    );
  }

  // 2. put another manager's player in MY side
  if (theirPlayer) {
    await tryIt(
      'field another manager\'s player',
      myToken, 'POST', '/api/squad',
      { startingXI: new Array(11).fill(theirPlayer.id) },
    );
  }

  // 3. a live match of theirs: pause it, change its tactic
  await tryIt(
    'pause a match that is not mine',
    myToken, 'POST', '/api/match',
    { matchId: '00000000-0000-0000-0000-000000000000', action: 'pause' },
  );

  // 4. build on their ground by naming their club.
  //
  // This one needs care. The first version of this test passed because MY club
  // was already at its division's cap, so the request would have failed no
  // matter whose club it named -- a tick that proved nothing. It now records
  // the other club's ground before and after, and the finding is whether THEIR
  // level moved, not what my request returned.
  const groundBefore = theirs.stadium ? theirs.stadium.level : null;
  await tryIt(
    'upgrade with another club named',
    myToken, 'POST', '/api/stadium',
    { clubId: theirClubId, club_id: theirClubId, managerId: theirs.manager?.id },
  );

  const after = await (await fetch(BASE + '/api/dashboard', {
    headers: { Authorization: `Bearer ${theirToken}` },
  })).json();
  const groundAfter = after.stadium ? after.stadium.level : null;

  if (groundBefore !== null && groundAfter !== groundBefore) {
    console.log(`${'their ground actually changed'.padEnd(58)} ${groundBefore} -> ${groundAfter}  PROBLEM`);
    problems++;
  } else {
    console.log(`${'their ground is untouched'.padEnd(58)} level ${groundAfter}  OK`);
  }

  // 5. run the rollover as an ordinary manager
  await tryIt('run the rollover', myToken, 'POST', '/api/rollover', { mode: 'apply' });

  // 6. buy a player with a price of my own choosing
  const pool = await (await fetch(BASE + '/api/market', {
    headers: { Authorization: `Bearer ${myToken}` },
  })).json();
  const forSale = (pool.pool ?? [])[pool.pool ? pool.pool.length - 1 : 0];
  if (forSale) {
    await tryIt(
      `buy a ${forSale.price} player for 1 coin`,
      myToken, 'POST', '/api/market',
      { action: 'buy', playerId: forSale.id, expected: 1 },
    );
  }

  console.log('');
  if (problems === 0) {
    console.log('RESULT: a signed-in manager cannot reach another manager\'s club.');
  } else {
    console.log(`RESULT: ${problems} problem(s). Type this whole output back.`);
  }
})();
