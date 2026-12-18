import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import { test } from 'node:test';
import {
  MAX_PASSWORD,
  MIN_PASSWORD,
  hashPassword,
  isValidPassword,
  needsRehash,
  verifyPassword,
} from '../auth/passwords.js';

const PASSWORD = 'correct horse battery';

/** An scrypt hash in the format the app used before argon2id. */
function legacyScrypt(password, { N = 2 ** 14, r = 8, p = 1 } = {}) {
  const salt = randomBytes(16);
  const hash = scryptSync(password.normalize('NFKC'), salt, 32, { N, r, p, maxmem: 256 * N * r });
  return ['scrypt', N, r, p, salt.toString('base64'), hash.toString('base64')].join('$');
}

test('hashes with argon2id and the OWASP settings', async () => {
  const hash = await hashPassword(PASSWORD);
  assert.match(hash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  assert.ok(!hash.includes(PASSWORD));
});

test('every hash has its own salt', async () => {
  const [a, b] = await Promise.all([hashPassword(PASSWORD), hashPassword(PASSWORD)]);
  assert.notEqual(a, b);
  assert.ok(await verifyPassword(PASSWORD, a));
  assert.ok(await verifyPassword(PASSWORD, b));
});

test('accepts only the right password', async () => {
  const hash = await hashPassword(PASSWORD);
  assert.equal(await verifyPassword(PASSWORD, hash), true);
  assert.equal(await verifyPassword('correct horse batterY', hash), false);
  assert.equal(await verifyPassword(`${PASSWORD} `, hash), false);
  assert.equal(await verifyPassword('', hash), false);
});

test('treats the same text in another Unicode form as the same password', async () => {
  const hash = await hashPassword('café crème brûlée'); // composed é
  assert.ok(await verifyPassword('café crème brûlée', hash)); // e + combining accent
});

test('refuses non-strings and oversized passwords without throwing', async () => {
  const hash = await hashPassword(PASSWORD);
  for (const value of [undefined, null, 42, {}, ['x'], { $ne: null }]) {
    assert.equal(await verifyPassword(value, hash), false);
  }
  assert.equal(await verifyPassword('x'.repeat(MAX_PASSWORD + 1), hash), false);
});

test('without a stored hash nobody gets in, also not with an empty password', async () => {
  assert.equal(await verifyPassword(PASSWORD), false);
  assert.equal(await verifyPassword(''), false);
});

test('a damaged hash in the database counts as a wrong password', async () => {
  for (const stored of ['', 'garbage', '$argon2id$v=19$m=1', 'scrypt$x$y$z$$', 'scrypt$16384$8$1$AAAA$']) {
    assert.equal(await verifyPassword(PASSWORD, stored), false, stored);
  }
});

test('still accepts the older scrypt hashes', async () => {
  const stored = legacyScrypt(PASSWORD);
  assert.equal(await verifyPassword(PASSWORD, stored), true);
  assert.equal(await verifyPassword('wrong password!!', stored), false);
});

test('asks for a new hash for scrypt or weaker argon2, not for a current one', async () => {
  assert.equal(needsRehash(legacyScrypt(PASSWORD)), true);
  assert.equal(needsRehash('$argon2i$v=19$m=4096,t=3,p=1$c2FsdHNhbHQ$aGFzaGhhc2g'), true);
  assert.equal(needsRehash('$argon2id$v=19$m=4096,t=1,p=1$c2FsdHNhbHQ$aGFzaGhhc2g'), true);
  assert.equal(needsRehash(undefined), true);
  assert.equal(needsRehash(await hashPassword(PASSWORD)), false);
});

test('password rules: 12 to 128 characters, strings only', () => {
  assert.equal(isValidPassword('x'.repeat(MIN_PASSWORD - 1)), false);
  assert.equal(isValidPassword('x'.repeat(MIN_PASSWORD)), true);
  assert.equal(isValidPassword('x'.repeat(MAX_PASSWORD)), true);
  assert.equal(isValidPassword('x'.repeat(MAX_PASSWORD + 1)), false);
  assert.equal(isValidPassword(123456789012), false);
  assert.equal(isValidPassword(undefined), false);
});
