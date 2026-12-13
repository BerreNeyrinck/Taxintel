// JWT sessions, password upgrades and HTTP hardening, against a real (empty) MongoDB.
import assert from 'node:assert/strict';
import { createHash, randomBytes, scryptSync } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import { createApp } from '../app.js';
import { ensureAuthIndexes } from '../auth/auth.js';
import { hashPassword } from '../auth/passwords.js';
import { signSession, signingKey } from '../auth/tokens.js';
import { APP_URL, JWT_SECRET, cookieOf, listen, mongoClient } from './helpers.js';

const client = mongoClient();
const db = client.db('taxintel_test_security');
const EMAIL = 'sam@example.com';
const PASSWORD = 'correct horse battery';
const key = signingKey(JWT_SECRET);
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

let server;
let url;
let sam;

before(() => client.connect());
after(async () => {
  server?.close();
  await db.dropDatabase();
  await client.close();
});

beforeEach(async () => {
  server?.close();
  await db.dropDatabase();
  await ensureAuthIndexes(db);
  const { insertedId } = await db.collection('drivers').insertOne({
    email: EMAIL,
    displayName: 'Sam Peeters',
    passwordHash: await hashPassword(PASSWORD),
    createdAt: new Date(),
  });
  sam = insertedId;
  ({ server, url } = await listen({ db }));
});

const post = (path, body, headers = {}) =>
  fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const get = (path, cookie = '') => fetch(url + path, { headers: { cookie } });
const login = (password = PASSWORD, email = EMAIL) => post('/api/auth/login', { email, password });
const tokenOf = (res) => cookieOf(res).split('=')[1];
const claimsOf = (token) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));

/** A session row plus a token signed with the given key, as if the server had made it. */
async function sessionToken({ signWith = key, expiresAt = new Date(Date.now() + 3600_000), driverId = sam } = {}) {
  const jti = randomBytes(16).toString('base64url');
  await db.collection('sessions').insertOne({ _id: sha256(jti), driverId, createdAt: new Date(), expiresAt });
  return signSession(signWith, { sessionId: jti, driverId, expiresAt });
}

test('the app does not start without a strong JWT secret', () => {
  for (const jwtSecret of [undefined, '', 'short']) {
    assert.throws(() => createApp({ db, appUrl: APP_URL, sendMail: async () => {}, jwtSecret }), /JWT_SECRET/);
  }
});

test('the session cookie holds a signed JWT for this driver, without personal data', async () => {
  const token = tokenOf(await login());
  assert.match(token, /^[\w-]+\.[\w-]+\.[\w-]+$/);
  const claims = claimsOf(token);
  assert.equal(claims.sub, String(sam));
  assert.equal(claims.iss, 'taxintel');
  assert.ok(claims.exp - claims.iat <= 12 * 3600);
  assert.ok(!JSON.stringify(claims).includes(EMAIL) && !JSON.stringify(claims).includes('Sam'));
});

test('the database stores a hash of the session id, not the token or the id itself', async () => {
  const token = tokenOf(await login());
  const [row] = await db.collection('sessions').find().toArray();
  assert.equal(row._id, sha256(claimsOf(token).jti));
  assert.ok(!JSON.stringify(row).includes(claimsOf(token).jti));
});

test('a token signed with another secret is refused, even for a real session', async () => {
  const forged = await sessionToken({ signWith: signingKey('an-attacker-guessed-this-secret-wrong!!') });
  assert.equal((await get('/api/events', `taxintel=${forged}`)).status, 401);
  assert.equal((await get('/api/events', `taxintel=${await sessionToken()}`)).status, 200);
});

test('a token whose payload was changed is refused', async () => {
  const [header, payload, signature] = (await sessionToken()).split('.');
  const other = Buffer.from(JSON.stringify({ ...claimsOf(`x.${payload}`), sub: 'someone-else' })).toString('base64url');
  assert.equal((await get('/api/events', `taxintel=${header}.${other}.${signature}`)).status, 401);
});

test('an unsigned token (alg "none") is refused', async () => {
  const valid = await sessionToken();
  const none = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  assert.equal((await get('/api/events', `taxintel=${none}.${valid.split('.')[1]}.`)).status, 401);
});

test('an expired token is refused, even if the session row still exists', async () => {
  const token = await sessionToken({ expiresAt: new Date(Date.now() - 1000) });
  await db.collection('sessions').updateMany({}, { $set: { expiresAt: new Date(Date.now() + 3600_000) } });
  assert.equal((await get('/api/events', `taxintel=${token}`)).status, 401);
});

test('a valid token without a session row is refused (sign-out really signs out)', async () => {
  const token = tokenOf(await login());
  await post('/api/auth/logout', {}, { cookie: `taxintel=${token}` });
  assert.equal(await db.collection('sessions').countDocuments(), 0);
  assert.equal((await get('/api/events', `taxintel=${token}`)).status, 401);
  assert.deepEqual(await (await get('/api/auth/me', `taxintel=${token}`)).json(), { driver: null });
});

