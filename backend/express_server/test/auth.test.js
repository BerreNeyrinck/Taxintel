// Needs an empty MongoDB that may be wiped:
//   docker run --rm -d -p 127.0.0.1:27018:27017 mongo:8.0
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { MongoClient } from 'mongodb';
import { createApp } from '../app.js';
import { ensureAuthIndexes } from '../auth/auth.js';
import { hashPassword } from '../auth/passwords.js';

const APP_URL = 'http://localhost:4200';
const EMAIL = 'sam@example.com';
const PASSWORD = 'correct horse battery';
const NEW_PASSWORD = 'a brand new password';
const JWT_SECRET = 'test-secret-that-is-long-enough-for-hs256!';

const client = new MongoClient(process.env.TEST_MONGO_URL ?? 'mongodb://localhost:27018', {
  serverSelectionTimeoutMS: 3000,
});
const db = client.db('taxintel_test');
const passwordHash = await hashPassword(PASSWORD);

let server;
let url;
let mails;

before(() => client.connect());
after(async () => {
  server?.close();
  await db.dropDatabase();
  await client.close();
});

async function start(options = {}) {
  server?.close();
  mails = [];
  const app = createApp({ db, appUrl: APP_URL, jwtSecret: JWT_SECRET, sendMail: async (mail) => void mails.push(mail), ...options });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  url = `http://localhost:${server.address().port}`;
}

beforeEach(async () => {
  await db.dropDatabase();
  await ensureAuthIndexes(db);
  await db.collection('drivers').insertMany([
    { email: EMAIL, displayName: 'Sam Peeters', passwordHash, createdAt: new Date() },
    { email: 'new@example.com', displayName: 'No Password', createdAt: new Date() },
  ]);
  await start(); // new app: rate limits start from zero
});

