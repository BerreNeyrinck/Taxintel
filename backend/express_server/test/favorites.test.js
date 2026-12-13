// Needs the same empty MongoDB as auth.test.js, but uses its own database: test files run at the same time.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { createApp } from '../app.js';
import { ensureAuthIndexes } from '../auth/auth.js';
import { ensureFavoriteIndexes } from '../favorites/favorites.js';

const client = new MongoClient(process.env.TEST_MONGO_URL ?? 'mongodb://localhost:27018', {
  serverSelectionTimeoutMS: 3000,
});
const db = client.db('taxintel_test_favorites');
const ROUTE = { name: 'Evening round', stops: [{ name: 'Central Station', lat: 51.217, lng: 4.421 }] };

let server;
let url;
let sam;
let noor;
let eventId;

/** Request as the driver with this cookie. */
const call = (cookie, method, path = '', body) =>
  fetch(`${url}/api/favorites${path}`, {
    method,
    headers: { cookie, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
const favorites = async (cookie) => (await call(cookie, 'GET')).json();

async function register(name, email) {
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password: 'correct horse battery' }),
  });
  return res.headers.get('set-cookie').split(';')[0];
}

before(async () => {
  await client.connect();
  await db.dropDatabase();
  await ensureAuthIndexes(db);
  await ensureFavoriteIndexes(db);
  server = createApp({ db, appUrl: 'http://localhost:4200', jwtSecret: 'test-secret-that-is-long-enough-for-hs256!', sendMail: async () => {} }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  url = `http://localhost:${server.address().port}`;
  sam = await register('Sam Peeters', 'sam@example.com');
  noor = await register('Noor Claes', 'noor@example.com');
});
after(async () => {
  server?.close();
  await db.dropDatabase();
  await client.close();
});

beforeEach(async () => {
  for (const name of ['events', 'driverLists', 'savedRoutes']) await db.collection(name).deleteMany({});
  const event = { title: 'Concert', startsAt: new Date(), venue: { name: 'Sportpaleis' }, raw: { secret: 1 } };
  eventId = String((await db.collection('events').insertOne(event)).insertedId);
});

test('needs a signed-in driver', async () => {
  assert.equal((await call('', 'GET')).status, 401);
  assert.equal((await call('', 'PUT', `/events/${eventId}`)).status, 401);
  assert.equal((await call('', 'POST', '/routes', ROUTE)).status, 401);
});

test('stars an event once and removes it again', async () => {
  const answers = await Promise.all([1, 2, 3].map(() => call(sam, 'PUT', `/events/${eventId}`)));
  assert.deepEqual(answers.map((res) => res.status), [200, 200, 200]);
  const { events } = await favorites(sam);
  assert.equal(events.length, 1);
  assert.equal(events[0].title, 'Concert');
  assert.equal(events[0].raw, undefined);
  assert.deepEqual((await favorites(noor)).events, []);

  assert.equal((await call(sam, 'DELETE', `/events/${eventId}`)).status, 204);
  assert.deepEqual((await favorites(sam)).events, []);
});

test('does not star an event that does not exist', async () => {
  assert.equal((await call(sam, 'PUT', `/events/${new ObjectId()}`)).status, 404);
  assert.equal((await call(sam, 'PUT', '/events/nonsense')).status, 404);
});

test('saves, renames and removes a route', async () => {
  const res = await call(sam, 'POST', '/routes', { ...ROUTE, driverId: 'someone else', extra: 1 });
  assert.equal(res.status, 201);
  const { _id, createdAt, ...saved } = await res.json();
  assert.deepEqual(saved, ROUTE);

  assert.equal((await call(sam, 'PATCH', `/routes/${_id}`, { name: ' Friday ' })).status, 200);
  assert.deepEqual((await favorites(sam)).routes, [{ _id, createdAt, ...ROUTE, name: 'Friday' }]);

  assert.equal((await call(sam, 'DELETE', `/routes/${_id}`)).status, 204);
  assert.deepEqual((await favorites(sam)).routes, []);
});

test('keeps drivers away from the routes of others', async () => {
  const { _id } = await (await call(sam, 'POST', '/routes', ROUTE)).json();
  assert.deepEqual((await favorites(noor)).routes, []);
  assert.equal((await call(noor, 'PATCH', `/routes/${_id}`, { name: 'Mine now' })).status, 404);
  await call(noor, 'DELETE', `/routes/${_id}`);
  assert.equal((await favorites(sam)).routes[0].name, ROUTE.name);
});

test('rejects invalid routes', async () => {
  const [stop] = ROUTE.stops;
  const invalid = [
    undefined,
    { ...ROUTE, name: ' ' },
    { ...ROUTE, name: { $ne: null } },
    { ...ROUTE, name: 'x'.repeat(101) },
    { ...ROUTE, stops: [] },
    { ...ROUTE, stops: [null] },
    { ...ROUTE, stops: Array(11).fill(stop) },
    { ...ROUTE, stops: [{ ...stop, lat: 91 }] },
    { ...ROUTE, stops: [{ ...stop, lng: '4.4' }] },
  ];
  for (const body of invalid) assert.equal((await call(sam, 'POST', '/routes', body)).status, 400);
  assert.deepEqual((await favorites(sam)).routes, []);
});

test('stops at 100 routes per driver', async () => {
  const { _id } = await db.collection('drivers').findOne({ email: 'sam@example.com' });
  await db.collection('savedRoutes').insertMany(Array.from({ length: 100 }, () => ({ driverId: _id, ...ROUTE })));
  assert.equal((await call(sam, 'POST', '/routes', ROUTE)).status, 409);
  assert.equal((await call(noor, 'POST', '/routes', ROUTE)).status, 201);
});