test('the token of a deleted driver no longer works', async () => {
  const token = tokenOf(await login());
  await db.collection('drivers').deleteOne({ _id: sam });
  assert.equal((await get('/api/events', `taxintel=${token}`)).status, 401);
});

test('signing in again replaces the old session', async () => {
  const first = cookieOf(await login());
  const second = cookieOf(await post('/api/auth/login', { email: EMAIL, password: PASSWORD }, { cookie: first }));
  assert.equal(await db.collection('sessions').countDocuments(), 1);
  assert.equal((await get('/api/events', first)).status, 401);
  assert.equal((await get('/api/events', second)).status, 200);
});

test('the cookie is found among other cookies', async () => {
  const cookie = cookieOf(await login());
  assert.equal((await get('/api/events', `theme=dark; ${cookie}; lang=nl`)).status, 200);
  assert.equal((await get('/api/events', `theme=dark;${cookie}`)).status, 200);
});

test('a token in another cookie name or as plain text is ignored', async () => {
  const token = tokenOf(await login());
  assert.equal((await get('/api/events', `other=${token}`)).status, 401);
  assert.equal((await get('/api/events', token)).status, 401);
});

test('an old scrypt hash is upgraded to argon2id at sign-in', async () => {
  const salt = randomBytes(16);
  const N = 2 ** 14;
  const hash = scryptSync(PASSWORD, salt, 32, { N, r: 8, p: 1, maxmem: 256 * N * 8 });
  const legacy = ['scrypt', N, 8, 1, salt.toString('base64'), hash.toString('base64')].join('$');
  await db.collection('drivers').updateOne({ _id: sam }, { $set: { passwordHash: legacy } });

  assert.equal((await login('wrong password!!')).status, 401);
  assert.equal((await db.collection('drivers').findOne({ _id: sam })).passwordHash, legacy); // not on a wrong password

  assert.equal((await login()).status, 200);
  const { passwordHash } = await db.collection('drivers').findOne({ _id: sam });
  assert.match(passwordHash, /^\$argon2id\$/);
  assert.equal((await login()).status, 200); // and the new hash works
});

test('a current argon2id hash is left alone at sign-in', async () => {
  const before = (await db.collection('drivers').findOne({ _id: sam })).passwordHash;
  await login();
  assert.equal((await db.collection('drivers').findOne({ _id: sam })).passwordHash, before);
});

test('responses carry security headers and no X-Powered-By', async () => {
  const res = await get('/api/health');
  assert.equal(res.headers.get('x-powered-by'), null);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
  assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-origin');
});

test('auth answers are never cached', async () => {
  for (const res of [await get('/api/auth/me'), await login()]) assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('a request body over 20 kB is refused without a stack trace', async () => {
  const res = await post('/api/auth/register', { name: 'An', email: 'an@example.com', password: 'x'.repeat(30_000) });
  assert.equal(res.status, 413);
  assert.deepEqual(await res.json(), { error: 'bad_request' });
});

test('other websites cannot sign out or reset passwords for the driver (CSRF)', async () => {
  const cookie = cookieOf(await login());
  const evil = { Origin: 'https://evil.example', cookie };
  assert.equal((await post('/api/auth/logout', {}, evil)).status, 403);
  assert.equal((await post('/api/auth/register', { name: 'Evil', email: 'e@x.be', password: PASSWORD }, evil)).status, 403);
  assert.equal((await get('/api/events', cookie)).status, 200);
});

test('the sign-in answer does not reveal the password hash or the database id', async () => {
  const body = JSON.stringify(await (await login()).json());
  assert.ok(!body.includes('argon2') && !body.includes(String(sam)) && !body.includes('passwordHash'));
});

test('events only return the public fields', async () => {
  await db.collection('events').insertOne({
    title: 'Concert',
    startsAt: new Date(),
    venue: { name: 'Sportpaleis' },
    raw: { internal: true },
    fetchedAt: new Date(),
  });
  const [event] = await (await get('/api/events', cookieOf(await login()))).json();
  assert.equal(event.title, 'Concert');
  assert.equal(event.raw, undefined);
  assert.equal(event.fetchedAt, undefined);
});

test('health answers without signing in and reports a broken database as 503', async () => {
  assert.deepEqual(await (await get('/api/health')).json(), { ok: true });
  server.close();
  const broken = { ...db, command: async () => { throw new Error('down'); }, collection: (n) => db.collection(n) };
  ({ server, url } = await listen({ db: broken }));
  const res = await get('/api/health');
  assert.equal(res.status, 503);
});

test('unknown routes give a 404 without details', async () => {
  const res = await get('/api/does-not-exist');
  assert.equal(res.status, 404);
  assert.ok(!(await res.text()).includes('at '));
});

test('a token is refused when its driver differs from the session row', async () => {
  const token = await sessionToken();
  const { insertedId: other } = await db.collection('drivers').insertOne({ email: 'x@example.com', displayName: 'Other', createdAt: new Date() });
  await db.collection('sessions').updateMany({}, { $set: { driverId: other } });
  assert.equal((await get('/api/events', `taxintel=${token}`)).status, 401);
});
