import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { AUDIENCE, ISSUER, signSession, signingKey, verifySession } from '../auth/tokens.js';

const key = signingKey('test-secret-that-is-long-enough-for-hs256!');
const otherKey = signingKey('another-secret-that-is-also-long-enough!!');
const inAnHour = () => new Date(Date.now() + 3600_000);
const session = (overrides = {}) => ({ sessionId: 'abc123', driverId: '65f0c0ffee0000000000beef', expiresAt: inAnHour(), ...overrides });

const b64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
/** Builds an HS256 token by hand, so the tests can make tokens the library would refuse to make. */
function handMade(header, payload, secret = 'test-secret-that-is-long-enough-for-hs256!') {
  const input = `${b64(header)}.${b64(payload)}`;
  return `${input}.${createHmac('sha256', secret).update(input).digest('base64url')}`;
}
const now = () => Math.floor(Date.now() / 1000);
const validClaims = () => ({ iss: ISSUER, aud: AUDIENCE, sub: 'driver', jti: 'abc', iat: now(), exp: now() + 600 });

test('refuses a missing or short secret', () => {
  assert.throws(() => signingKey(undefined), /JWT_SECRET/);
  assert.throws(() => signingKey(''), /JWT_SECRET/);
  assert.throws(() => signingKey('too-short'), /at least 32 bytes/);
  assert.doesNotThrow(() => signingKey('x'.repeat(32)));
});

test('signs a JWS with HS256 that holds only ids and times', async () => {
  const token = await signSession(key, session());
  const [header, payload, signature] = token.split('.');
  assert.ok(signature);
  assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url')), { alg: 'HS256', typ: 'JWT' });
  const claims = JSON.parse(Buffer.from(payload, 'base64url'));
  assert.deepEqual(Object.keys(claims).sort(), ['aud', 'exp', 'iat', 'iss', 'jti', 'sub']);
  assert.equal(claims.sub, '65f0c0ffee0000000000beef');
  assert.equal(claims.jti, 'abc123');
});

test('verifies its own tokens', async () => {
  const claims = await verifySession(key, await signSession(key, session()));
  assert.equal(claims.jti, 'abc123');
  assert.equal(claims.iss, ISSUER);
  assert.equal(claims.aud, AUDIENCE);
});

test('the token expires together with the session', async () => {
  const expiresAt = inAnHour();
  const claims = await verifySession(key, await signSession(key, session({ expiresAt })));
  assert.equal(claims.exp, Math.floor(expiresAt.getTime() / 1000));
});

test('refuses tokens signed with another secret', async () => {
  assert.equal(await verifySession(key, await signSession(otherKey, session())), null);
});

test('refuses tokens with a changed payload or signature', async () => {
  const token = await signSession(key, session());
  const [header, payload, signature] = token.split('.');
  const claims = JSON.parse(Buffer.from(payload, 'base64url'));
  const forged = `${header}.${b64({ ...claims, sub: 'someone-else' })}.${signature}`;
  assert.equal(await verifySession(key, forged), null);
  const flipped = signature[0] === 'A' ? `B${signature.slice(1)}` : `A${signature.slice(1)}`;
  assert.equal(await verifySession(key, `${header}.${payload}.${flipped}`), null);
  assert.equal(await verifySession(key, `${header}.${payload}.`), null);
});

test('refuses unsigned tokens (alg "none")', async () => {
  const token = `${b64({ alg: 'none', typ: 'JWT' })}.${b64(validClaims())}.`;
  assert.equal(await verifySession(key, token), null);
});

test('refuses other algorithms, even with a valid HMAC', async () => {
  assert.equal(await verifySession(key, handMade({ alg: 'HS512', typ: 'JWT' }, validClaims())), null);
  assert.equal(await verifySession(key, handMade({ alg: 'RS256', typ: 'JWT' }, validClaims())), null);
});

test('refuses expired tokens', async () => {
  const token = handMade({ alg: 'HS256' }, { ...validClaims(), iat: now() - 7200, exp: now() - 60 });
  assert.equal(await verifySession(key, token), null);
});

test('refuses tokens for another issuer or audience', async () => {
  assert.equal(await verifySession(key, handMade({ alg: 'HS256' }, { ...validClaims(), iss: 'evil' })), null);
  assert.equal(await verifySession(key, handMade({ alg: 'HS256' }, { ...validClaims(), aud: 'other-app' })), null);
});

test('refuses tokens without a session id, subject or expiry', async () => {
  for (const claim of ['jti', 'sub', 'exp', 'iat']) {
    const { [claim]: _, ...claims } = validClaims();
    assert.equal(await verifySession(key, handMade({ alg: 'HS256' }, claims)), null, claim);
  }
});

test('a hand-made token with everything right is accepted (the tests above test the right thing)', async () => {
  assert.equal((await verifySession(key, handMade({ alg: 'HS256' }, validClaims()))).jti, 'abc');
});

test('refuses anything that is not a token', async () => {
  for (const value of [undefined, null, '', 'made-up', 'a.b.c', 42, {}, 'x'.repeat(5000)]) {
    assert.equal(await verifySession(key, value), null);
  }
});