const post = (path, body, headers = {}) =>
  fetch(url + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
const get = (path, cookie = '') => fetch(url + path, { headers: { cookie } });
const login = (password = PASSWORD, email = EMAIL) => post('/api/auth/login', { email, password });
const cookieOf = (res) => res.headers.get('set-cookie').split(';')[0];

async function waitForMail(count) {
  for (let i = 0; i < 100 && mails.length < count; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(mails.length, count);
  return mails[count - 1];
}
async function requestToken() {
  await post('/api/auth/forgot-password', { email: EMAIL });
  return (await waitForMail(mails.length + 1)).text.match(/#token=(\S+)/)[1];
}

test('signs in with a strict HttpOnly cookie and never returns the hash', async () => {
  const res = await login(PASSWORD, ' SAM@example.com ');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { driver: { email: EMAIL, displayName: 'Sam Peeters' } });
  assert.match(res.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  assert.equal((await (await get('/api/auth/me', cookieOf(res))).json()).driver.email, EMAIL);
});

test('uses a Secure __Host- cookie when the app runs on https', async () => {
  await start({ appUrl: 'https://taxintel.example' });
  const setCookie = (await login()).headers.get('set-cookie');
  assert.match(setCookie, /^__Host-taxintel=/);
  assert.match(setCookie, /; Secure/);
});

test('gives the same answer for a wrong password, an unknown account and an account without password', async () => {
  const answers = await Promise.all([
    login('wrong password'),
    login(PASSWORD, 'nobody@example.com'),
    login(PASSWORD, 'new@example.com'),
  ]);
  for (const res of answers) {
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: 'invalid_credentials' });
  }
});

test('rejects query operators and other odd input', async () => {
  assert.equal((await login({ $ne: null }, { $ne: null })).status, 401);
  assert.equal((await login('x'.repeat(5_000))).status, 401); // too long to hash: refused without hashing
  assert.equal((await login('x'.repeat(50_000))).status, 413); // bodies over 20 kB are not even parsed
  assert.equal((await post('/api/auth/reset-password', { token: { $ne: null }, password: NEW_PASSWORD })).status, 400);
  assert.equal((await fetch(`${url}/api/auth/login`, { method: 'POST' })).status, 401);
});

test('malformed JSON does not show a stack trace', async () => {
  const res = await fetch(`${url}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{',
  });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'bad_request' });
});

test('blocks requests from other websites', async () => {
  const body = { email: EMAIL, password: PASSWORD };
  assert.equal((await post('/api/auth/login', body, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await post('/api/auth/login', body, { Origin: APP_URL })).status, 200);
});

test('blocks an account after 10 wrong passwords, also for the right password', async () => {
  const statuses = (await Promise.all(Array.from({ length: 12 }, () => login('wrong password')))).map((r) => r.status);
  assert.equal(statuses.filter((s) => s === 401).length, 10);
  assert.equal((await login()).status, 429);
  // A password reset is the way out for the real driver.
  const token = await requestToken();
  await post('/api/auth/reset-password', { token, password: NEW_PASSWORD });
  assert.equal((await login(NEW_PASSWORD)).status, 200);
});

const register = (body) =>
  post('/api/auth/register', { name: 'An De Smet', email: 'an@example.com', password: PASSWORD, ...body });

test('registering stores the account with a hashed password and signs in', async () => {
  const res = await register({ name: ' An De Smet ', email: 'AN@example.com', role: 'admin' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { driver: { email: 'an@example.com', displayName: 'An De Smet' } });
  assert.equal((await get('/api/events', cookieOf(res))).status, 200);

  const { _id, createdAt, passwordHash: stored, ...rest } = await db.collection('drivers').findOne({ email: 'an@example.com' });
  assert.deepEqual(rest, { email: 'an@example.com', displayName: 'An De Smet' }); // nothing else from the request
  assert.ok(createdAt instanceof Date);
  assert.match(stored, /^\$argon2id\$/);
  assert.equal((await login(PASSWORD, 'an@example.com')).status, 200);
});

test('an existing account cannot be registered again or taken over', async () => {
  for (const email of [EMAIL, 'SAM@example.com', 'new@example.com']) {
    const res = await register({ email, password: NEW_PASSWORD });
    assert.deepEqual([res.status, await res.json()], [409, { error: 'email_taken' }]);
    assert.equal(res.headers.get('set-cookie'), null);
  }
  assert.equal((await login(NEW_PASSWORD)).status, 401);
  assert.equal((await login()).status, 200);

  const both = await Promise.all([register(), register()]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
});

test('registering refuses bad names, addresses and passwords', async () => {
  const cases = [
    [{ name: 'Win at evil.com' }, 'invalid_name'],
    [{ name: 'An\nhttps://evil' }, 'invalid_name'],
    [{ name: { $ne: null } }, 'invalid_name'],
    [{ email: 'an@example.com,victim@example.com' }, 'invalid_email'],
    [{ email: 'an@localhost' }, 'invalid_email'],
    [{ email: { $ne: null } }, 'invalid_email'],
    [{ password: 'too short' }, 'weak_password'],
  ];
  for (const [body, error] of cases) {
    const res = await register(body);
    assert.deepEqual([res.status, await res.json()], [400, { error }]);
  }
  assert.equal(await db.collection('drivers').countDocuments(), 2);
});

test('limits how many accounts one address can register', async () => {
  for (let i = 0; i < 20; i++) await register({ password: '' });
  assert.equal((await register()).status, 429);
});

test('only signed-in drivers can read events', async () => {
  assert.equal((await get('/api/events')).status, 401);
  assert.equal((await get('/api/events', 'taxintel=made-up')).status, 401);
  assert.equal((await get('/api/events', cookieOf(await login()))).status, 200);
});

test('signing out and expiry end the session on the server', async () => {
  const first = cookieOf(await login());
  await post('/api/auth/logout', {}, { cookie: first });
  assert.equal((await get('/api/events', first)).status, 401);

  const second = cookieOf(await login());
  await db.collection('sessions').updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await get('/api/events', second)).status, 401);
});

test('session and reset tokens are only stored hashed', async () => {
  const session = cookieOf(await login()).split('=')[1];
  const reset = await requestToken();
  const stored = JSON.stringify([
    await db.collection('sessions').find().toArray(),
    await db.collection('passwordResets').find().toArray(),
  ]);
  assert.ok(!stored.includes(session) && !stored.includes(reset));
});

test('forgot password answers the same for unknown accounts, but only mails real ones', async () => {
  const unknown = await post('/api/auth/forgot-password', { email: 'nobody@example.com' });
  const known = await post('/api/auth/forgot-password', { email: EMAIL, lang: 'nl' });
  assert.equal(unknown.status, 202);
  assert.equal(known.status, 202);
  assert.equal(await unknown.text(), await known.text());
  const mail = await waitForMail(1);
  assert.equal(mail.to, EMAIL);
  assert.match(mail.subject, /wachtwoord/);
  assert.ok(mail.text.includes(`${APP_URL}/reset-password#token=`));
});

test('sends at most 3 reset mails per hour to one address', async () => {
  const statuses = [];
  for (let i = 0; i < 4; i++) statuses.push((await post('/api/auth/forgot-password', { email: EMAIL })).status);
  assert.deepEqual(statuses, [202, 202, 202, 429]);
});

test('a failing mail server does not break the request', async () => {
  await start({ sendMail: async () => { throw new Error('smtp down'); } });
  assert.equal((await post('/api/auth/forgot-password', { email: EMAIL })).status, 202);
  assert.equal((await get('/api/health')).status, 200);
});

test('reset changes the password, signs out everywhere and works only once', async () => {
  const oldSession = cookieOf(await login());
  const otherToken = await requestToken();
  const token = await requestToken();

  const weak = await post('/api/auth/reset-password', { token, password: 'short' });
  assert.deepEqual([weak.status, await weak.json()], [400, { error: 'weak_password' }]);

  // Two uses at the same moment: only one may win.
  const both = await Promise.all([1, 2].map(() => post('/api/auth/reset-password', { token, password: NEW_PASSWORD })));
  assert.deepEqual(both.map((r) => r.status).sort(), [204, 400]);

  assert.equal((await post('/api/auth/reset-password', { token: otherToken, password: PASSWORD })).status, 400);
  assert.equal((await get('/api/events', oldSession)).status, 401);
  assert.equal((await login()).status, 401);
  assert.equal((await login(NEW_PASSWORD)).status, 200);
  assert.match((await waitForMail(3)).subject, /was changed/);
});

test('an expired reset link is refused', async () => {
  const token = await requestToken();
  await db.collection('passwordResets').updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await post('/api/auth/reset-password', { token, password: NEW_PASSWORD })).status, 400);
});
